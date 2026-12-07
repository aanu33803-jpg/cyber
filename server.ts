import 'dotenv/config';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import type {
  ActiveGroupCallSummary,
  BotVoiceName,
  CallLogStatus,
  ChatFontSize,
  ChatMessage,
  GroupCallParticipant,
  PrivacyVisibility,
  ServerWsEvent,
  UserPreferences,
  UserSelf,
} from './src/types.ts';
import {
  addMemberToGroupByHandle,
  approveUserTransaction,
  blockUser,
  canManageConversation,
  canViewerAccessStatus,
  canViewerSeePrivacyField,
  changePasswordTransaction,
  clearAutoReplyCooldownsForUser,
  clearPendingPasswordReset,
  confirmPasswordResetTransaction,
  consumeViewOnceMediaTransaction,
  createGroupTransaction,
  createMessageTransaction,
  createSession,
  createStatusUpdate,
  createUserReport,
  deleteMessage,
  deleteMessageByModeratorTransaction,
  deleteStatusUpdate,
  deleteUserTransaction,
  ECHO_BOT_DISPLAY_NAME,
  ECHO_BOT_UID,
  ECHO_BOT_USER_ID,
  editMessage,
  extractUserPreferences,
  findUserRowByEmail,
  findUserRowByUid,
  flagPendingPasswordReset,
  getAutoReplySettings,
  getBlockStatusBetween,
  getConversationMembersPaginated,
  getConversationMemberUids,
  getConversationMeta,
  getDmPeerRow,
  getGroupInvitePreview,
  getMediaMeta,
  getMessageForViewer,
  getOnlineMemberUidsForConversation,
  getOrCreateConversationInvite,
  getOrCreateDmTransaction,
  getStatusMediaMeta,
  getUserProfileDetail,
  getVoicemailMeta,
  hasAnyUsers,
  isConversationMember,
  isCustomWallpaperReferenced,
  issuePasswordResetTokenTransaction,
  joinGroupByInviteTransaction,
  linkOrLoginGoogleUserTransaction,
  listAllUsersForAdmin,
  listApprovedUsers,
  listBlockedUsers,
  listConversationMessages,
  listModerationLogs,
  listStatusViewers,
  listUserCallLogs,
  listUserConversations,
  listUserReportsForAdmin,
  listVisibleStatusFeed,
  mapUserSelf,
  markConversationRead,
  MEDIA_DIR,
  normalizeBotVoice,
  pruneExpiredResetTokens,
  pruneExpiredSessions,
  pruneExpiredStatuses,
  recordAutoReplySent,
  recordCallLog,
  recordStatusView,
  registerGoogleUserTransaction,
  registerUserTransaction,
  resetConversationInvite,
  resetPasswordWithRecoveryKeyTransaction,
  resetPasswordWithVerifiedOwnerTransaction,
  resolveSessionUser,
  revokeSession,
  revokeUserTransaction,
  saveRecoveryKeyHash,
  setBotAvatar,
  setConversationAvatar,
  setConversationBotMembership,
  setConversationWallpaper,
  setUserAvatar,
  setUserWallpaper,
  shouldSendAutoReply,
  suggestAvailableUserId,
  touchUserLastSeen,
  unblockUser,
  updateAdminRoleTransaction,
  updateAutoReplySettings,
  updateConversationSettings,
  updateUserPreferences,
  updateUserProfile,
  updateUserReportStatus,
  verifyPasswordResetCodeTransaction,
  VOICEMAIL_DIR,
} from './server/db.ts';
import {
  estimateWavDurationMs,
  formatGeminiErrorMessage,
  generateContextualBotReply,
  isGeminiConfigured,
  isQuotaOrRateLimitError,
  isTtsQuotaCoolingDown,
  logQuotaNoticeOnce,
  moderateGroupContent,
  summarizeGeminiError,
  synthesizeBotSpeech,
  transcribeAudioBuffer,
  type InlineMediaInput,
} from './server/aiBot.ts';
import { isGoogleAuthConfigured, verifyGoogleSignIn } from './server/googleVerify.ts';
import { extractCustomWallpaperFilename, isValidWallpaperValue } from './src/lib/wallpapers.ts';
import {
  generateId,
  generateOpaqueToken,
  generateRecoveryKey,
  generateResetCode,
  hashPassword,
  hashToken,
  normalizeDisplayName,
  normalizeEmail,
  normalizeSecretCode,
  normalizeUserId,
  safeHashEqual,
  SlidingWindowLimiter,
  validatePassword,
  validateSafeId,
  verifyPassword,
} from './server/security.ts';

interface AuthedRequest extends Request {
  user?: UserSelf;
  tokenHash?: string;
}

interface TrackedSocket {
  ws: WebSocket;
  uid: string | null;
  tokenHash: string | null;
  authTimer: ReturnType<typeof setTimeout> | null;
  lastTypingAt: number;
}

interface ActiveCall {
  callId: string;
  conversationId: string;
  callerUid: string;
  calleeUid: string;
  isBotCall: boolean;
  video: boolean;
  createdAt: number;
  acceptedAt: number | null;
  ringTimer: ReturnType<typeof setTimeout> | null;
}

interface ActiveGroupCall {
  callId: string;
  conversationId: string;
  conversationName: string;
  video: boolean;
  startedByUid: string;
  startedByName: string;
  startedAt: number;
  participants: Map<string, GroupCallParticipant>;
  everJoinedUids: Set<string>;
}

const PORT = 3000;
const MAX_GROUP_CALL_PARTICIPANTS = 12;
const MAX_BOT_PROMPT_CHARS = 1000;
const VALID_PRIVACY_VISIBILITY = new Set<PrivacyVisibility>(['everyone', 'contacts', 'nobody']);
const VALID_CHAT_FONT_SIZES = new Set<ChatFontSize>(['small', 'medium', 'large']);
const VALID_BOT_VOICES = new Set<BotVoiceName>(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']);
const MAX_VOICEMAIL_BYTES = 5 * 1024 * 1024;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_VIDEO_BYTES = 25 * 1024 * 1024;
const MAX_WALLPAPER_BYTES = 6 * 1024 * 1024;
const MAX_AVATAR_BYTES = 4 * 1024 * 1024;
const MAX_INITIAL_GROUP_MEMBERS_BATCH = 500;
const INVITE_CODE_REGEX = /^[A-Za-z0-9_-]{16,48}$/;
const MAX_GEMINI_INLINE_IMAGE_BYTES = 4 * 1024 * 1024;
const ALLOWED_AUDIO_MIME: Record<string, { ext: string; normalized: string }> = {
  'audio/webm': { ext: 'webm', normalized: 'audio/webm' },
  'audio/ogg': { ext: 'ogg', normalized: 'audio/ogg' },
  'audio/mp4': { ext: 'm4a', normalized: 'audio/mp4' },
  'audio/m4a': { ext: 'm4a', normalized: 'audio/mp4' },
  'audio/x-m4a': { ext: 'm4a', normalized: 'audio/mp4' },
  'audio/mpeg': { ext: 'mp3', normalized: 'audio/mpeg' },
  'audio/wav': { ext: 'wav', normalized: 'audio/wav' },
  'audio/x-wav': { ext: 'wav', normalized: 'audio/wav' },
  'audio/wave': { ext: 'wav', normalized: 'audio/wav' },
  'audio/aac': { ext: 'aac', normalized: 'audio/aac' },
};
const ALLOWED_IMAGE_MIME: Record<string, { ext: string; normalized: string }> = {
  'image/jpeg': { ext: 'jpg', normalized: 'image/jpeg' },
  'image/jpg': { ext: 'jpg', normalized: 'image/jpeg' },
  'image/png': { ext: 'png', normalized: 'image/png' },
  'image/webp': { ext: 'webp', normalized: 'image/webp' },
  'image/gif': { ext: 'gif', normalized: 'image/gif' },
};
const ALLOWED_WALLPAPER_MIME: Record<string, { ext: string; normalized: string }> = {
  'image/jpeg': { ext: 'jpg', normalized: 'image/jpeg' },
  'image/jpg': { ext: 'jpg', normalized: 'image/jpeg' },
  'image/png': { ext: 'png', normalized: 'image/png' },
  'image/webp': { ext: 'webp', normalized: 'image/webp' },
};
const ALLOWED_VIDEO_MIME: Record<string, { ext: string; normalized: string }> = {
  'video/mp4': { ext: 'mp4', normalized: 'video/mp4' },
  'video/webm': { ext: 'webm', normalized: 'video/webm' },
  'video/quicktime': { ext: 'mov', normalized: 'video/quicktime' },
  'video/ogg': { ext: 'ogv', normalized: 'video/ogg' },
};
const WALLPAPER_EXT_TO_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};
const VALID_REPORT_REASONS = new Set([
  'spam',
  'harassment',
  'inappropriate_media',
  'impersonation',
  'scam',
  'other',
]);
const VALID_COOLDOWNS = new Set([0, 60, 300, 1800, 3600]);

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
  next();
});

app.use(express.json({ limit: '128kb' }));

const authLimiter = new SlidingWindowLimiter(25, 15 * 60 * 1000);
const resetLimiter = new SlidingWindowLimiter(12, 15 * 60 * 1000);
const msgLimiter = new SlidingWindowLimiter(60, 60 * 1000);
const voicemailLimiter = new SlidingWindowLimiter(20, 5 * 60 * 1000);
const mediaLimiter = new SlidingWindowLimiter(25, 5 * 60 * 1000);
const reportLimiter = new SlidingWindowLimiter(10, 15 * 60 * 1000);
const inviteLimiter = new SlidingWindowLimiter(40, 10 * 60 * 1000);
const statusLimiter = new SlidingWindowLimiter(20, 10 * 60 * 1000);
const botVoiceLimiter = new SlidingWindowLimiter(25, 10 * 60 * 1000);

const RESET_CODE_TTL_MS = 15 * 60 * 1000;

const MIN_OWNER_RECOVERY_PASSCODE_LEN = 12;

function isEmailDeliveryConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim() && process.env.RESET_EMAIL_FROM?.trim());
}

function getConfiguredOwnerPasscode(): string | null {
  const raw = process.env.ADMIN_RECOVERY_PASSCODE?.trim();
  if (!raw || raw.length < MIN_OWNER_RECOVERY_PASSCODE_LEN) return null;
  return raw;
}

function isOwnerRecoveryConfigured(): boolean {
  return getConfiguredOwnerPasscode() !== null;
}

async function sendResetCodeEmail(to: string, userId: string, code: string): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.RESET_EMAIL_FROM?.trim();
  if (!apiKey || !from) return false;

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [to],
        subject: 'ChatWeb password reset verification code',
        text: [
          `Hi @${userId},`,
          '',
          'We received a request to reset your ChatWeb password.',
          `Your one-time verification code is: ${code}`,
          '',
          'This code expires in 15 minutes and can only be used once.',
          'If you did not request a password reset, you can safely ignore this email.',
        ].join('\n'),
      }),
      signal: AbortSignal.timeout(8000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

function runStatusExpiryCleanup(): void {
  try {
    const expiredFiles = pruneExpiredStatuses();
    for (const fileName of expiredFiles) {
      unlinkSafeFile('media', fileName);
    }
  } catch {
    // Ignore transient cleanup failure
  }
}

const cleanupTimer = setInterval(() => {
  authLimiter.prune();
  resetLimiter.prune();
  msgLimiter.prune();
  voicemailLimiter.prune();
  mediaLimiter.prune();
  reportLimiter.prune();
  inviteLimiter.prune();
  statusLimiter.prune();
  botVoiceLimiter.prune();
  pruneExpiredSessions();
  pruneExpiredResetTokens();
  runStatusExpiryCleanup();
}, 5 * 60 * 1000);
cleanupTimer.unref();

const socketsByUid = new Map<string, Set<TrackedSocket>>();
const allTrackedSockets = new Set<TrackedSocket>();
const activeCalls = new Map<string, ActiveCall>();
const callIdByUid = new Map<string, string>();
const activeGroupCalls = new Map<string, ActiveGroupCall>();
const groupCallByUid = new Map<string, string>();

function serializeGroupCall(call: ActiveGroupCall): ActiveGroupCallSummary {
  return {
    callId: call.callId,
    conversationId: call.conversationId,
    conversationName: call.conversationName,
    video: call.video,
    startedByUid: call.startedByUid,
    startedByName: call.startedByName,
    startedAt: call.startedAt,
    maxParticipants: MAX_GROUP_CALL_PARTICIPANTS,
    participants: Array.from(call.participants.values()),
  };
}

function finalizeGroupCall(call: ActiveGroupCall): void {
  activeGroupCalls.delete(call.conversationId);
  for (const uid of call.participants.keys()) {
    if (groupCallByUid.get(uid) === call.conversationId) {
      groupCallByUid.delete(uid);
    }
  }
  const endedAt = Date.now();
  const durationSec = Math.max(0, Math.round((endedAt - call.startedAt) / 1000));
  const label = call.video ? 'Group video call' : 'Group voice call';

  broadcastToConversation(call.conversationId, {
    type: 'group-call:ended',
    callId: call.callId,
    conversationId: call.conversationId,
    durationSec,
  });
  broadcastToConversation(call.conversationId, {
    type: 'group-call:state',
    conversationId: call.conversationId,
    call: null,
  });

  const others = Array.from(call.everJoinedUids).filter((u) => u !== call.startedByUid);
  try {
    if (others.length === 0) {
      recordCallLog({
        conversationId: call.conversationId,
        callerUid: call.startedByUid,
        calleeUid: call.startedByUid,
        video: call.video,
        status: durationSec >= 1 ? 'completed' : 'cancelled',
        durationSec,
        isGroup: true,
        createdAt: endedAt,
      });
      broadcastToUid(call.startedByUid, { type: 'calls:updated' });
    } else {
      for (const peerUid of others) {
        recordCallLog({
          conversationId: call.conversationId,
          callerUid: call.startedByUid,
          calleeUid: peerUid,
          video: call.video,
          status: 'completed',
          durationSec,
          isGroup: true,
          createdAt: endedAt,
        });
        broadcastToUid(peerUid, { type: 'calls:updated' });
      }
      broadcastToUid(call.startedByUid, { type: 'calls:updated' });
    }
  } catch (err) {
    console.error('[ChatWeb] Failed to record group call history:', err);
  }
  recordCallLogMessage(
    call.conversationId,
    call.startedByUid,
    `${label} · ${formatCallDuration(durationSec)}`,
  );
}

function removeUserFromGroupCall(uid: string): void {
  const convId = groupCallByUid.get(uid);
  if (!convId) return;
  groupCallByUid.delete(uid);
  const call = activeGroupCalls.get(convId);
  if (!call) return;
  if (!call.participants.delete(uid)) return;
  if (call.participants.size === 0) {
    finalizeGroupCall(call);
  } else {
    broadcastToConversation(call.conversationId, {
      type: 'group-call:state',
      conversationId: call.conversationId,
      call: serializeGroupCall(call),
    });
  }
}

function broadcastPresenceWithPrivacy(
  ownerUid: string,
  online: boolean,
  lastSeenAt: number,
): void {
  const ownerRow = findUserRowByUid(ownerUid);
  if (!ownerRow || ownerRow.approved !== 1) return;
  const prefs = extractUserPreferences(ownerRow);
  if (prefs.lastSeenVisibility === 'nobody') return;

  for (const [viewerUid, set] of socketsByUid.entries()) {
    if (viewerUid === ownerUid || set.size === 0) continue;
    const viewerRow = findUserRowByUid(viewerUid);
    if (!viewerRow || viewerRow.approved !== 1) continue;
    if (!canViewerSeePrivacyField(ownerUid, viewerUid, prefs.lastSeenVisibility)) continue;
    for (const client of set) {
      sendWs(client.ws, { type: 'presence:update', uid: ownerUid, online, lastSeenAt });
    }
  }
}

function getOnlineUids(): Set<string> {
  const online = new Set<string>();
  for (const [uid, set] of socketsByUid.entries()) {
    if (set.size > 0) online.add(uid);
  }
  return online;
}

function sendWs(ws: WebSocket, event: ServerWsEvent): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(event));
  }
}

function broadcastToUid(uid: string, event: ServerWsEvent): void {
  const set = socketsByUid.get(uid);
  if (!set) return;
  for (const client of set) {
    sendWs(client.ws, event);
  }
}

function broadcastSerializedToUids(uids: string[], payload: string, excludeUid?: string): void {
  const BATCH_SIZE = 250;
  let index = 0;
  const flushBatch = () => {
    const end = Math.min(index + BATCH_SIZE, uids.length);
    for (; index < end; index += 1) {
      const uid = uids[index];
      if (excludeUid && uid === excludeUid) continue;
      const set = socketsByUid.get(uid);
      if (!set) continue;
      for (const client of set) {
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.send(payload);
        }
      }
    }
    if (index < uids.length) {
      setImmediate(flushBatch);
    }
  };
  flushBatch();
}

function broadcastToUids(uids: Iterable<string>, event: ServerWsEvent, excludeUid?: string): void {
  const list = Array.isArray(uids) ? uids : Array.from(uids);
  if (list.length === 0) return;
  broadcastSerializedToUids(list, JSON.stringify(event), excludeUid);
}

/**
 * Scales real-time broadcast for large groups (up to 20,000 members) by querying only
 * the intersection with currently connected sockets and serializing JSON once.
 */
function broadcastToConversation(
  conversationId: string,
  event: ServerWsEvent,
  excludeUid?: string,
): void {
  const online = getOnlineUids();
  if (online.size === 0) return;
  const onlineMembers = getOnlineMemberUidsForConversation(conversationId, online);
  if (onlineMembers.length === 0) return;
  broadcastSerializedToUids(onlineMembers, JSON.stringify(event), excludeUid);
}

function broadcastToApproved(event: ServerWsEvent, excludeUid?: string): void {
  for (const [uid, set] of socketsByUid.entries()) {
    if (excludeUid && uid === excludeUid) continue;
    if (set.size === 0) continue;
    const row = findUserRowByUid(uid);
    if (row && row.approved === 1) {
      for (const client of set) {
        sendWs(client.ws, event);
      }
    }
  }
}

function broadcastToAdmins(event: ServerWsEvent): void {
  for (const [uid, set] of socketsByUid.entries()) {
    if (set.size === 0) continue;
    const row = findUserRowByUid(uid);
    if (row && row.approved === 1 && row.is_admin === 1) {
      for (const client of set) {
        sendWs(client.ws, event);
      }
    }
  }
}

function closeSocketsForToken(tokenHash: string): void {
  for (const tracked of allTrackedSockets) {
    if (tracked.tokenHash === tokenHash) {
      tracked.ws.close(4002, 'Signed out');
    }
  }
}

function closeSocketsForUid(
  uid: string,
  code: number = 4003,
  reason: string = 'Account removed',
): void {
  const set = socketsByUid.get(uid);
  if (!set) return;
  for (const tracked of Array.from(set)) {
    tracked.ws.close(code, reason);
  }
}

function closeOtherSocketsForUid(uid: string, keepTokenHash: string): void {
  const set = socketsByUid.get(uid);
  if (!set) return;
  for (const tracked of Array.from(set)) {
    if (tracked.tokenHash !== keepTokenHash) {
      tracked.ws.close(4001, 'Password changed');
    }
  }
}

function resolveSafeVoicemailPath(fileName: string): string | null {
  if (!/^[a-zA-Z0-9_.-]+$/.test(fileName) || fileName.includes('..')) {
    return null;
  }
  const resolved = path.resolve(VOICEMAIL_DIR, fileName);
  if (!resolved.startsWith(VOICEMAIL_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

function resolveSafeMediaPath(fileName: string): string | null {
  if (!/^[a-zA-Z0-9_.-]+$/.test(fileName) || fileName.includes('..')) {
    return null;
  }
  const resolved = path.resolve(MEDIA_DIR, fileName);
  if (!resolved.startsWith(MEDIA_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

function unlinkSafeFile(kind: 'voicemail' | 'media', fileName: string | null | undefined): void {
  if (!fileName) return;
  const fullPath =
    kind === 'voicemail' ? resolveSafeVoicemailPath(fileName) : resolveSafeMediaPath(fileName);
  if (!fullPath) return;
  try {
    if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
  } catch {
    // Best-effort cleanup
  }
}

function cleanupUnusedWallpaper(previousWallpaper: string | null | undefined): void {
  if (!previousWallpaper) return;
  const fileName = extractCustomWallpaperFilename(previousWallpaper);
  if (!fileName) return;
  if (!isCustomWallpaperReferenced(previousWallpaper)) {
    unlinkSafeFile('media', fileName);
  }
}

function hasValidImageSignature(buf: Buffer, baseMime: string): boolean {
  if (buf.length < 12) return false;
  if (baseMime === 'image/jpeg' || baseMime === 'image/jpg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (baseMime === 'image/png') {
    return (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (baseMime === 'image/webp') {
    return (
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  if (baseMime === 'image/gif') {
    const hdr = buf.subarray(0, 6).toString('ascii');
    return hdr === 'GIF87a' || hdr === 'GIF89a';
  }
  return false;
}

function hasValidVideoSignature(buf: Buffer, baseMime: string): boolean {
  if (buf.length < 12) return false;
  if (baseMime === 'video/mp4') {
    return buf.subarray(4, 8).toString('ascii') === 'ftyp';
  }
  if (baseMime === 'video/webm') {
    return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
  }
  if (baseMime === 'video/quicktime') {
    const box = buf.subarray(4, 8).toString('ascii');
    return box === 'ftyp' || box === 'moov' || box === 'wide' || box === 'free';
  }
  if (baseMime === 'video/ogg') {
    return buf.subarray(0, 4).toString('ascii') === 'OggS';
  }
  return false;
}

function decodeSafeHeaderText(raw: string | string[] | undefined, maxLen: number): string {
  if (typeof raw !== 'string' || !raw) return '';
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw;
  }
  return decoded.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, maxLen);
}

function sanitizeMediaName(raw: string): string | null {
  if (!raw) return null;
  const base = path.basename(raw.replace(/\\/g, '/')).trim();
  const clean = base.replace(/[^\w.\- ()]/g, '_').slice(0, 120);
  return clean || null;
}

function readImageInlineForGemini(
  buf: Buffer | null | undefined,
  mimeType: string | null | undefined,
): InlineMediaInput | null {
  if (!buf || !mimeType) return null;
  if (
    mimeType !== 'image/jpeg' &&
    mimeType !== 'image/png' &&
    mimeType !== 'image/webp' &&
    mimeType !== 'image/gif'
  ) {
    return null;
  }
  if (buf.length === 0 || buf.length > MAX_GEMINI_INLINE_IMAGE_BYTES) return null;
  return {
    mimeType,
    base64Data: buf.toString('base64'),
  };
}

function checkDmBlockedError(conversationId: string, senderUid: string): string | null {
  const conv = getConversationMeta(conversationId);
  if (!conv || conv.type !== 'dm') return null;
  const peer = getDmPeerRow(conversationId, senderUid);
  if (!peer) return null;
  const blocks = getBlockStatusBetween(senderUid, peer.uid);
  if (blocks.blockedByMe) {
    return `You blocked @${peer.user_id}. Unblock them to send messages.`;
  }
  if (blocks.blockedMe) {
    return 'You cannot send messages to this user.';
  }
  return null;
}

function hasValidAudioSignature(buf: Buffer, baseMime: string): boolean {
  if (buf.length < 12) return false;
  if (baseMime === 'audio/webm') {
    // EBML header: 1A 45 DF A3
    return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
  }
  if (baseMime === 'audio/ogg') {
    return buf.subarray(0, 4).toString('ascii') === 'OggS';
  }
  if (baseMime === 'audio/mp4' || baseMime === 'audio/m4a' || baseMime === 'audio/x-m4a') {
    return buf.subarray(4, 8).toString('ascii') === 'ftyp';
  }
  if (baseMime === 'audio/wav' || baseMime === 'audio/x-wav' || baseMime === 'audio/wave') {
    return (
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WAVE'
    );
  }
  if (baseMime === 'audio/mpeg') {
    const isId3 = buf.subarray(0, 3).toString('ascii') === 'ID3';
    const isFrameSync = buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0;
    return isId3 || isFrameSync;
  }
  if (baseMime === 'audio/aac') {
    const isAdts = buf[0] === 0xff && (buf[1] & 0xf0) === 0xf0;
    const isId3 = buf.subarray(0, 3).toString('ascii') === 'ID3';
    return isAdts || isId3;
  }
  return false;
}

function formatDurationLabel(ms: number | null): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return '0:00';
  const totalSec = Math.max(1, Math.round(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function formatCallDuration(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const mins = Math.floor(safe / 60);
  const rem = safe % 60;
  return `${mins}:${rem.toString().padStart(2, '0')}`;
}

function recordCallLogMessage(conversationId: string, senderUid: string, body: string): void {
  try {
    const msg = createMessageTransaction(conversationId, senderUid, body, null, {
      messageType: 'call',
      skipMarkRead: true,
    });
    broadcastToConversation(conversationId, { type: 'message:created', message: msg });
  } catch (err) {
    console.error('[ChatWeb] Failed to write call log:', err);
  }
}

function persistCallOutcome(params: {
  conversationId: string;
  callerUid: string;
  calleeUid: string;
  video: boolean;
  status: CallLogStatus;
  durationSec: number;
  threadMessage?: string | null;
}): void {
  try {
    recordCallLog({
      conversationId: params.conversationId,
      callerUid: params.callerUid,
      calleeUid: params.calleeUid,
      video: params.video,
      status: params.status,
      durationSec: params.durationSec,
    });
    broadcastToUid(params.callerUid, { type: 'calls:updated' });
    if (params.calleeUid !== ECHO_BOT_UID) {
      broadcastToUid(params.calleeUid, { type: 'calls:updated' });
    }
  } catch (err) {
    console.error('[ChatWeb] Failed to record call history:', err);
  }
  if (params.threadMessage) {
    recordCallLogMessage(params.conversationId, params.callerUid, params.threadMessage);
  }
}

function cleanupCall(call: ActiveCall): void {
  if (call.ringTimer) {
    clearTimeout(call.ringTimer);
    call.ringTimer = null;
  }
  activeCalls.delete(call.callId);
  if (callIdByUid.get(call.callerUid) === call.callId) {
    callIdByUid.delete(call.callerUid);
  }
  if (!call.isBotCall && callIdByUid.get(call.calleeUid) === call.callId) {
    callIdByUid.delete(call.calleeUid);
  }
}

async function sendContextualBotReply(params: {
  conversationId: string;
  convType: 'channel' | 'group' | 'dm';
  convName: string;
  convTopic: string;
  customPrompt?: string;
  memberUids: string[];
  latestMessage: ChatMessage;
  imageInline?: InlineMediaInput | null;
  voiceTranscript?: string | null;
  replyWithVoice?: boolean;
  voiceName?: BotVoiceName;
}): Promise<void> {
  const {
    conversationId,
    convType,
    convName,
    convTopic,
    customPrompt,
    memberUids,
    latestMessage,
    imageInline,
    voiceTranscript,
    replyWithVoice,
    voiceName,
  } = params;

  broadcastToUids(memberUids, {
    type: 'typing:update',
    conversationId,
    uid: ECHO_BOT_UID,
    userId: ECHO_BOT_USER_ID,
    displayName: ECHO_BOT_DISPLAY_NAME,
    isTyping: true,
  });

  try {
    const recentMessages = listConversationMessages(conversationId, 16, undefined, ECHO_BOT_UID);
    const shouldSynthesizeVoice = Boolean(replyWithVoice) && !isTtsQuotaCoolingDown();
    const replyBody = await generateContextualBotReply({
      conversationType: convType,
      conversationName: convName,
      conversationTopic: convTopic,
      customPrompt,
      recentMessages,
      latestMessage,
      voiceTranscript: voiceTranscript ?? null,
      forVoicePlayback: shouldSynthesizeVoice,
      senderDisplayName: latestMessage.senderDisplayName,
      senderUserId: latestMessage.senderUserId,
      imageInline: imageInline ?? null,
    });

    if (shouldSynthesizeVoice) {
      try {
        const wavBuf = await synthesizeBotSpeech({
          text: replyBody,
          voiceName: voiceName ?? 'Kore',
        });
        const wavName = `vm_${crypto.randomBytes(16).toString('hex')}.wav`;
        const wavPath = resolveSafeVoicemailPath(wavName);
        if (wavPath) {
          fs.writeFileSync(wavPath, wavBuf);
          const durationMs = estimateWavDurationMs(wavBuf);
          const voiceMsg = createMessageTransaction(
            conversationId,
            ECHO_BOT_UID,
            replyBody,
            latestMessage.id,
            {
              messageType: 'voicemail',
              audioFile: wavName,
              audioMime: 'audio/wav',
              audioDurationMs: durationMs,
              audioSizeBytes: wavBuf.length,
              createdAt: Math.max(Date.now(), latestMessage.createdAt + 1),
            },
          );
          broadcastToConversation(conversationId, {
            type: 'message:created',
            message: voiceMsg,
          });
          return;
        }
      } catch (ttsErr) {
        if (isQuotaOrRateLimitError(ttsErr)) {
          logQuotaNoticeOnce(
            'tts:inline-fallback',
            'All TTS models hit free-tier quota; delivering inline text replies while TTS cools down.',
          );
        } else {
          console.warn('[CyberKing AI Bot TTS Fallback]', summarizeGeminiError(ttsErr));
        }
      }
    }

    const botMsg = createMessageTransaction(
      conversationId,
      ECHO_BOT_UID,
      replyBody,
      latestMessage.id,
      {
        createdAt: Math.max(Date.now(), latestMessage.createdAt + 1),
      },
    );
    broadcastToConversation(conversationId, {
      type: 'message:created',
      message: botMsg,
    });
  } catch (err) {
    if (isQuotaOrRateLimitError(err)) {
      logQuotaNoticeOnce('bot:reply-quota', summarizeGeminiError(err));
    } else {
      console.warn('[CyberKing AI Bot Reply Error]', summarizeGeminiError(err));
    }
    const errText = formatGeminiErrorMessage(err);
    try {
      const noticeMsg = createMessageTransaction(
        conversationId,
        ECHO_BOT_UID,
        errText,
        latestMessage.id,
        {
          createdAt: Math.max(Date.now(), latestMessage.createdAt + 1),
        },
      );
      broadcastToConversation(conversationId, {
        type: 'message:created',
        message: noticeMsg,
      });
    } catch {
      // Ignore secondary persistence error
    }
  } finally {
    broadcastToConversation(conversationId, {
      type: 'typing:update',
      conversationId,
      uid: ECHO_BOT_UID,
      userId: ECHO_BOT_USER_ID,
      displayName: ECHO_BOT_DISPLAY_NAME,
      isTyping: false,
    });
  }
}

async function handleAutomatedBotAndModeration(params: {
  conversationId: string;
  senderUid: string;
  message: ChatMessage;
  imageBuffer?: Buffer | null;
  audioBuffer?: Buffer | null;
  audioMime?: string | null;
}): Promise<void> {
  const { conversationId, senderUid, message, imageBuffer, audioBuffer, audioMime } = params;
  if (
    senderUid === ECHO_BOT_UID ||
    message.isAutoReply ||
    message.messageType === 'call' ||
    message.messageType === 'moderation'
  ) {
    return;
  }

  const conv = getConversationMeta(conversationId);
  if (!conv) return;
  const memberUids = getConversationMemberUids(conversationId);
  const imageInline =
    message.messageType === 'image'
      ? readImageInlineForGemini(imageBuffer, message.mediaMime)
      : null;

  // 1. Direct message branch
  if (conv.type === 'dm') {
    const peer = getDmPeerRow(conversationId, senderUid);
    if (!peer || peer.approved !== 1) return;

    if (peer.uid === ECHO_BOT_UID || peer.is_bot === 1) {
      if ((conv.bot_chat_enabled ?? 1) !== 1) return;
      let voiceTranscript: string | null = null;
      const isVoiceMsg = message.messageType === 'voicemail' && audioBuffer && audioMime;
      if (isVoiceMsg && isGeminiConfigured()) {
        try {
          voiceTranscript = (await transcribeAudioBuffer(audioBuffer, audioMime)) || null;
        } catch (tErr) {
          if (isQuotaOrRateLimitError(tErr)) {
            logQuotaNoticeOnce('bot:transcribe-quota', summarizeGeminiError(tErr));
          } else {
            console.warn('[CyberKing AI Bot Transcribe Warning]', summarizeGeminiError(tErr));
          }
        }
      }
      await sendContextualBotReply({
        conversationId,
        convType: 'dm',
        convName: conv.name,
        convTopic: conv.topic,
        customPrompt: conv.bot_prompt ?? '',
        memberUids,
        latestMessage: message,
        imageInline: message.viewOnce ? null : imageInline,
        voiceTranscript,
        replyWithVoice: (conv.bot_voice_enabled ?? 1) === 1,
        voiceName: normalizeBotVoice(conv.bot_voice_name),
      });
      return;
    }

    // Offline DM auto-reply for human recipients (skip if blocked)
    const blocks = getBlockStatusBetween(senderUid, peer.uid);
    if (blocks.blockedByMe || blocks.blockedMe) return;

    const onlineUids = getOnlineUids();
    if (!onlineUids.has(peer.uid) && peer.auto_reply_enabled === 1) {
      const awayBody = (peer.auto_reply_message || '').trim();
      const now = Date.now();
      if (
        awayBody.length > 0 &&
        shouldSendAutoReply(conversationId, peer.uid, peer.auto_reply_cooldown_sec, now)
      ) {
        recordAutoReplySent(conversationId, peer.uid, now);
        const autoMsg = createMessageTransaction(conversationId, peer.uid, awayBody, message.id, {
          isAutoReply: true,
          skipMarkRead: true,
          createdAt: message.createdAt + 2,
        });
        broadcastToUids(memberUids, { type: 'message:created', message: autoMsg });
      }
    }

    // Active inline AI bot participation in personal human-to-human chats when enabled
    if ((conv.bot_chat_enabled ?? 1) === 1) {
      if (message.messageType === 'voicemail' && audioBuffer && audioMime) {
        let voiceTranscript: string | null = null;
        if (isGeminiConfigured()) {
          try {
            voiceTranscript = (await transcribeAudioBuffer(audioBuffer, audioMime)) || null;
          } catch (tErr) {
            if (isQuotaOrRateLimitError(tErr)) {
              logQuotaNoticeOnce('bot:transcribe-quota', summarizeGeminiError(tErr));
            } else {
              console.warn('[CyberKing DM Bot Transcribe Warning]', summarizeGeminiError(tErr));
            }
          }
        }
        await sendContextualBotReply({
          conversationId,
          convType: 'dm',
          convName: conv.name,
          convTopic: conv.topic,
          customPrompt: conv.bot_prompt ?? '',
          memberUids,
          latestMessage: message,
          voiceTranscript,
          replyWithVoice: (conv.bot_voice_enabled ?? 1) === 1,
          voiceName: normalizeBotVoice(conv.bot_voice_name),
        });
      } else if (
        message.messageType === 'text' ||
        message.messageType === 'image' ||
        message.messageType === 'video'
      ) {
        await sendContextualBotReply({
          conversationId,
          convType: 'dm',
          convName: conv.name,
          convTopic: conv.topic,
          customPrompt: conv.bot_prompt ?? '',
          memberUids,
          latestMessage: message,
          imageInline: message.viewOnce ? null : imageInline,
          replyWithVoice: (conv.bot_voice_enabled ?? 1) === 1,
          voiceName: normalizeBotVoice(conv.bot_voice_name),
        });
      }
    }
    return;
  }

  // 2. Group branch
  const botIsMember = memberUids.includes(ECHO_BOT_UID);
  if (!botIsMember) return;

  // Explicit moderation reply command: "@mia delete" or "@mia remove" by admin or group creator
  if (
    message.messageType === 'text' &&
    message.replyToId &&
    /^@(?:mia|echobot)\s+(?:delete|remove)(?:\s+.*)?$/i.test(message.body.trim())
  ) {
    const senderRow = findUserRowByUid(senderUid);
    if (senderRow && canManageConversation(conv, senderUid, senderRow.is_admin === 1)) {
      const customReason = message.body
        .trim()
        .replace(/^@(?:mia|echobot)\s+(?:delete|remove)\s*/i, '')
        .trim()
        .slice(0, 120);
      const removed = deleteMessageByModeratorTransaction({
        messageId: message.replyToId,
        category: 'moderator_command',
        reason: customReason || `Removed at @${senderRow.user_id}'s request`,
        moderatorType: senderRow.is_admin === 1 ? 'admin' : 'creator',
      });
      if (removed) {
        unlinkSafeFile('voicemail', removed.orphanAudioFile);
        unlinkSafeFile('media', removed.orphanMediaFile);
        const currentMembers = getConversationMemberUids(conversationId);
        broadcastToUids(currentMembers, {
          type: 'message:deleted',
          conversationId: removed.conversationId,
          messageId: removed.messageId,
        });
        broadcastToUids(currentMembers, {
          type: 'message:created',
          message: removed.noticeMessage,
        });
        return;
      }
    }
  }

  // Automated AI group moderation (runs BEFORE any mention reply, including view-once photos)
  if (conv.bot_moderation_enabled === 1) {
    const verdict = await moderateGroupContent({
      groupName: conv.name,
      groupTopic: conv.topic,
      customPrompt: conv.bot_prompt ?? '',
      restrictedKeywords: conv.restricted_keywords ?? '',
      senderUserId: message.senderUserId,
      messageType: message.messageType,
      text: message.body,
      mediaName: message.mediaName,
      imageInline,
    });
    if (!verdict.allowed) {
      const removed = deleteMessageByModeratorTransaction({
        messageId: message.id,
        category: verdict.category,
        reason: verdict.reason,
        moderatorType: 'ai_bot',
      });
      if (removed) {
        unlinkSafeFile('voicemail', removed.orphanAudioFile);
        unlinkSafeFile('media', removed.orphanMediaFile);
        const currentMembers = getConversationMemberUids(conversationId);
        broadcastToUids(currentMembers, {
          type: 'message:deleted',
          conversationId: removed.conversationId,
          messageId: removed.messageId,
        });
        broadcastToUids(currentMembers, {
          type: 'message:created',
          message: removed.noticeMessage,
        });
      }
      return;
    }
  }

  // 3. Active contextual AI participation in group chats (text, media, and voice messages)
  if ((conv.bot_chat_enabled ?? 1) !== 1) {
    return;
  }

  if (message.messageType === 'voicemail' && audioBuffer && audioMime) {
    let voiceTranscript: string | null = null;
    if (isGeminiConfigured()) {
      try {
        voiceTranscript = (await transcribeAudioBuffer(audioBuffer, audioMime)) || null;
      } catch (tErr) {
        if (isQuotaOrRateLimitError(tErr)) {
          logQuotaNoticeOnce('bot:transcribe-quota', summarizeGeminiError(tErr));
        } else {
          console.warn('[CyberKing Group Bot Transcribe Warning]', summarizeGeminiError(tErr));
        }
      }
    }
    await sendContextualBotReply({
      conversationId,
      convType: conv.type,
      convName: conv.name,
      convTopic: conv.topic,
      customPrompt: conv.bot_prompt ?? '',
      memberUids,
      latestMessage: message,
      voiceTranscript,
      replyWithVoice: (conv.bot_voice_enabled ?? 1) === 1,
      voiceName: normalizeBotVoice(conv.bot_voice_name),
    });
    return;
  }

  if (
    message.messageType === 'text' ||
    message.messageType === 'image' ||
    message.messageType === 'video'
  ) {
    await sendContextualBotReply({
      conversationId,
      convType: conv.type,
      convName: conv.name,
      convTopic: conv.topic,
      customPrompt: conv.bot_prompt ?? '',
      memberUids,
      latestMessage: message,
      imageInline: message.viewOnce ? null : imageInline,
      replyWithVoice: (conv.bot_voice_enabled ?? 1) === 1,
      voiceName: normalizeBotVoice(conv.bot_voice_name),
    });
  }
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return null;
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  if (token.length < 20 || token.length > 256) return null;
  return token;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const tokenHash = hashToken(token);
  const user = resolveSessionUser(tokenHash);
  if (!user) {
    res.status(401).json({ error: 'Session expired. Please log in again.' });
    return;
  }
  req.user = user;
  req.tokenHash = tokenHash;
  next();
}

function requireApproved(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (!req.user.approved) {
    res.status(403).json({ error: 'Account is waiting for admin approval.' });
    return;
  }
  next();
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user || !req.user.approved || !req.user.isAdmin) {
    res.status(403).json({ error: 'Admin access required.' });
    return;
  }
  next();
}

function getClientKey(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function handleError(res: Response, err: unknown): void {
  const status =
    typeof err === 'object' &&
    err !== null &&
    'statusCode' in err &&
    typeof (err as { statusCode: unknown }).statusCode === 'number'
      ? (err as { statusCode: number }).statusCode
      : 500;
  if (status >= 500) {
    console.error('[ChatWeb API Error]', err);
    res.status(500).json({ error: 'Something went wrong on the server.' });
    return;
  }
  const message = err instanceof Error ? err.message : 'Request failed.';
  res.status(status).json({ error: message });
}

// ---------- Auth routes ----------

app.get('/api/auth/status', (_req, res) => {
  res.json({
    hasUsers: hasAnyUsers(),
    emailDeliveryConfigured: isEmailDeliveryConfigured(),
    ownerRecoveryConfigured: isOwnerRecoveryConfigured(),
    googleAuthEnabled: isGoogleAuthConfigured(),
  });
});

app.post('/api/auth/signup', async (req, res) => {
  if (!authLimiter.check(`signup:${getClientKey(req)}`)) {
    res.status(429).json({ error: 'Too many signup attempts. Please try again shortly.' });
    return;
  }

  const email = normalizeEmail(req.body?.email);
  if (!email) {
    res.status(400).json({ error: 'Enter a valid email address.' });
    return;
  }

  const password = validatePassword(req.body?.password);
  if (!password) {
    res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
    return;
  }

  const userId = normalizeUserId(req.body?.userId);
  if (!userId) {
    res.status(400).json({ error: 'User ID: 3–20 lowercase letters, numbers, or underscore.' });
    return;
  }

  const displayName = normalizeDisplayName(req.body?.displayName, userId);

  try {
    const passwordHash = await hashPassword(password);
    const { user, isFirstUser } = registerUserTransaction({
      email,
      userId,
      displayName,
      passwordHash,
    });
    const token = generateOpaqueToken();
    createSession(hashToken(token), user.uid);

    if (!isFirstUser) {
      broadcastToApproved({ type: 'directory:updated' });
      broadcastToAdmins({ type: 'admin:users_updated' });
    }

    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json({ token, user, isFirstUser });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/auth/login', async (req, res) => {
  const clientIp = getClientKey(req);
  if (!authLimiter.check(`login:${clientIp}`)) {
    res.status(429).json({ error: 'Too many login attempts. Please try again shortly.' });
    return;
  }

  const email = normalizeEmail(req.body?.email);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!email || password.length === 0 || password.length > 128) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }

  try {
    const row = findUserRowByEmail(email);
    if (!row || row.is_bot === 1) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    const valid = await verifyPassword(password, row.password_hash);
    if (!valid) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    const now = Date.now();
    touchUserLastSeen(row.uid, now);
    const token = generateOpaqueToken();
    createSession(hashToken(token), row.uid);

    const user = mapUserSelf({ ...row, last_seen_at: now });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ token, user });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/auth/google', async (req, res) => {
  const clientIp = getClientKey(req);
  if (!authLimiter.check(`google:${clientIp}`)) {
    res.status(429).json({ error: 'Too many sign-in attempts. Please try again shortly.' });
    return;
  }

  if (!isGoogleAuthConfigured()) {
    res.status(503).json({ error: 'Google Sign-In is not enabled on this server.' });
    return;
  }

  const authHeader = req.headers.authorization;
  const accessToken =
    typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : '';
  const firebaseIdToken =
    typeof req.body?.firebaseIdToken === 'string' ? req.body.firebaseIdToken.trim() : '';

  if (!accessToken || !firebaseIdToken) {
    res.status(401).json({ error: 'Google authentication credentials are required.' });
    return;
  }

  try {
    const verified = await verifyGoogleSignIn({ accessToken, firebaseIdToken });

    // Match existing account by Google subject ID or verified email address
    const existing = linkOrLoginGoogleUserTransaction({
      googleSub: verified.googleSub,
      email: verified.email,
    });
    if (existing) {
      const token = generateOpaqueToken();
      createSession(hashToken(token), existing.user.uid);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        needsHandle: false,
        token,
        user: existing.user,
        linked: existing.linked,
      });
      return;
    }

    // New user: prompt for a unique @user_id if not submitted yet
    const rawUserId = typeof req.body?.userId === 'string' ? req.body.userId.trim() : '';
    if (!rawUserId) {
      const suggestedUserId = suggestAvailableUserId(verified.email, verified.displayName);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        needsHandle: true,
        email: verified.email,
        displayName: verified.displayName || suggestedUserId,
        suggestedUserId,
      });
      return;
    }

    const userId = normalizeUserId(rawUserId.replace(/^@+/, ''));
    if (!userId) {
      res.status(400).json({ error: 'User ID: 3–20 lowercase letters, numbers, or underscore.' });
      return;
    }

    const displayName = normalizeDisplayName(
      typeof req.body?.displayName === 'string' && req.body.displayName.trim().length > 0
        ? req.body.displayName
        : verified.displayName,
      userId,
    );

    const { user, isFirstUser } = registerGoogleUserTransaction({
      email: verified.email,
      googleSub: verified.googleSub,
      userId,
      displayName,
    });
    const token = generateOpaqueToken();
    createSession(hashToken(token), user.uid);

    if (!isFirstUser) {
      broadcastToApproved({ type: 'directory:updated' });
      broadcastToAdmins({ type: 'admin:users_updated' });
    }

    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json({
      needsHandle: false,
      token,
      user,
      isFirstUser,
    });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res) => {
  if (req.tokenHash) {
    revokeSession(req.tokenHash);
    closeSocketsForToken(req.tokenHash);
  }
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({ user: req.user });
});

app.post('/api/auth/password-reset/request', async (req, res) => {
  const clientIp = getClientKey(req);
  if (!resetLimiter.check(`reset-req:ip:${clientIp}`)) {
    res.status(429).json({ error: 'Too many password reset requests. Please try again later.' });
    return;
  }

  const email = normalizeEmail(req.body?.email);
  if (!email) {
    res.status(400).json({ error: 'Enter a valid email address.' });
    return;
  }

  const emailDelivery = isEmailDeliveryConfigured();
  const genericMessage = emailDelivery
    ? 'If an account matches that email, a one-time verification code has been sent. It expires in 15 minutes.'
    : 'If an account matches that email, your reset request has been sent to an administrator. Enter the one-time code they provide, or use your saved recovery key.';

  // Throttle per email silently so callers cannot probe whether an account exists
  if (resetLimiter.check(`reset-req:email:${email}`)) {
    try {
      const row = findUserRowByEmail(email);
      if (row && row.is_bot === 0) {
        if (emailDelivery) {
          const code = generateResetCode();
          const codeHash = hashToken(normalizeSecretCode(code));
          issuePasswordResetTokenTransaction(row.uid, codeHash, 'email', RESET_CODE_TTL_MS);
          const delivered = await sendResetCodeEmail(row.email, row.user_id, code);
          if (!delivered) {
            // Fall back to admin approval queue if outbound mail fails
            flagPendingPasswordReset(row.uid);
            broadcastToAdmins({ type: 'admin:users_updated' });
          }
        } else {
          flagPendingPasswordReset(row.uid);
          broadcastToAdmins({ type: 'admin:users_updated' });
        }
      }
    } catch (err) {
      console.error('[ChatWeb] Password reset request error:', err);
    }
  }

  res.setHeader('Cache-Control', 'no-store');
  res.json({
    ok: true,
    delivery: emailDelivery ? 'email' : 'admin',
    message: genericMessage,
  });
});

app.post('/api/auth/password-reset/verify', (req, res) => {
  const clientIp = getClientKey(req);
  if (!resetLimiter.check(`reset-ver:ip:${clientIp}`)) {
    res.status(429).json({ error: 'Too many verification attempts. Please try again later.' });
    return;
  }

  const email = normalizeEmail(req.body?.email);
  const normalizedCode = normalizeSecretCode(req.body?.code);
  if (!email || normalizedCode.length !== 8) {
    res.status(400).json({ error: 'Invalid or expired verification code.' });
    return;
  }

  const valid = verifyPasswordResetCodeTransaction(email, hashToken(normalizedCode));
  if (!valid) {
    res.status(400).json({ error: 'Invalid or expired verification code.' });
    return;
  }

  res.setHeader('Cache-Control', 'no-store');
  res.json({ valid: true });
});

app.post('/api/auth/password-reset/confirm', async (req, res) => {
  const clientIp = getClientKey(req);
  if (!resetLimiter.check(`reset-cfm:ip:${clientIp}`)) {
    res.status(429).json({ error: 'Too many reset attempts. Please try again later.' });
    return;
  }

  const email = normalizeEmail(req.body?.email);
  if (!email) {
    res.status(400).json({ error: 'Enter a valid email address.' });
    return;
  }

  const rawMode = req.body?.mode;
  const mode: 'code' | 'recovery_key' | 'owner_passcode' =
    rawMode === 'recovery_key'
      ? 'recovery_key'
      : rawMode === 'owner_passcode'
        ? 'owner_passcode'
        : 'code';

  const newPassword = validatePassword(req.body?.newPassword);
  if (!newPassword) {
    res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
    return;
  }

  try {
    if (mode === 'owner_passcode') {
      const configured = getConfiguredOwnerPasscode();
      const provided = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
      if (
        !configured ||
        provided.length < MIN_OWNER_RECOVERY_PASSCODE_LEN ||
        provided.length > 256 ||
        !safeHashEqual(hashToken(configured), hashToken(provided))
      ) {
        res.status(400).json({ error: 'Invalid email or recovery passcode.' });
        return;
      }
      const newPasswordHash = await hashPassword(newPassword);
      const result = resetPasswordWithVerifiedOwnerTransaction(email, newPasswordHash);
      closeSocketsForUid(result.uid, 4001, 'Password reset');
      broadcastToAdmins({ type: 'admin:users_updated' });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true });
      return;
    }

    const normalizedSecret = normalizeSecretCode(req.body?.code);
    const expectedLength = mode === 'recovery_key' ? 16 : 8;
    if (normalizedSecret.length !== expectedLength) {
      res.status(400).json({
        error:
          mode === 'recovery_key'
            ? 'Invalid email or recovery key.'
            : 'Invalid or expired verification code.',
      });
      return;
    }

    const newPasswordHash = await hashPassword(newPassword);
    const secretHash = hashToken(normalizedSecret);
    const result =
      mode === 'recovery_key'
        ? resetPasswordWithRecoveryKeyTransaction(email, secretHash, newPasswordHash)
        : confirmPasswordResetTransaction(email, secretHash, newPasswordHash);

    closeSocketsForUid(result.uid, 4001, 'Password reset');
    broadcastToAdmins({ type: 'admin:users_updated' });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/auth/change-password', requireAuth, async (req: AuthedRequest, res) => {
  if (!resetLimiter.check(`pw-change:${req.user!.uid}`)) {
    res.status(429).json({ error: 'Too many password change attempts. Please try again later.' });
    return;
  }

  const currentPassword =
    typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
  if (currentPassword.length === 0 || currentPassword.length > 128) {
    res.status(400).json({ error: 'Enter your current password.' });
    return;
  }

  const newPassword = validatePassword(req.body?.newPassword);
  if (!newPassword) {
    res.status(400).json({ error: 'New password must be between 6 and 128 characters.' });
    return;
  }

  if (newPassword === currentPassword) {
    res.status(400).json({ error: 'Choose a new password different from your current password.' });
    return;
  }

  try {
    const row = findUserRowByUid(req.user!.uid);
    if (!row || row.is_bot === 1) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const valid = await verifyPassword(currentPassword, row.password_hash);
    if (!valid) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }
    const newPasswordHash = await hashPassword(newPassword);
    changePasswordTransaction(req.user!.uid, newPasswordHash, req.tokenHash!);
    closeOtherSocketsForUid(req.user!.uid, req.tokenHash!);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

app.post(
  '/api/auth/recovery-key',
  requireAuth,
  requireApproved,
  async (req: AuthedRequest, res) => {
    if (!resetLimiter.check(`rec-key:${req.user!.uid}`)) {
      res.status(429).json({ error: 'Too many recovery key requests. Please try again later.' });
      return;
    }

    const currentPassword =
      typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    if (currentPassword.length === 0 || currentPassword.length > 128) {
      res.status(400).json({ error: 'Enter your current password to continue.' });
      return;
    }

    try {
      const row = findUserRowByUid(req.user!.uid);
      if (!row || row.is_bot === 1) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const valid = await verifyPassword(currentPassword, row.password_hash);
      if (!valid) {
        res.status(401).json({ error: 'Current password is incorrect.' });
        return;
      }
      const recoveryKey = generateRecoveryKey();
      saveRecoveryKeyHash(req.user!.uid, hashToken(normalizeSecretCode(recoveryKey)));
      res.setHeader('Cache-Control', 'no-store');
      res.json({ recoveryKey });
    } catch (err) {
      handleError(res, err);
    }
  },
);

// ---------- Auto-reply settings routes ----------

app.get('/api/settings/auto-reply', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  try {
    res.json({ settings: getAutoReplySettings(req.user!.uid) });
  } catch (err) {
    handleError(res, err);
  }
});

app.patch('/api/settings/auto-reply', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const enabled = req.body?.enabled;
  if (typeof enabled !== 'boolean') {
    res.status(400).json({ error: 'Auto-reply enabled flag must be a boolean.' });
    return;
  }
  const message =
    typeof req.body?.message === 'string' ? req.body.message.trim().slice(0, 500) : '';
  if (enabled && message.length === 0) {
    res.status(400).json({ error: 'Enter an auto-reply message before turning it on.' });
    return;
  }
  const rawCooldown = Number(req.body?.cooldownSec ?? 300);
  const cooldownSec = VALID_COOLDOWNS.has(rawCooldown) ? rawCooldown : 300;

  try {
    const saved = updateAutoReplySettings(req.user!.uid, {
      enabled,
      message: message || req.user!.autoReplyMessage,
      cooldownSec,
    });
    res.json({ settings: saved });
  } catch (err) {
    handleError(res, err);
  }
});

// ---------- WhatsApp-style user preferences & blocked contacts ----------

app.patch('/api/settings/preferences', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const partial: Partial<UserPreferences> = {};
  let privacyChanged = false;

  const visFields: Array<'lastSeenVisibility' | 'aboutVisibility' | 'statusVisibility'> = [
    'lastSeenVisibility',
    'aboutVisibility',
    'statusVisibility',
  ];
  for (const field of visFields) {
    if (body[field] !== undefined) {
      if (
        typeof body[field] !== 'string' ||
        !VALID_PRIVACY_VISIBILITY.has(body[field] as PrivacyVisibility)
      ) {
        res
          .status(400)
          .json({ error: `Invalid ${field} value. Use everyone, contacts, or nobody.` });
        return;
      }
      partial[field] = body[field] as PrivacyVisibility;
      privacyChanged = true;
    }
  }

  if (body.fontSize !== undefined) {
    if (
      typeof body.fontSize !== 'string' ||
      !VALID_CHAT_FONT_SIZES.has(body.fontSize as ChatFontSize)
    ) {
      res.status(400).json({ error: 'Invalid font size. Use small, medium, or large.' });
      return;
    }
    partial.fontSize = body.fontSize as ChatFontSize;
  }

  const boolFields: Array<
    | 'readReceipts'
    | 'enterToSend'
    | 'autoDownloadMedia'
    | 'notifyMessages'
    | 'notifyGroups'
    | 'notifyCalls'
    | 'notifySound'
    | 'notifyPreviews'
  > = [
    'readReceipts',
    'enterToSend',
    'autoDownloadMedia',
    'notifyMessages',
    'notifyGroups',
    'notifyCalls',
    'notifySound',
    'notifyPreviews',
  ];
  for (const field of boolFields) {
    if (body[field] !== undefined) {
      if (typeof body[field] !== 'boolean') {
        res.status(400).json({ error: `${field} must be a boolean.` });
        return;
      }
      partial[field] = body[field] as boolean;
    }
  }

  try {
    const user = updateUserPreferences(req.user!.uid, partial);
    if (privacyChanged) {
      broadcastToApproved({ type: 'directory:updated' }, req.user!.uid);
      broadcastToApproved({ type: 'statuses:updated', scope: 'profile' }, req.user!.uid);
    }
    res.json({ user });
  } catch (err) {
    handleError(res, err);
  }
});

app.get('/api/blocks', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  try {
    res.json({ blocked: listBlockedUsers(req.user!.uid) });
  } catch (err) {
    handleError(res, err);
  }
});

// ---------- Directory, profile, wallpaper, block & report routes ----------

app.get('/api/users', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  res.json({ users: listApprovedUsers(getOnlineUids(), req.user!.uid) });
});

app.get('/api/users/:id/profile', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const rawId = typeof req.params.id === 'string' ? req.params.id.replace(/^@+/, '').trim() : '';
  const safeId = validateSafeId(rawId);
  if (!safeId) {
    res.status(400).json({ error: 'Invalid user identifier.' });
    return;
  }
  const profile = getUserProfileDetail(req.user!.uid, safeId, getOnlineUids());
  if (!profile) {
    res.status(404).json({ error: 'User profile not found.' });
    return;
  }
  res.json({ profile });
});

app.patch('/api/profile', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const updates: { displayName?: string; bio?: string; wallpaper?: string } = {};
  if (req.body?.displayName !== undefined) {
    const clean = normalizeDisplayName(req.body.displayName, '');
    if (!clean) {
      res.status(400).json({ error: 'Display name must be between 1 and 40 characters.' });
      return;
    }
    updates.displayName = clean;
  }
  if (req.body?.bio !== undefined) {
    if (typeof req.body.bio !== 'string') {
      res.status(400).json({ error: 'Description must be text.' });
      return;
    }
    updates.bio = req.body.bio.trim().slice(0, 240);
  }
  if (req.body?.wallpaper !== undefined) {
    if (typeof req.body.wallpaper !== 'string' || !isValidWallpaperValue(req.body.wallpaper)) {
      res.status(400).json({ error: 'Invalid wallpaper selection.' });
      return;
    }
    const customFile = extractCustomWallpaperFilename(req.body.wallpaper);
    if (customFile) {
      const fullPath = resolveSafeMediaPath(customFile);
      if (!fullPath || !fs.existsSync(fullPath)) {
        res.status(400).json({ error: 'Selected custom wallpaper was not found.' });
        return;
      }
    }
    updates.wallpaper = req.body.wallpaper;
  }

  try {
    const previousWallpaper = req.user!.wallpaper;
    const user = updateUserProfile(req.user!.uid, updates);
    if (updates.wallpaper !== undefined && previousWallpaper !== user.wallpaper) {
      cleanupUnusedWallpaper(previousWallpaper);
    }
    broadcastToApproved({ type: 'directory:updated' });
    res.json({ user });
  } catch (err) {
    handleError(res, err);
  }
});

app.post(
  '/api/profile/wallpaper',
  requireAuth,
  requireApproved,
  express.raw({ type: () => true, limit: MAX_WALLPAPER_BYTES }),
  (req: AuthedRequest, res) => {
    if (!mediaLimiter.check(`wp:${req.user!.uid}`)) {
      res.status(429).json({ error: 'Too many wallpaper uploads. Please wait a moment.' });
      return;
    }
    const rawContentType =
      typeof req.headers['content-type'] === 'string'
        ? req.headers['content-type'].split(';')[0].trim().toLowerCase()
        : '';
    const mimeEntry = ALLOWED_WALLPAPER_MIME[rawContentType];
    if (!mimeEntry) {
      res.status(415).json({ error: 'Unsupported wallpaper image. Use JPEG, PNG, or WebP.' });
      return;
    }
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (buf.length < 32 || buf.length > MAX_WALLPAPER_BYTES) {
      res.status(400).json({ error: 'Wallpaper image must be under 6 MB.' });
      return;
    }
    if (!hasValidImageSignature(buf, rawContentType)) {
      res.status(400).json({ error: 'Uploaded file is not a valid JPEG, PNG, or WebP image.' });
      return;
    }

    const fileName = `wp_${crypto.randomBytes(16).toString('hex')}.${mimeEntry.ext}`;
    const filePath = resolveSafeMediaPath(fileName);
    if (!filePath) {
      res.status(500).json({ error: 'Unable to store wallpaper.' });
      return;
    }

    try {
      fs.writeFileSync(filePath, buf);
      const { user, previousWallpaper } = setUserWallpaper(req.user!.uid, `custom:${fileName}`);
      if (previousWallpaper !== user.wallpaper) {
        cleanupUnusedWallpaper(previousWallpaper);
      }
      broadcastToApproved({ type: 'directory:updated' });
      res.status(201).json({ user });
    } catch (err) {
      unlinkSafeFile('media', fileName);
      handleError(res, err);
    }
  },
);

app.post(
  '/api/profile/avatar',
  requireAuth,
  requireApproved,
  express.raw({ type: () => true, limit: MAX_AVATAR_BYTES }),
  (req: AuthedRequest, res) => {
    if (!mediaLimiter.check(`uav:${req.user!.uid}`)) {
      res.status(429).json({ error: 'Too many photo uploads. Please wait a moment.' });
      return;
    }
    const rawContentType =
      typeof req.headers['content-type'] === 'string'
        ? req.headers['content-type'].split(';')[0].trim().toLowerCase()
        : '';
    const mimeEntry = ALLOWED_WALLPAPER_MIME[rawContentType];
    if (!mimeEntry) {
      res.status(415).json({ error: 'Unsupported profile picture format. Use JPEG, PNG, or WebP.' });
      return;
    }
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (buf.length < 32 || buf.length > MAX_AVATAR_BYTES) {
      res.status(400).json({ error: 'Profile picture must be under 4 MB.' });
      return;
    }
    if (!hasValidImageSignature(buf, rawContentType)) {
      res.status(400).json({ error: 'Uploaded file is not a valid JPEG, PNG, or WebP image.' });
      return;
    }

    const fileName = `usr_av_${crypto.randomBytes(16).toString('hex')}.${mimeEntry.ext}`;
    const filePath = resolveSafeMediaPath(fileName);
    if (!filePath) {
      res.status(500).json({ error: 'Unable to store profile picture.' });
      return;
    }

    try {
      fs.writeFileSync(filePath, buf);
      const { user, previousAvatar } = setUserAvatar(req.user!.uid, fileName);
      if (previousAvatar && previousAvatar !== fileName) {
        unlinkSafeFile('media', previousAvatar);
      }
      broadcastToApproved({ type: 'directory:updated' });
      res.status(201).json({ user });
    } catch (err) {
      unlinkSafeFile('media', fileName);
      handleError(res, err);
    }
  },
);

app.delete('/api/profile/avatar', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  try {
    const { user, previousAvatar } = setUserAvatar(req.user!.uid, null);
    if (previousAvatar) {
      unlinkSafeFile('media', previousAvatar);
    }
    broadcastToApproved({ type: 'directory:updated' });
    res.json({ user });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/users/:uid/block', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const targetUid = validateSafeId(req.params.uid);
  if (!targetUid) {
    res.status(400).json({ error: 'Invalid user identifier.' });
    return;
  }
  try {
    blockUser(req.user!.uid, targetUid);
    broadcastToUids([req.user!.uid, targetUid], { type: 'blocks:updated' });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

app.delete('/api/users/:uid/block', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const targetUid = validateSafeId(req.params.uid);
  if (!targetUid) {
    res.status(400).json({ error: 'Invalid user identifier.' });
    return;
  }
  try {
    unblockUser(req.user!.uid, targetUid);
    broadcastToUids([req.user!.uid, targetUid], { type: 'blocks:updated' });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/reports', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  if (!reportLimiter.check(`rpt:${req.user!.uid}`)) {
    res.status(429).json({ error: 'Too many reports submitted recently. Please try again later.' });
    return;
  }
  const reportedUid = validateSafeId(req.body?.reportedUid);
  if (!reportedUid) {
    res.status(400).json({ error: 'Invalid reported user identifier.' });
    return;
  }
  const rawReason = typeof req.body?.reason === 'string' ? req.body.reason.trim().toLowerCase() : '';
  if (!VALID_REPORT_REASONS.has(rawReason)) {
    res.status(400).json({ error: 'Please choose a valid report reason.' });
    return;
  }
  const details =
    typeof req.body?.details === 'string' ? req.body.details.trim().slice(0, 600) : '';
  const conversationId =
    typeof req.body?.conversationId === 'string' && req.body.conversationId
      ? validateSafeId(req.body.conversationId)
      : null;
  const messageId =
    typeof req.body?.messageId === 'string' && req.body.messageId
      ? validateSafeId(req.body.messageId)
      : null;

  try {
    const created = createUserReport({
      reporterUid: req.user!.uid,
      reportedUid,
      conversationId,
      messageId,
      reason: rawReason,
      details,
    });
    broadcastToAdmins({ type: 'admin:reports_updated' });
    res.status(201).json({ report: created });
  } catch (err) {
    handleError(res, err);
  }
});

// ---------- Admin routes ----------

app.get('/api/admin/users', requireAuth, requireAdmin, (_req, res) => {
  res.json({ users: listAllUsersForAdmin(getOnlineUids()) });
});

app.get('/api/admin/reports', requireAuth, requireAdmin, (_req, res) => {
  res.json({ reports: listUserReportsForAdmin() });
});

app.patch('/api/admin/reports/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const reportId = validateSafeId(req.params.id);
  const status = req.body?.status;
  if (!reportId || (status !== 'reviewed' && status !== 'dismissed')) {
    res.status(400).json({ error: 'Invalid report status update.' });
    return;
  }
  try {
    updateUserReportStatus(reportId, status, req.user!.uid);
    broadcastToAdmins({ type: 'admin:reports_updated' });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/admin/users/:uid/approve', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const uid = validateSafeId(req.params.uid);
  if (!uid) {
    res.status(400).json({ error: 'Invalid user identifier.' });
    return;
  }
  try {
    const updated = approveUserTransaction(uid);
    broadcastToUid(uid, {
      type: 'user:status',
      approved: updated.approved,
      isAdmin: updated.isAdmin,
    });
    broadcastToApproved({ type: 'directory:updated' });
    broadcastToAdmins({ type: 'admin:users_updated' });
    res.json({ user: updated });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/admin/users/:uid/revoke', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const uid = validateSafeId(req.params.uid);
  if (!uid) {
    res.status(400).json({ error: 'Invalid user identifier.' });
    return;
  }
  try {
    const updated = revokeUserTransaction(uid, req.user!.uid);
    broadcastToUid(uid, {
      type: 'user:status',
      approved: updated.approved,
      isAdmin: updated.isAdmin,
    });
    broadcastToApproved({ type: 'directory:updated' });
    broadcastToAdmins({ type: 'admin:users_updated' });
    res.json({ user: updated });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/admin/users/:uid/role', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const uid = validateSafeId(req.params.uid);
  if (!uid || typeof req.body?.isAdmin !== 'boolean') {
    res.status(400).json({ error: 'Invalid role update request.' });
    return;
  }
  try {
    const updated = updateAdminRoleTransaction(uid, req.body.isAdmin, req.user!.uid);
    broadcastToUid(uid, {
      type: 'user:status',
      approved: updated.approved,
      isAdmin: updated.isAdmin,
    });
    broadcastToApproved({ type: 'directory:updated' });
    broadcastToAdmins({ type: 'admin:users_updated' });
    res.json({ user: updated });
  } catch (err) {
    handleError(res, err);
  }
});

app.post(
  '/api/admin/users/:uid/reset-code',
  requireAuth,
  requireAdmin,
  (req: AuthedRequest, res) => {
    const uid = validateSafeId(req.params.uid);
    if (!uid) {
      res.status(400).json({ error: 'Invalid user identifier.' });
      return;
    }
    try {
      const target = findUserRowByUid(uid);
      if (!target || target.is_bot === 1) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      const code = generateResetCode();
      const codeHash = hashToken(normalizeSecretCode(code));
      const { expiresAt } = issuePasswordResetTokenTransaction(
        uid,
        codeHash,
        req.user!.uid,
        RESET_CODE_TTL_MS,
      );
      broadcastToAdmins({ type: 'admin:users_updated' });
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        code,
        expiresAt,
        userId: target.user_id,
        email: target.email,
      });
    } catch (err) {
      handleError(res, err);
    }
  },
);

app.delete(
  '/api/admin/users/:uid/reset-request',
  requireAuth,
  requireAdmin,
  (req: AuthedRequest, res) => {
    const uid = validateSafeId(req.params.uid);
    if (!uid) {
      res.status(400).json({ error: 'Invalid user identifier.' });
      return;
    }
    try {
      const target = findUserRowByUid(uid);
      if (!target || target.is_bot === 1) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      clearPendingPasswordReset(uid);
      broadcastToAdmins({ type: 'admin:users_updated' });
      res.json({ ok: true });
    } catch (err) {
      handleError(res, err);
    }
  },
);

app.delete('/api/admin/users/:uid', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const uid = validateSafeId(req.params.uid);
  if (!uid) {
    res.status(400).json({ error: 'Invalid user identifier.' });
    return;
  }
  try {
    deleteUserTransaction(uid, req.user!.uid);
    broadcastToUid(uid, { type: 'user:deleted' });
    closeSocketsForUid(uid);
    broadcastToApproved({ type: 'directory:updated' });
    broadcastToAdmins({ type: 'admin:users_updated' });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

// Admin-only custom profile picture management for Mia (AI bot)
app.post(
  '/api/admin/bot/avatar',
  requireAuth,
  requireApproved,
  requireAdmin,
  express.raw({ type: () => true, limit: MAX_AVATAR_BYTES }),
  (req: AuthedRequest, res) => {
    if (!mediaLimiter.check(`bav:${req.user!.uid}`)) {
      res.status(429).json({ error: 'Too many photo uploads. Please wait a moment.' });
      return;
    }
    const rawContentType =
      typeof req.headers['content-type'] === 'string'
        ? req.headers['content-type'].split(';')[0].trim().toLowerCase()
        : '';
    const mimeEntry = ALLOWED_WALLPAPER_MIME[rawContentType];
    if (!mimeEntry) {
      res.status(415).json({ error: 'Unsupported profile picture format. Use JPEG, PNG, or WebP.' });
      return;
    }
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (buf.length < 32 || buf.length > MAX_AVATAR_BYTES) {
      res.status(400).json({ error: 'Profile picture must be under 4 MB.' });
      return;
    }
    if (!hasValidImageSignature(buf, rawContentType)) {
      res.status(400).json({ error: 'Uploaded file is not a valid JPEG, PNG, or WebP image.' });
      return;
    }

    const fileName = `bot_av_${crypto.randomBytes(16).toString('hex')}.${mimeEntry.ext}`;
    const filePath = resolveSafeMediaPath(fileName);
    if (!filePath) {
      res.status(500).json({ error: 'Unable to store profile picture.' });
      return;
    }

    try {
      fs.writeFileSync(filePath, buf);
      const { user, previousAvatar } = setBotAvatar(fileName);
      if (previousAvatar && previousAvatar !== fileName) {
        unlinkSafeFile('media', previousAvatar);
      }
      broadcastToApproved({ type: 'directory:updated' });
      broadcastToAdmins({ type: 'admin:users_updated' });
      res.status(201).json({ avatarFile: fileName, user });
    } catch (err) {
      unlinkSafeFile('media', fileName);
      handleError(res, err);
    }
  },
);

app.delete(
  '/api/admin/bot/avatar',
  requireAuth,
  requireApproved,
  requireAdmin,
  (_req: AuthedRequest, res) => {
    try {
      const { user, previousAvatar } = setBotAvatar(null);
      if (previousAvatar) {
        unlinkSafeFile('media', previousAvatar);
      }
      broadcastToApproved({ type: 'directory:updated' });
      broadcastToAdmins({ type: 'admin:users_updated' });
      res.json({ avatarFile: null, user });
    } catch (err) {
      handleError(res, err);
    }
  },
);

// ---------- Conversation routes ----------

app.get('/api/conversations', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  res.json({ conversations: listUserConversations(req.user!.uid, getOnlineUids()) });
});

app.post('/api/conversations/dm', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const rawHandle =
    typeof req.body?.targetUserId === 'string'
      ? req.body.targetUserId.replace(/^@+/, '')
      : req.body?.targetUserId;
  const targetUserId = normalizeUserId(rawHandle);
  if (!targetUserId) {
    res.status(400).json({ error: 'Enter a valid @user_id (3–20 letters, numbers, or _).' });
    return;
  }
  try {
    const result = getOrCreateDmTransaction(req.user!.uid, targetUserId);
    if (result.created) {
      broadcastToUids([req.user!.uid, result.peerUid], {
        type: 'conversation:created',
        conversationId: result.conversationId,
      });
    }
    res.status(result.created ? 201 : 200).json({ conversationId: result.conversationId });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/conversations/group', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const rawName = typeof req.body?.name === 'string' ? req.body.name.trim().replace(/\s+/g, ' ') : '';
  if (rawName.length < 2 || rawName.length > 48) {
    res.status(400).json({ error: 'Group name must be between 2 and 48 characters.' });
    return;
  }
  const rawTopic =
    typeof req.body?.topic === 'string' ? req.body.topic.trim().replace(/\s+/g, ' ').slice(0, 140) : '';
  const rawMembers: unknown[] = Array.isArray(req.body?.memberUserIds) ? req.body.memberUserIds : [];
  if (rawMembers.length > MAX_INITIAL_GROUP_MEMBERS_BATCH) {
    res.status(400).json({
      error: `Select up to ${MAX_INITIAL_GROUP_MEMBERS_BATCH} initial members; share the invite link to grow up to 20,000 members.`,
    });
    return;
  }
  const cleanHandles: string[] = [];
  for (const item of rawMembers) {
    const normalized = normalizeUserId(typeof item === 'string' ? item.replace(/^@+/, '') : item);
    if (normalized) cleanHandles.push(normalized);
  }

  let wallpaper = 'default';
  if (typeof req.body?.wallpaper === 'string' && req.body.wallpaper.trim()) {
    if (!isValidWallpaperValue(req.body.wallpaper.trim())) {
      res.status(400).json({ error: 'Invalid wallpaper selection.' });
      return;
    }
    wallpaper = req.body.wallpaper.trim();
  }
  const includeBot = req.body?.includeBot !== false;
  const botModerationEnabled =
    typeof req.body?.botModerationEnabled === 'boolean' ? req.body.botModerationEnabled : true;
  const botChatEnabled =
    typeof req.body?.botChatEnabled === 'boolean' ? req.body.botChatEnabled : true;
  let botPrompt = '';
  if (req.body?.botPrompt !== undefined) {
    if (typeof req.body.botPrompt !== 'string') {
      res.status(400).json({ error: 'Bot management prompt must be text.' });
      return;
    }
    const trimmedPrompt = req.body.botPrompt.trim();
    if (trimmedPrompt.length > MAX_BOT_PROMPT_CHARS) {
      res
        .status(400)
        .json({ error: `Bot management prompt must be ${MAX_BOT_PROMPT_CHARS} characters or fewer.` });
      return;
    }
    botPrompt = trimmedPrompt;
  }
  const botVoiceEnabled =
    typeof req.body?.botVoiceEnabled === 'boolean' ? req.body.botVoiceEnabled : true;
  let botVoiceName: BotVoiceName = 'Kore';
  if (req.body?.botVoiceName !== undefined) {
    if (
      typeof req.body.botVoiceName !== 'string' ||
      !VALID_BOT_VOICES.has(req.body.botVoiceName as BotVoiceName)
    ) {
      res
        .status(400)
        .json({ error: 'Invalid voice persona. Choose Kore, Puck, Zephyr, Charon, or Fenrir.' });
      return;
    }
    botVoiceName = req.body.botVoiceName as BotVoiceName;
  }
  const restrictedKeywords =
    typeof req.body?.restrictedKeywords === 'string'
      ? req.body.restrictedKeywords.trim().slice(0, 300)
      : '';

  try {
    const result = createGroupTransaction(req.user!.uid, rawName, rawTopic, cleanHandles, {
      wallpaper,
      includeBot,
      botModerationEnabled,
      botChatEnabled,
      botPrompt,
      botVoiceEnabled,
      botVoiceName,
      restrictedKeywords,
    });
    broadcastToUids(result.memberUids, {
      type: 'conversation:created',
      conversationId: result.conversationId,
    });
    res.status(201).json({ conversationId: result.conversationId });
  } catch (err) {
    handleError(res, err);
  }
});

app.patch('/api/conversations/:id', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const conversationId = validateSafeId(req.params.id);
  if (!conversationId) {
    res.status(400).json({ error: 'Invalid conversation ID.' });
    return;
  }
  const conv = getConversationMeta(conversationId);
  if (!conv) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  if (!isConversationMember(conversationId, req.user!.uid)) {
    res.status(403).json({ error: 'You do not have access to this conversation.' });
    return;
  }

  const updates: {
    name?: string;
    topic?: string;
    wallpaper?: string;
    botModerationEnabled?: boolean;
    botChatEnabled?: boolean;
    botPrompt?: string;
    botVoiceEnabled?: boolean;
    botVoiceName?: BotVoiceName;
    restrictedKeywords?: string;
  } = {};

  if (req.body?.wallpaper !== undefined) {
    if (typeof req.body.wallpaper !== 'string' || !isValidWallpaperValue(req.body.wallpaper)) {
      res.status(400).json({ error: 'Invalid wallpaper selection.' });
      return;
    }
    const customFile = extractCustomWallpaperFilename(req.body.wallpaper);
    if (customFile) {
      const fullPath = resolveSafeMediaPath(customFile);
      if (!fullPath || !fs.existsSync(fullPath)) {
        res.status(400).json({ error: 'Selected custom wallpaper was not found.' });
        return;
      }
    }
    updates.wallpaper = req.body.wallpaper;
  }

  const wantsGroupField =
    req.body?.name !== undefined ||
    req.body?.topic !== undefined ||
    req.body?.botModerationEnabled !== undefined ||
    req.body?.botChatEnabled !== undefined ||
    req.body?.botPrompt !== undefined ||
    req.body?.botVoiceEnabled !== undefined ||
    req.body?.botVoiceName !== undefined ||
    req.body?.restrictedKeywords !== undefined;

  if (wantsGroupField) {
    if (conv.type === 'dm') {
      const hasGroupOnlyField =
        req.body?.name !== undefined ||
        req.body?.topic !== undefined ||
        req.body?.botModerationEnabled !== undefined ||
        req.body?.restrictedKeywords !== undefined;
      if (hasGroupOnlyField) {
        res.status(400).json({
          error: 'Group name, description, and moderation rules can only be changed in groups.',
        });
        return;
      }
      if (req.body?.botChatEnabled !== undefined) {
        if (typeof req.body.botChatEnabled !== 'boolean') {
          res.status(400).json({ error: 'Bot chat toggle must be a boolean.' });
          return;
        }
        updates.botChatEnabled = req.body.botChatEnabled;
      }
      if (req.body?.botPrompt !== undefined) {
        if (typeof req.body.botPrompt !== 'string') {
          res.status(400).json({ error: 'Bot instructions prompt must be text.' });
          return;
        }
        const trimmedPrompt = req.body.botPrompt.trim();
        if (trimmedPrompt.length > MAX_BOT_PROMPT_CHARS) {
          res.status(400).json({
            error: `Bot instructions prompt must be ${MAX_BOT_PROMPT_CHARS} characters or fewer.`,
          });
          return;
        }
        updates.botPrompt = trimmedPrompt;
      }
      if (req.body?.botVoiceEnabled !== undefined) {
        if (typeof req.body.botVoiceEnabled !== 'boolean') {
          res.status(400).json({ error: 'Bot voice toggle must be a boolean.' });
          return;
        }
        updates.botVoiceEnabled = req.body.botVoiceEnabled;
      }
      if (req.body?.botVoiceName !== undefined) {
        if (
          typeof req.body.botVoiceName !== 'string' ||
          !VALID_BOT_VOICES.has(req.body.botVoiceName as BotVoiceName)
        ) {
          res
            .status(400)
            .json({ error: 'Invalid voice persona. Choose Kore, Puck, Zephyr, Charon, or Fenrir.' });
          return;
        }
        updates.botVoiceName = req.body.botVoiceName as BotVoiceName;
      }
    } else {
      if (!canManageConversation(conv, req.user!.uid, req.user!.isAdmin)) {
        res
          .status(403)
          .json({ error: 'Only the group creator or an admin can edit group settings.' });
        return;
      }
      if (req.body?.name !== undefined) {
        const rawName =
          typeof req.body.name === 'string' ? req.body.name.trim().replace(/\s+/g, ' ') : '';
        if (rawName.length < 2 || rawName.length > 48) {
          res.status(400).json({ error: 'Group name must be between 2 and 48 characters.' });
          return;
        }
        updates.name = rawName;
      }
      if (req.body?.topic !== undefined) {
        if (typeof req.body.topic !== 'string') {
          res.status(400).json({ error: 'Group description must be text.' });
          return;
        }
        updates.topic = req.body.topic.trim().replace(/\s+/g, ' ').slice(0, 140);
      }
      if (req.body?.botModerationEnabled !== undefined) {
        if (typeof req.body.botModerationEnabled !== 'boolean') {
          res.status(400).json({ error: 'Moderation toggle must be a boolean.' });
          return;
        }
        updates.botModerationEnabled = req.body.botModerationEnabled;
        if (req.body.botModerationEnabled) {
          setConversationBotMembership(conversationId, true);
        }
      }
      if (req.body?.botChatEnabled !== undefined) {
        if (typeof req.body.botChatEnabled !== 'boolean') {
          res.status(400).json({ error: 'Bot chat toggle must be a boolean.' });
          return;
        }
        updates.botChatEnabled = req.body.botChatEnabled;
      }
      if (req.body?.botPrompt !== undefined) {
        if (typeof req.body.botPrompt !== 'string') {
          res.status(400).json({ error: 'Bot management prompt must be text.' });
          return;
        }
        const trimmedPrompt = req.body.botPrompt.trim();
        if (trimmedPrompt.length > MAX_BOT_PROMPT_CHARS) {
          res.status(400).json({
            error: `Bot management prompt must be ${MAX_BOT_PROMPT_CHARS} characters or fewer.`,
          });
          return;
        }
        updates.botPrompt = trimmedPrompt;
      }
      if (req.body?.botVoiceEnabled !== undefined) {
        if (typeof req.body.botVoiceEnabled !== 'boolean') {
          res.status(400).json({ error: 'Bot voice toggle must be a boolean.' });
          return;
        }
        updates.botVoiceEnabled = req.body.botVoiceEnabled;
      }
      if (req.body?.botVoiceName !== undefined) {
        if (
          typeof req.body.botVoiceName !== 'string' ||
          !VALID_BOT_VOICES.has(req.body.botVoiceName as BotVoiceName)
        ) {
          res
            .status(400)
            .json({ error: 'Invalid voice persona. Choose Kore, Puck, Zephyr, Charon, or Fenrir.' });
          return;
        }
        updates.botVoiceName = req.body.botVoiceName as BotVoiceName;
      }
      if (req.body?.restrictedKeywords !== undefined) {
        if (typeof req.body.restrictedKeywords !== 'string') {
          res.status(400).json({ error: 'Restricted keywords must be text.' });
          return;
        }
        updates.restrictedKeywords = req.body.restrictedKeywords.trim().slice(0, 300);
      }
    }
  }

  try {
    const { previousWallpaper } = updateConversationSettings(conversationId, updates);
    if (updates.wallpaper !== undefined && previousWallpaper !== updates.wallpaper) {
      cleanupUnusedWallpaper(previousWallpaper);
    }
    broadcastToConversation(conversationId, {
      type: 'conversation:updated',
      conversationId,
    });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

app.post(
  '/api/conversations/:id/wallpaper',
  requireAuth,
  requireApproved,
  express.raw({ type: () => true, limit: MAX_WALLPAPER_BYTES }),
  (req: AuthedRequest, res) => {
    const conversationId = validateSafeId(req.params.id);
    if (!conversationId) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }
    if (!mediaLimiter.check(`wp:${req.user!.uid}`)) {
      res.status(429).json({ error: 'Too many wallpaper uploads. Please wait a moment.' });
      return;
    }
    const conv = getConversationMeta(conversationId);
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    if (!isConversationMember(conversationId, req.user!.uid)) {
      res.status(403).json({ error: 'You do not have access to this conversation.' });
      return;
    }
    if (conv.type !== 'dm' && !canManageConversation(conv, req.user!.uid, req.user!.isAdmin)) {
      res
        .status(403)
        .json({ error: 'Only the group creator or an admin can change this wallpaper.' });
      return;
    }

    const rawContentType =
      typeof req.headers['content-type'] === 'string'
        ? req.headers['content-type'].split(';')[0].trim().toLowerCase()
        : '';
    const mimeEntry = ALLOWED_WALLPAPER_MIME[rawContentType];
    if (!mimeEntry) {
      res.status(415).json({ error: 'Unsupported wallpaper image. Use JPEG, PNG, or WebP.' });
      return;
    }
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (buf.length < 32 || buf.length > MAX_WALLPAPER_BYTES) {
      res.status(400).json({ error: 'Wallpaper image must be under 6 MB.' });
      return;
    }
    if (!hasValidImageSignature(buf, rawContentType)) {
      res.status(400).json({ error: 'Uploaded file is not a valid JPEG, PNG, or WebP image.' });
      return;
    }

    const fileName = `wp_${crypto.randomBytes(16).toString('hex')}.${mimeEntry.ext}`;
    const filePath = resolveSafeMediaPath(fileName);
    if (!filePath) {
      res.status(500).json({ error: 'Unable to store wallpaper.' });
      return;
    }

    try {
      fs.writeFileSync(filePath, buf);
      const nextKey = `custom:${fileName}`;
      const { previousWallpaper } = setConversationWallpaper(conversationId, nextKey);
      if (previousWallpaper !== nextKey) {
        cleanupUnusedWallpaper(previousWallpaper);
      }
      broadcastToConversation(conversationId, {
        type: 'conversation:updated',
        conversationId,
      });
      res.status(201).json({ wallpaper: nextKey });
    } catch (err) {
      unlinkSafeFile('media', fileName);
      handleError(res, err);
    }
  },
);

// ---------- Group profile picture (avatar) & invite link routes ----------

app.post(
  '/api/conversations/:id/avatar',
  requireAuth,
  requireApproved,
  express.raw({ type: () => true, limit: MAX_AVATAR_BYTES }),
  (req: AuthedRequest, res) => {
    const conversationId = validateSafeId(req.params.id);
    if (!conversationId) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }
    if (!mediaLimiter.check(`av:${req.user!.uid}`)) {
      res.status(429).json({ error: 'Too many photo uploads. Please wait a moment.' });
      return;
    }
    const conv = getConversationMeta(conversationId);
    if (!conv || conv.type === 'dm') {
      res.status(404).json({ error: 'Group not found.' });
      return;
    }
    if (!isConversationMember(conversationId, req.user!.uid)) {
      res.status(403).json({ error: 'You do not have access to this group.' });
      return;
    }
    if (!canManageConversation(conv, req.user!.uid, req.user!.isAdmin)) {
      res
        .status(403)
        .json({ error: 'Only the group creator or an admin can change the group photo.' });
      return;
    }

    const rawContentType =
      typeof req.headers['content-type'] === 'string'
        ? req.headers['content-type'].split(';')[0].trim().toLowerCase()
        : '';
    const mimeEntry = ALLOWED_WALLPAPER_MIME[rawContentType];
    if (!mimeEntry) {
      res.status(415).json({ error: 'Unsupported group photo format. Use JPEG, PNG, or WebP.' });
      return;
    }
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (buf.length < 32 || buf.length > MAX_AVATAR_BYTES) {
      res.status(400).json({ error: 'Group profile picture must be under 4 MB.' });
      return;
    }
    if (!hasValidImageSignature(buf, rawContentType)) {
      res.status(400).json({ error: 'Uploaded file is not a valid JPEG, PNG, or WebP image.' });
      return;
    }

    const fileName = `grp_av_${crypto.randomBytes(16).toString('hex')}.${mimeEntry.ext}`;
    const filePath = resolveSafeMediaPath(fileName);
    if (!filePath) {
      res.status(500).json({ error: 'Unable to store group photo.' });
      return;
    }

    try {
      fs.writeFileSync(filePath, buf);
      const { previousAvatar } = setConversationAvatar(conversationId, fileName);
      if (previousAvatar && previousAvatar !== fileName) {
        unlinkSafeFile('media', previousAvatar);
      }
      broadcastToConversation(conversationId, {
        type: 'conversation:updated',
        conversationId,
      });
      res.status(201).json({ avatarFile: fileName });
    } catch (err) {
      unlinkSafeFile('media', fileName);
      handleError(res, err);
    }
  },
);

app.delete(
  '/api/conversations/:id/avatar',
  requireAuth,
  requireApproved,
  (req: AuthedRequest, res) => {
    const conversationId = validateSafeId(req.params.id);
    if (!conversationId) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }
    const conv = getConversationMeta(conversationId);
    if (!conv || conv.type === 'dm') {
      res.status(404).json({ error: 'Group not found.' });
      return;
    }
    if (!isConversationMember(conversationId, req.user!.uid)) {
      res.status(403).json({ error: 'You do not have access to this group.' });
      return;
    }
    if (!canManageConversation(conv, req.user!.uid, req.user!.isAdmin)) {
      res
        .status(403)
        .json({ error: 'Only the group creator or an admin can remove the group photo.' });
      return;
    }
    try {
      const { previousAvatar } = setConversationAvatar(conversationId, null);
      if (previousAvatar) {
        unlinkSafeFile('media', previousAvatar);
      }
      broadcastToConversation(conversationId, {
        type: 'conversation:updated',
        conversationId,
      });
      res.json({ ok: true });
    } catch (err) {
      handleError(res, err);
    }
  },
);

app.get('/api/avatars/:fileName', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const fileName = typeof req.params.fileName === 'string' ? req.params.fileName : '';
  const match = /^(?:grp|usr|bot)_av_[a-f0-9]{16,40}\.(jpg|png|webp)$/i.exec(fileName);
  if (!match) {
    res.status(400).json({ error: 'Invalid avatar file.' });
    return;
  }
  const filePath = resolveSafeMediaPath(fileName);
  if (!filePath || !fs.existsSync(filePath)) {
    res.status(404).json({ error: 'Profile photo not found.' });
    return;
  }
  const ext = match[1].toLowerCase();
  const stat = fs.statSync(filePath);
  res.setHeader('Content-Type', WALLPAPER_EXT_TO_MIME[ext] || 'image/jpeg');
  res.setHeader('Content-Length', String(stat.size));
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  fs.createReadStream(filePath).pipe(res);
});

app.get(
  '/api/conversations/:id/invite',
  requireAuth,
  requireApproved,
  (req: AuthedRequest, res) => {
    const conversationId = validateSafeId(req.params.id);
    if (!conversationId) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }
    const conv = getConversationMeta(conversationId);
    if (!conv || conv.type === 'dm') {
      res.status(404).json({ error: 'Group not found.' });
      return;
    }
    if (!isConversationMember(conversationId, req.user!.uid)) {
      res.status(403).json({ error: 'You do not have access to this group.' });
      return;
    }
    try {
      const canManage = canManageConversation(conv, req.user!.uid, req.user!.isAdmin);
      const invite = getOrCreateConversationInvite(conversationId, canManage);
      res.json({ invite });
    } catch (err) {
      handleError(res, err);
    }
  },
);

app.post(
  '/api/conversations/:id/invite/reset',
  requireAuth,
  requireApproved,
  (req: AuthedRequest, res) => {
    const conversationId = validateSafeId(req.params.id);
    if (!conversationId) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }
    if (!inviteLimiter.check(`inv_rst:${req.user!.uid}`)) {
      res.status(429).json({ error: 'Too many invite link resets. Please wait a moment.' });
      return;
    }
    const conv = getConversationMeta(conversationId);
    if (!conv || conv.type === 'dm') {
      res.status(404).json({ error: 'Group not found.' });
      return;
    }
    if (!isConversationMember(conversationId, req.user!.uid)) {
      res.status(403).json({ error: 'You do not have access to this group.' });
      return;
    }
    if (!canManageConversation(conv, req.user!.uid, req.user!.isAdmin)) {
      res
        .status(403)
        .json({ error: 'Only the group creator or an admin can reset the invite link.' });
      return;
    }
    try {
      const invite = resetConversationInvite(conversationId);
      broadcastToConversation(conversationId, {
        type: 'conversation:updated',
        conversationId,
      });
      res.json({ invite });
    } catch (err) {
      handleError(res, err);
    }
  },
);

app.get('/api/invites/:code', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  if (!inviteLimiter.check(`inv_get:${req.user!.uid}`)) {
    res.status(429).json({ error: 'Too many invite lookups. Please wait a moment.' });
    return;
  }
  const code = typeof req.params.code === 'string' ? req.params.code.trim() : '';
  if (!INVITE_CODE_REGEX.test(code)) {
    res.status(404).json({ error: 'This invite link is invalid or has been reset.' });
    return;
  }
  const preview = getGroupInvitePreview(code, req.user!.uid);
  if (!preview) {
    res.status(404).json({ error: 'This invite link is invalid or has been reset.' });
    return;
  }
  res.json({ preview });
});

app.post('/api/invites/:code/join', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  if (!inviteLimiter.check(`inv_join:${req.user!.uid}`)) {
    res.status(429).json({ error: 'Too many join attempts. Please wait a moment.' });
    return;
  }
  const code = typeof req.params.code === 'string' ? req.params.code.trim() : '';
  if (!INVITE_CODE_REGEX.test(code)) {
    res.status(404).json({ error: 'This invite link is invalid or has been reset.' });
    return;
  }
  try {
    const result = joinGroupByInviteTransaction(code, req.user!.uid);
    if (!result.alreadyMember) {
      broadcastToUid(req.user!.uid, {
        type: 'conversation:created',
        conversationId: result.conversationId,
      });
      broadcastToConversation(
        result.conversationId,
        {
          type: 'conversation:updated',
          conversationId: result.conversationId,
        },
        req.user!.uid,
      );
    }
    res.json(result);
  } catch (err) {
    handleError(res, err);
  }
});

// ---------- Call history route ----------

app.get('/api/calls', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const filter = req.query.filter === 'missed' ? 'missed' : 'all';
  const rawLimit = Number(req.query.limit ?? 500);
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(1, Math.floor(rawLimit)), 1000) : 500;
  res.json({ calls: listUserCallLogs(req.user!.uid, getOnlineUids(), { filter, limit }) });
});

app.get('/api/calls/active', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const uid = req.user!.uid;
  const groupCalls: ActiveGroupCallSummary[] = [];
  for (const call of activeGroupCalls.values()) {
    if (isConversationMember(call.conversationId, uid)) {
      groupCalls.push(serializeGroupCall(call));
    }
  }
  res.json({ groupCalls });
});

// ---------- Bot Voice Chat & Message Text-to-Speech ----------

app.post(
  '/api/conversations/:id/bot/voice',
  requireAuth,
  requireApproved,
  express.raw({
    type: (req) => !(req.headers['content-type'] ?? '').toLowerCase().includes('application/json'),
    limit: MAX_VOICEMAIL_BYTES,
  }),
  async (req: AuthedRequest, res) => {
    const conversationId = validateSafeId(req.params.id);
    if (!conversationId) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }
    const uid = req.user!.uid;
    if (!botVoiceLimiter.check(`botv:${uid}:${req.ip ?? 'local'}`)) {
      res.status(429).json({ error: 'Too many bot voice requests. Please wait a moment.' });
      return;
    }
    const conv = getConversationMeta(conversationId);
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    if (!isConversationMember(conversationId, uid)) {
      res.status(403).json({ error: 'You do not have access to this conversation.' });
      return;
    }
    const blockError = checkDmBlockedError(conversationId, uid);
    if (blockError) {
      res.status(403).json({ error: blockError });
      return;
    }

    if (conv.type === 'dm') {
      const peer = getDmPeerRow(conversationId, uid);
      if (!peer || (peer.uid !== ECHO_BOT_UID && peer.is_bot !== 1)) {
        res.status(403).json({ error: 'Bot voice chat is only available with Mia.' });
        return;
      }
    } else {
      if (!isConversationMember(conversationId, ECHO_BOT_UID)) {
        res.status(403).json({ error: 'Mia is not a member of this group.' });
        return;
      }
      if ((conv.bot_chat_enabled ?? 1) !== 1) {
        res.status(403).json({ error: 'Bot chat replies are turned off in this group.' });
        return;
      }
      if ((conv.bot_voice_enabled ?? 1) !== 1) {
        res.status(403).json({ error: 'Bot voice chat is turned off in this group.' });
        return;
      }
    }

    const rawContentType =
      typeof req.headers['content-type'] === 'string'
        ? req.headers['content-type'].split(';')[0].trim().toLowerCase()
        : '';

    const isJson = rawContentType === 'application/json';
    let userTranscript = '';
    let postToChat = false;
    let speakReply = true;
    let requestedVoice: unknown = undefined;
    let audioBuf: Buffer | null = null;
    let audioMimeEntry: { ext: string; normalized: string } | null = null;
    let userDurationMs = 1000;

    if (isJson) {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const rawText = typeof body.text === 'string' ? body.text.trim() : '';
      if (!rawText || rawText.length > 1500) {
        res.status(400).json({ error: 'Enter a message between 1 and 1,500 characters.' });
        return;
      }
      userTranscript = rawText;
      postToChat = body.postToChat === true;
      speakReply = body.speakReply !== false;
      requestedVoice = body.voiceName;
    } else {
      const mimeEntry = ALLOWED_AUDIO_MIME[rawContentType];
      if (!mimeEntry) {
        res
          .status(415)
          .json({ error: 'Unsupported audio format. Use WebM, Ogg, MP4/M4A, MP3, or WAV.' });
        return;
      }
      const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (buf.length < 64 || buf.length > MAX_VOICEMAIL_BYTES) {
        res.status(400).json({ error: 'Audio clip must be between 64 bytes and 5 MB.' });
        return;
      }
      if (!hasValidAudioSignature(buf, rawContentType)) {
        res.status(400).json({ error: 'Uploaded file does not match a valid audio container.' });
        return;
      }
      audioBuf = buf;
      audioMimeEntry = mimeEntry;
      postToChat = req.headers['x-post-to-chat'] === '1';
      speakReply = req.headers['x-speak-reply'] !== '0';
      requestedVoice = req.headers['x-voice-name'];
      const rawDur = Number(req.headers['x-audio-duration-ms'] ?? 0);
      if (Number.isFinite(rawDur) && rawDur > 0) {
        userDurationMs = Math.min(Math.trunc(rawDur), 10 * 60 * 1000);
      }
    }

    if (
      requestedVoice !== undefined &&
      requestedVoice !== '' &&
      (typeof requestedVoice !== 'string' || !VALID_BOT_VOICES.has(requestedVoice as BotVoiceName))
    ) {
      res
        .status(400)
        .json({ error: 'Invalid voice persona. Choose Kore, Puck, Zephyr, Charon, or Fenrir.' });
      return;
    }
    const voiceName: BotVoiceName =
      typeof requestedVoice === 'string' && VALID_BOT_VOICES.has(requestedVoice as BotVoiceName)
        ? (requestedVoice as BotVoiceName)
        : normalizeBotVoice(conv.bot_voice_name);

    if (!isGeminiConfigured()) {
      res.status(503).json({
        error: 'Voice chat requires the Gemini API key to be configured on the server.',
      });
      return;
    }

    let storedUserAudioFile: string | null = null;
    let storedBotAudioFile: string | null = null;

    try {
      if (audioBuf && audioMimeEntry) {
        userTranscript = await transcribeAudioBuffer(audioBuf, audioMimeEntry.normalized);
        if (!userTranscript) {
          res.status(400).json({
            error: 'No clear speech was detected in that recording. Try speaking closer to the mic.',
          });
          return;
        }
      }

      const recentMessages = listConversationMessages(conversationId, 16, undefined, ECHO_BOT_UID);
      const shouldSpeak = speakReply && !isTtsQuotaCoolingDown();
      const replyText = await generateContextualBotReply({
        conversationType: conv.type,
        conversationName: conv.name,
        conversationTopic: conv.topic,
        customPrompt: conv.bot_prompt ?? '',
        recentMessages,
        voiceTranscript: userTranscript,
        forVoicePlayback: shouldSpeak,
        senderDisplayName: req.user!.displayName,
        senderUserId: req.user!.userId,
      });

      let audioBase64: string | null = null;
      let durationMs = 0;
      let botWavBuf: Buffer | null = null;
      if (shouldSpeak) {
        try {
          botWavBuf = await synthesizeBotSpeech({
            text: replyText,
            voiceName,
          });
          durationMs = estimateWavDurationMs(botWavBuf);
          audioBase64 = botWavBuf.toString('base64');
        } catch (ttsErr) {
          if (isQuotaOrRateLimitError(ttsErr)) {
            logQuotaNoticeOnce(
              'tts:voice-endpoint-fallback',
              'All TTS models hit free-tier quota; returning text reply without audio while TTS cools down.',
            );
          } else {
            console.warn('[CyberKing Bot Voice TTS Fallback]', summarizeGeminiError(ttsErr));
          }
        }
      }

      let userMessage: ChatMessage | undefined;
      let botMessage: ChatMessage | undefined;

      if (postToChat) {
        if (audioBuf && audioMimeEntry) {
          const uFile = `vm_${crypto.randomBytes(16).toString('hex')}.${audioMimeEntry.ext}`;
          const uPath = resolveSafeVoicemailPath(uFile);
          if (uPath) {
            fs.writeFileSync(uPath, audioBuf);
            storedUserAudioFile = uFile;
            userMessage = createMessageTransaction(
              conversationId,
              uid,
              userTranscript || `Voice note (${formatDurationLabel(userDurationMs)})`,
              null,
              {
                messageType: 'voicemail',
                audioFile: uFile,
                audioMime: audioMimeEntry.normalized,
                audioDurationMs: userDurationMs,
                audioSizeBytes: audioBuf.length,
              },
            );
          }
        } else {
          userMessage = createMessageTransaction(conversationId, uid, userTranscript, null);
        }

        if (userMessage) {
          broadcastToConversation(conversationId, {
            type: 'message:created',
            message: userMessage,
          });
        }

        const botCreatedAt = Math.max(Date.now(), (userMessage?.createdAt ?? Date.now()) + 1);
        if (botWavBuf) {
          const bFile = `vm_${crypto.randomBytes(16).toString('hex')}.wav`;
          const bPath = resolveSafeVoicemailPath(bFile);
          if (bPath) {
            fs.writeFileSync(bPath, botWavBuf);
            storedBotAudioFile = bFile;
            botMessage = createMessageTransaction(
              conversationId,
              ECHO_BOT_UID,
              replyText,
              userMessage?.id ?? null,
              {
                messageType: 'voicemail',
                audioFile: bFile,
                audioMime: 'audio/wav',
                audioDurationMs: durationMs,
                audioSizeBytes: botWavBuf.length,
                createdAt: botCreatedAt,
              },
            );
          }
        }
        if (!botMessage) {
          botMessage = createMessageTransaction(
            conversationId,
            ECHO_BOT_UID,
            replyText,
            userMessage?.id ?? null,
            { createdAt: botCreatedAt },
          );
        }
        broadcastToConversation(conversationId, {
          type: 'message:created',
          message: botMessage,
        });
      }

      res.json({
        userTranscript,
        replyText,
        audioBase64,
        audioMime: audioBase64 ? 'audio/wav' : null,
        durationMs,
        voiceName,
        ...(userMessage ? { userMessage } : {}),
        ...(botMessage ? { botMessage } : {}),
      });
    } catch (err) {
      if (storedUserAudioFile) unlinkSafeFile('voicemail', storedUserAudioFile);
      if (storedBotAudioFile) unlinkSafeFile('voicemail', storedBotAudioFile);
      const isQuota = isQuotaOrRateLimitError(err);
      if (isQuota) {
        logQuotaNoticeOnce('bot:voice-quota', summarizeGeminiError(err));
      } else {
        console.warn('[CyberKing Bot Voice Error]', summarizeGeminiError(err));
      }
      const status = !isGeminiConfigured() ? 503 : isQuota ? 429 : 502;
      res.status(status).json({ error: formatGeminiErrorMessage(err) });
    }
  },
);

app.post('/api/bot/tts', requireAuth, requireApproved, async (req: AuthedRequest, res) => {
  const uid = req.user!.uid;
  if (!botVoiceLimiter.check(`tts:${uid}:${req.ip ?? 'local'}`)) {
    res.status(429).json({ error: 'Too many voice playback requests. Please wait a moment.' });
    return;
  }
  const messageId = validateSafeId(req.body?.messageId);
  if (!messageId) {
    res.status(400).json({ error: 'Invalid message ID.' });
    return;
  }
  const msg = getMessageForViewer(messageId, uid);
  if (!msg) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }
  if (!isConversationMember(msg.conversationId, uid)) {
    res.status(403).json({ error: 'You do not have access to this message.' });
    return;
  }
  if (msg.senderUid !== ECHO_BOT_UID && msg.messageType !== 'text') {
    res.status(403).json({ error: 'Only text or Mia messages can be played aloud.' });
    return;
  }
  if (!msg.body.trim()) {
    res.status(400).json({ error: 'Message has no text to speak.' });
    return;
  }

  const conv = getConversationMeta(msg.conversationId);
  const rawVoice = req.body?.voiceName;
  if (
    rawVoice !== undefined &&
    (typeof rawVoice !== 'string' || !VALID_BOT_VOICES.has(rawVoice as BotVoiceName))
  ) {
    res
      .status(400)
      .json({ error: 'Invalid voice persona. Choose Kore, Puck, Zephyr, Charon, or Fenrir.' });
    return;
  }
  const voiceName: BotVoiceName =
    typeof rawVoice === 'string' && VALID_BOT_VOICES.has(rawVoice as BotVoiceName)
      ? (rawVoice as BotVoiceName)
      : normalizeBotVoice(conv?.bot_voice_name);

  if (!isGeminiConfigured()) {
    res.status(503).json({
      error: 'Voice playback requires the Gemini API key to be configured on the server.',
    });
    return;
  }

  try {
    const wavBuf = await synthesizeBotSpeech({ text: msg.body, voiceName });
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Content-Length', String(wavBuf.length));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(wavBuf);
  } catch (err) {
    const isQuota = isQuotaOrRateLimitError(err);
    if (isQuota) {
      logQuotaNoticeOnce('bot:tts-quota', summarizeGeminiError(err));
    } else {
      console.warn('[CyberKing Bot TTS Error]', summarizeGeminiError(err));
    }
    res.status(isQuota ? 429 : 502).json({ error: formatGeminiErrorMessage(err) });
  }
});

// ---------- Status Updates (24-hour Photo & Video Stories) ----------

app.get('/api/statuses', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const rawScope = req.query.scope;
  const scope =
    rawScope === 'profile' || rawScope === 'group' || rawScope === 'all' ? rawScope : 'all';
  const rawConv = typeof req.query.conversationId === 'string' ? req.query.conversationId : '';
  let conversationId: string | null = null;
  if (rawConv) {
    const safeId = validateSafeId(rawConv);
    if (!safeId) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }
    if (!isConversationMember(safeId, req.user!.uid)) {
      res.status(403).json({ error: 'You do not have access to this group.' });
      return;
    }
    conversationId = safeId;
  }
  const feed = listVisibleStatusFeed(req.user!.uid, req.user!.isAdmin, { scope, conversationId });
  res.json(feed);
});

app.post(
  '/api/statuses',
  requireAuth,
  requireApproved,
  express.raw({ type: () => true, limit: MAX_VIDEO_BYTES }),
  (req: AuthedRequest, res) => {
    const limitKey = `${req.user!.uid}:${req.ip ?? 'unknown'}`;
    if (!statusLimiter.check(limitKey)) {
      res.status(429).json({ error: 'Too many status uploads. Please wait a few minutes.' });
      return;
    }

    const rawConvHeader = req.headers['x-conversation-id'];
    let conversationId: string | null = null;
    if (typeof rawConvHeader === 'string' && rawConvHeader.trim()) {
      const safeId = validateSafeId(rawConvHeader.trim());
      if (!safeId) {
        res.status(400).json({ error: 'Invalid group ID.' });
        return;
      }
      const conv = getConversationMeta(safeId);
      if (!conv || conv.type === 'dm') {
        res.status(404).json({ error: 'Group not found.' });
        return;
      }
      if (!isConversationMember(safeId, req.user!.uid)) {
        res.status(403).json({ error: 'You must be a member of this group to post a status.' });
        return;
      }
      conversationId = safeId;
    }

    const rawContentType =
      typeof req.headers['content-type'] === 'string'
        ? req.headers['content-type'].split(';')[0].trim().toLowerCase()
        : '';
    const imageEntry = ALLOWED_IMAGE_MIME[rawContentType];
    const videoEntry = ALLOWED_VIDEO_MIME[rawContentType];
    if (!imageEntry && !videoEntry) {
      res.status(415).json({
        error: 'Unsupported format. Upload JPEG, PNG, WebP, GIF, MP4, WebM, MOV, or OGG.',
      });
      return;
    }

    const isImage = Boolean(imageEntry);
    const mimeEntry = (imageEntry ?? videoEntry)!;
    const maxBytes = isImage ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES;
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (buf.length < 12 || buf.length > maxBytes) {
      res.status(400).json({
        error: isImage ? 'Status photos must be under 10 MB.' : 'Status videos must be under 25 MB.',
      });
      return;
    }

    const validSig = isImage
      ? hasValidImageSignature(buf, rawContentType)
      : hasValidVideoSignature(buf, rawContentType);
    if (!validSig) {
      res.status(400).json({
        error: isImage
          ? 'Uploaded file does not match a valid image signature.'
          : 'Uploaded file does not match a valid video signature.',
      });
      return;
    }

    const caption = decodeSafeHeaderText(req.headers['x-caption'], 300);
    const mediaName = sanitizeMediaName(decodeSafeHeaderText(req.headers['x-media-name'], 140));
    const rawDuration =
      typeof req.headers['x-duration-ms'] === 'string'
        ? Number.parseInt(req.headers['x-duration-ms'], 10)
        : isImage
          ? 5000
          : 15000;
    const durationMs = Number.isFinite(rawDuration) ? rawDuration : isImage ? 5000 : 15000;

    const fileName = `sts_${crypto.randomBytes(16).toString('hex')}.${mimeEntry.ext}`;
    const filePath = resolveSafeMediaPath(fileName);
    if (!filePath) {
      res.status(500).json({ error: 'Unable to store status media.' });
      return;
    }

    try {
      fs.writeFileSync(filePath, buf);
      const status = createStatusUpdate({
        authorUid: req.user!.uid,
        authorIsAdmin: req.user!.isAdmin,
        conversationId,
        mediaType: isImage ? 'image' : 'video',
        mediaFile: fileName,
        mediaMime: mimeEntry.normalized,
        mediaSizeBytes: buf.length,
        mediaName,
        caption,
        durationMs,
      });

      if (conversationId) {
        broadcastToConversation(conversationId, {
          type: 'statuses:updated',
          scope: 'group',
          conversationId,
        });
      } else {
        broadcastToApproved({
          type: 'statuses:updated',
          scope: 'profile',
          conversationId: null,
        });
      }

      res.status(201).json({ status });
    } catch (err) {
      unlinkSafeFile('media', fileName);
      handleError(res, err);
    }
  },
);

app.get('/api/statuses/:id/media', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const statusId = validateSafeId(req.params.id);
  if (!statusId) {
    res.status(400).json({ error: 'Invalid status ID.' });
    return;
  }
  const meta = getStatusMediaMeta(statusId);
  if (!meta) {
    res.status(404).json({ error: 'Status update not found.' });
    return;
  }
  const access = canViewerAccessStatus(meta, req.user!.uid);
  if (!access.allowed) {
    res.status(access.statusCode).json({ error: access.error });
    return;
  }
  const filePath = resolveSafeMediaPath(meta.mediaFile);
  if (!filePath || !fs.existsSync(filePath)) {
    res.status(404).json({ error: 'Status media is no longer available.' });
    return;
  }

  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  res.setHeader('Content-Type', meta.mediaMime);
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  const rangeHeader = req.headers.range;
  if (typeof rangeHeader === 'string' && rangeHeader.startsWith('bytes=')) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }
    const start = match[1] ? Number.parseInt(match[1], 10) : 0;
    const end = match[2] ? Math.min(Number.parseInt(match[2], 10), fileSize - 1) : fileSize - 1;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= fileSize) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
    res.setHeader('Content-Length', String(end - start + 1));
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return;
  }

  res.setHeader('Content-Length', String(fileSize));
  fs.createReadStream(filePath).pipe(res);
});

app.post('/api/statuses/:id/view', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const statusId = validateSafeId(req.params.id);
  if (!statusId) {
    res.status(400).json({ error: 'Invalid status ID.' });
    return;
  }
  try {
    const result = recordStatusView(statusId, req.user!.uid);
    if (result.recorded) {
      broadcastToUids([result.authorUid], {
        type: 'statuses:updated',
        scope: result.conversationId ? 'group' : 'profile',
        conversationId: result.conversationId,
      });
    }
    res.json({ ok: true, recorded: result.recorded });
  } catch (err) {
    handleError(res, err);
  }
});

app.get('/api/statuses/:id/viewers', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const statusId = validateSafeId(req.params.id);
  if (!statusId) {
    res.status(400).json({ error: 'Invalid status ID.' });
    return;
  }
  try {
    const rawLimit = Number(req.query.limit ?? 100);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(1, Math.floor(rawLimit)), 200) : 100;
    const viewers = listStatusViewers(statusId, req.user!.uid, req.user!.isAdmin, limit);
    res.json({ viewers });
  } catch (err) {
    handleError(res, err);
  }
});

app.delete('/api/statuses/:id', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const statusId = validateSafeId(req.params.id);
  if (!statusId) {
    res.status(400).json({ error: 'Invalid status ID.' });
    return;
  }
  try {
    const deleted = deleteStatusUpdate(statusId, req.user!.uid, req.user!.isAdmin);
    unlinkSafeFile('media', deleted.mediaFile);
    if (deleted.conversationId) {
      broadcastToConversation(deleted.conversationId, {
        type: 'statuses:updated',
        scope: 'group',
        conversationId: deleted.conversationId,
      });
    } else {
      broadcastToApproved({
        type: 'statuses:updated',
        scope: 'profile',
        conversationId: null,
      });
    }
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/conversations/:id/bot', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const conversationId = validateSafeId(req.params.id);
  if (!conversationId || typeof req.body?.enabled !== 'boolean') {
    res.status(400).json({ error: 'Invalid bot membership request.' });
    return;
  }
  const conv = getConversationMeta(conversationId);
  if (!conv || conv.type === 'dm') {
    res.status(404).json({ error: 'Group not found.' });
    return;
  }
  if (!isConversationMember(conversationId, req.user!.uid)) {
    res.status(403).json({ error: 'You do not have access to this conversation.' });
    return;
  }
  if (!canManageConversation(conv, req.user!.uid, req.user!.isAdmin)) {
    res
      .status(403)
      .json({ error: 'Only the group creator or an admin can manage AI bot membership.' });
    return;
  }
  try {
    setConversationBotMembership(conversationId, req.body.enabled);
    if (!req.body.enabled) {
      updateConversationSettings(conversationId, { botModerationEnabled: false });
    }
    broadcastToConversation(conversationId, {
      type: 'conversation:updated',
      conversationId,
    });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

app.post(
  '/api/conversations/:id/members',
  requireAuth,
  requireApproved,
  (req: AuthedRequest, res) => {
    const conversationId = validateSafeId(req.params.id);
    const rawHandle =
      typeof req.body?.userId === 'string'
        ? req.body.userId.replace(/^@+/, '')
        : req.body?.userId;
    const handle = normalizeUserId(rawHandle);
    if (!conversationId || !handle) {
      res.status(400).json({ error: 'Enter a valid @user_id to add.' });
      return;
    }
    const conv = getConversationMeta(conversationId);
    if (!conv || conv.type === 'dm') {
      res.status(404).json({ error: 'Group not found.' });
      return;
    }
    if (!isConversationMember(conversationId, req.user!.uid)) {
      res.status(403).json({ error: 'You do not have access to this conversation.' });
      return;
    }
    if (!canManageConversation(conv, req.user!.uid, req.user!.isAdmin)) {
      res
        .status(403)
        .json({ error: 'Only the group creator or an admin can add members.' });
      return;
    }
    try {
      const addedUid = addMemberToGroupByHandle(conversationId, handle);
      broadcastToUid(addedUid, { type: 'conversation:created', conversationId });
      broadcastToConversation(conversationId, {
        type: 'conversation:updated',
        conversationId,
      });
      res.status(201).json({ ok: true, uid: addedUid });
    } catch (err) {
      handleError(res, err);
    }
  },
);

app.get(
  '/api/conversations/:id/moderation-logs',
  requireAuth,
  requireApproved,
  (req: AuthedRequest, res) => {
    const conversationId = validateSafeId(req.params.id);
    if (!conversationId) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }
    if (!isConversationMember(conversationId, req.user!.uid)) {
      res.status(403).json({ error: 'You do not have access to this conversation.' });
      return;
    }
    res.json({ logs: listModerationLogs(conversationId, 30) });
  },
);

app.get(
  '/api/conversations/:id/members',
  requireAuth,
  requireApproved,
  (req: AuthedRequest, res) => {
    const conversationId = validateSafeId(req.params.id);
    if (!conversationId) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }
    if (!isConversationMember(conversationId, req.user!.uid)) {
      res.status(403).json({ error: 'You do not have access to this conversation.' });
      return;
    }
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 64) : '';
    const rawLimit = Number(req.query.limit ?? 50);
    const rawOffset = Number(req.query.offset ?? 0);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(1, Math.floor(rawLimit)), 100) : 50;
    const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.floor(rawOffset)) : 0;
    res.json(
      getConversationMembersPaginated(conversationId, getOnlineUids(), { q, limit, offset }),
    );
  },
);

app.get(
  '/api/conversations/:id/messages',
  requireAuth,
  requireApproved,
  (req: AuthedRequest, res) => {
    const conversationId = validateSafeId(req.params.id);
    if (!conversationId) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }
    if (!isConversationMember(conversationId, req.user!.uid)) {
      res.status(403).json({ error: 'You do not have access to this conversation.' });
      return;
    }
    const rawLimit = Number(req.query.limit ?? 60);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(1, Math.trunc(rawLimit)), 100) : 60;
    const rawBefore = req.query.before !== undefined ? Number(req.query.before) : undefined;
    const before = rawBefore !== undefined && Number.isFinite(rawBefore) ? rawBefore : undefined;
    const messages = listConversationMessages(conversationId, limit, before, req.user!.uid);
    markConversationRead(conversationId, req.user!.uid);
    res.json({ messages });
  },
);

app.post(
  '/api/conversations/:id/messages',
  requireAuth,
  requireApproved,
  (req: AuthedRequest, res) => {
    const conversationId = validateSafeId(req.params.id);
    if (!conversationId) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }
    if (!msgLimiter.check(`msg:${req.user!.uid}`)) {
      res.status(429).json({ error: 'Sending messages too quickly. Pause a moment.' });
      return;
    }
    if (!isConversationMember(conversationId, req.user!.uid)) {
      res.status(403).json({ error: 'You do not have access to this conversation.' });
      return;
    }
    const blockError = checkDmBlockedError(conversationId, req.user!.uid);
    if (blockError) {
      res.status(403).json({ error: blockError });
      return;
    }
    const rawBody = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
    if (rawBody.length === 0 || rawBody.length > 2000) {
      res.status(400).json({ error: 'Messages must be between 1 and 2,000 characters.' });
      return;
    }
    const replyToId =
      req.body?.replyToId === null || req.body?.replyToId === undefined
        ? null
        : validateSafeId(req.body.replyToId);

    try {
      const message = createMessageTransaction(conversationId, req.user!.uid, rawBody, replyToId);
      broadcastToConversation(conversationId, { type: 'message:created', message });
      void handleAutomatedBotAndModeration({
        conversationId,
        senderUid: req.user!.uid,
        message,
      });
      res.status(201).json({ message });
    } catch (err) {
      handleError(res, err);
    }
  },
);

// ---------- Voicemail upload & authenticated streaming ----------

app.post(
  '/api/conversations/:id/voicemail',
  requireAuth,
  requireApproved,
  express.raw({ type: () => true, limit: MAX_VOICEMAIL_BYTES }),
  (req: AuthedRequest, res) => {
    const conversationId = validateSafeId(req.params.id);
    if (!conversationId) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }
    if (!voicemailLimiter.check(`vm:${req.user!.uid}`)) {
      res.status(429).json({ error: 'Too many voice messages sent recently. Please wait a moment.' });
      return;
    }
    if (!isConversationMember(conversationId, req.user!.uid)) {
      res.status(403).json({ error: 'You do not have access to this conversation.' });
      return;
    }
    const blockError = checkDmBlockedError(conversationId, req.user!.uid);
    if (blockError) {
      res.status(403).json({ error: blockError });
      return;
    }

    const rawContentType = typeof req.headers['content-type'] === 'string'
      ? req.headers['content-type'].split(';')[0].trim().toLowerCase()
      : '';
    const mimeEntry = ALLOWED_AUDIO_MIME[rawContentType];
    if (!mimeEntry) {
      res.status(415).json({ error: 'Unsupported audio format. Use WebM, Ogg, MP4/M4A, MP3, or WAV.' });
      return;
    }

    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (buf.length < 64 || buf.length > MAX_VOICEMAIL_BYTES) {
      res.status(400).json({ error: 'Voice message must be between 64 bytes and 5 MB.' });
      return;
    }
    if (!hasValidAudioSignature(buf, rawContentType)) {
      res.status(400).json({ error: 'Uploaded file does not match a valid audio container.' });
      return;
    }

    const rawDuration = Number(req.headers['x-audio-duration-ms'] ?? 0);
    const durationMs =
      Number.isFinite(rawDuration) && rawDuration > 0
        ? Math.min(Math.trunc(rawDuration), 10 * 60 * 1000)
        : 1000;
    const rawReply = req.headers['x-reply-to-id'];
    const replyToId = typeof rawReply === 'string' && rawReply ? validateSafeId(rawReply) : null;

    const fileName = `vm_${crypto.randomBytes(16).toString('hex')}.${mimeEntry.ext}`;
    const filePath = resolveSafeVoicemailPath(fileName);
    if (!filePath) {
      res.status(500).json({ error: 'Unable to store voice message.' });
      return;
    }

    try {
      fs.writeFileSync(filePath, buf);
      const label = `Voice message (${formatDurationLabel(durationMs)})`;
      const message = createMessageTransaction(conversationId, req.user!.uid, label, replyToId, {
        messageType: 'voicemail',
        audioFile: fileName,
        audioMime: mimeEntry.normalized,
        audioDurationMs: durationMs,
        audioSizeBytes: buf.length,
      });
      broadcastToConversation(conversationId, { type: 'message:created', message });
      void handleAutomatedBotAndModeration({
        conversationId,
        senderUid: req.user!.uid,
        message,
        audioBuffer: buf,
        audioMime: mimeEntry.normalized,
      });
      res.status(201).json({ message });
    } catch (err) {
      unlinkSafeFile('voicemail', fileName);
      handleError(res, err);
    }
  },
);

app.get('/api/voicemails/:messageId', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const messageId = validateSafeId(req.params.messageId);
  if (!messageId) {
    res.status(400).json({ error: 'Invalid voice message ID.' });
    return;
  }
  const meta = getVoicemailMeta(messageId);
  if (!meta) {
    res.status(404).json({ error: 'Voice message not found.' });
    return;
  }
  if (!isConversationMember(meta.conversationId, req.user!.uid)) {
    res.status(403).json({ error: 'You do not have access to this voice message.' });
    return;
  }
  const filePath = resolveSafeVoicemailPath(meta.audioFile);
  if (!filePath || !fs.existsSync(filePath)) {
    res.status(404).json({ error: 'Voice message audio file is no longer available.' });
    return;
  }

  const stat = fs.statSync(filePath);
  res.setHeader('Content-Type', meta.audioMime);
  res.setHeader('Content-Length', String(stat.size));
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  fs.createReadStream(filePath).pipe(res);
});

// ---------- Gallery photo/video uploads, view-once & custom wallpapers ----------

app.post(
  '/api/conversations/:id/media',
  requireAuth,
  requireApproved,
  express.raw({ type: () => true, limit: MAX_VIDEO_BYTES }),
  (req: AuthedRequest, res) => {
    const conversationId = validateSafeId(req.params.id);
    if (!conversationId) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }
    if (!mediaLimiter.check(`med:${req.user!.uid}`)) {
      res.status(429).json({ error: 'Too many media files sent recently. Please wait a moment.' });
      return;
    }
    if (!isConversationMember(conversationId, req.user!.uid)) {
      res.status(403).json({ error: 'You do not have access to this conversation.' });
      return;
    }
    const blockError = checkDmBlockedError(conversationId, req.user!.uid);
    if (blockError) {
      res.status(403).json({ error: blockError });
      return;
    }

    const rawContentType =
      typeof req.headers['content-type'] === 'string'
        ? req.headers['content-type'].split(';')[0].trim().toLowerCase()
        : '';
    const imageEntry = ALLOWED_IMAGE_MIME[rawContentType];
    const videoEntry = ALLOWED_VIDEO_MIME[rawContentType];
    if (!imageEntry && !videoEntry) {
      res.status(415).json({
        error: 'Unsupported media format. Send JPEG, PNG, WebP, GIF, MP4, WebM, MOV, or OGG.',
      });
      return;
    }

    const isImage = Boolean(imageEntry);
    const mimeEntry = (imageEntry ?? videoEntry)!;
    const maxBytes = isImage ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES;
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (buf.length < 12 || buf.length > maxBytes) {
      res.status(400).json({
        error: isImage ? 'Photos must be under 10 MB.' : 'Videos must be under 25 MB.',
      });
      return;
    }
    const validSig = isImage
      ? hasValidImageSignature(buf, rawContentType)
      : hasValidVideoSignature(buf, rawContentType);
    if (!validSig) {
      res.status(400).json({
        error: isImage
          ? 'Uploaded file does not match a valid image signature.'
          : 'Uploaded file does not match a valid video signature.',
      });
      return;
    }

    const viewOnce = req.headers['x-view-once'] === '1' || req.headers['x-view-once'] === 'true';
    const caption = decodeSafeHeaderText(req.headers['x-caption'], 500);
    const mediaName = sanitizeMediaName(decodeSafeHeaderText(req.headers['x-media-name'], 140));
    const rawReply = req.headers['x-reply-to-id'];
    const replyToId = typeof rawReply === 'string' && rawReply ? validateSafeId(rawReply) : null;

    const fileName = `med_${crypto.randomBytes(16).toString('hex')}.${mimeEntry.ext}`;
    const filePath = resolveSafeMediaPath(fileName);
    if (!filePath) {
      res.status(500).json({ error: 'Unable to store media.' });
      return;
    }

    try {
      fs.writeFileSync(filePath, buf);
      const message = createMessageTransaction(conversationId, req.user!.uid, caption, replyToId, {
        messageType: isImage ? 'image' : 'video',
        mediaFile: fileName,
        mediaMime: mimeEntry.normalized,
        mediaSizeBytes: buf.length,
        mediaName,
        viewOnce,
      });
      broadcastToConversation(conversationId, { type: 'message:created', message });
      void handleAutomatedBotAndModeration({
        conversationId,
        senderUid: req.user!.uid,
        message,
        imageBuffer: isImage ? buf : null,
      });
      res.status(201).json({ message });
    } catch (err) {
      unlinkSafeFile('media', fileName);
      handleError(res, err);
    }
  },
);

app.get('/api/media/:messageId', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const messageId = validateSafeId(req.params.messageId);
  if (!messageId) {
    res.status(400).json({ error: 'Invalid media ID.' });
    return;
  }
  const meta = getMediaMeta(messageId);
  if (!meta) {
    res.status(404).json({ error: 'Media not found.' });
    return;
  }
  if (!isConversationMember(meta.conversationId, req.user!.uid)) {
    res.status(403).json({ error: 'You do not have access to this media.' });
    return;
  }
  if (meta.viewOnce) {
    res.status(403).json({ error: 'View-once media must be opened through the disappearing viewer.' });
    return;
  }
  if (!meta.mediaFile) {
    res.status(410).json({ error: 'This media is no longer available.' });
    return;
  }
  const filePath = resolveSafeMediaPath(meta.mediaFile);
  if (!filePath || !fs.existsSync(filePath)) {
    res.status(404).json({ error: 'Media file is no longer available.' });
    return;
  }

  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  res.setHeader('Content-Type', meta.mediaMime);
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  const rangeHeader = req.headers.range;
  if (typeof rangeHeader === 'string' && rangeHeader.startsWith('bytes=')) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }
    const start = match[1] ? Number.parseInt(match[1], 10) : 0;
    const end = match[2] ? Math.min(Number.parseInt(match[2], 10), fileSize - 1) : fileSize - 1;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= fileSize) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
    res.setHeader('Content-Length', String(end - start + 1));
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return;
  }

  res.setHeader('Content-Length', String(fileSize));
  fs.createReadStream(filePath).pipe(res);
});

app.post('/api/media/:messageId/open', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const messageId = validateSafeId(req.params.messageId);
  if (!messageId) {
    res.status(400).json({ error: 'Invalid media ID.' });
    return;
  }
  const meta = getMediaMeta(messageId);
  if (!meta) {
    res.status(404).json({ error: 'Media not found.' });
    return;
  }
  if (!isConversationMember(meta.conversationId, req.user!.uid)) {
    res.status(403).json({ error: 'You do not have access to this media.' });
    return;
  }
  try {
    const consumed = consumeViewOnceMediaTransaction(messageId, req.user!.uid);
    const filePath = resolveSafeMediaPath(consumed.mediaFile);
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(410).json({ error: 'This view-once media has already disappeared.' });
      return;
    }
    const bytes = fs.readFileSync(filePath);
    if (consumed.deleteFileAfterStream) {
      unlinkSafeFile('media', consumed.mediaFile);
    }

    const onlineMembers = getOnlineMemberUidsForConversation(
      consumed.conversationId,
      getOnlineUids(),
    );
    for (const memberUid of onlineMembers) {
      const perViewerMsg = getMessageForViewer(messageId, memberUid);
      if (perViewerMsg) {
        broadcastToUid(memberUid, { type: 'message:updated', message: perViewerMsg });
      }
    }

    res.setHeader('Content-Type', consumed.mediaMime);
    res.setHeader('Content-Length', String(bytes.length));
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(bytes);
  } catch (err) {
    handleError(res, err);
  }
});

app.get('/api/wallpapers/:fileName', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const fileName = typeof req.params.fileName === 'string' ? req.params.fileName : '';
  const match = /^wp_[a-f0-9]{16,40}\.(jpg|png|webp)$/i.exec(fileName);
  if (!match) {
    res.status(400).json({ error: 'Invalid wallpaper file.' });
    return;
  }
  const filePath = resolveSafeMediaPath(fileName);
  if (!filePath || !fs.existsSync(filePath)) {
    res.status(404).json({ error: 'Wallpaper not found.' });
    return;
  }
  const ext = match[1].toLowerCase();
  const stat = fs.statSync(filePath);
  res.setHeader('Content-Type', WALLPAPER_EXT_TO_MIME[ext] || 'image/jpeg');
  res.setHeader('Content-Length', String(stat.size));
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  fs.createReadStream(filePath).pipe(res);
});

app.post('/api/messages/:id/moderate', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const messageId = validateSafeId(req.params.id);
  if (!messageId) {
    res.status(400).json({ error: 'Invalid message ID.' });
    return;
  }
  const targetMsg = getMessageForViewer(messageId, req.user!.uid);
  if (!targetMsg) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }
  const conv = getConversationMeta(targetMsg.conversationId);
  if (!conv || conv.type === 'dm') {
    res.status(400).json({ error: 'Moderation removal is only available in groups.' });
    return;
  }
  if (!isConversationMember(conv.id, req.user!.uid)) {
    res.status(403).json({ error: 'You do not have access to this conversation.' });
    return;
  }
  if (!canManageConversation(conv, req.user!.uid, req.user!.isAdmin)) {
    res
      .status(403)
      .json({ error: 'Only the group creator or an admin can moderate messages.' });
    return;
  }
  const reason =
    typeof req.body?.reason === 'string' && req.body.reason.trim()
      ? req.body.reason.trim().slice(0, 140)
      : 'Violated group guidelines';
  try {
    const removed = deleteMessageByModeratorTransaction({
      messageId,
      category: 'moderator_action',
      reason,
      moderatorType: req.user!.isAdmin ? 'admin' : 'creator',
    });
    if (!removed) {
      res.status(400).json({ error: 'This message cannot be moderated.' });
      return;
    }
    unlinkSafeFile('voicemail', removed.orphanAudioFile);
    unlinkSafeFile('media', removed.orphanMediaFile);
    broadcastToConversation(removed.conversationId, {
      type: 'message:deleted',
      conversationId: removed.conversationId,
      messageId: removed.messageId,
    });
    broadcastToConversation(removed.conversationId, {
      type: 'message:created',
      message: removed.noticeMessage,
    });
    res.json({ ok: true, noticeMessage: removed.noticeMessage });
  } catch (err) {
    handleError(res, err);
  }
});

app.post('/api/conversations/:id/read', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const conversationId = validateSafeId(req.params.id);
  if (!conversationId) {
    res.status(400).json({ error: 'Invalid conversation ID.' });
    return;
  }
  if (!isConversationMember(conversationId, req.user!.uid)) {
    res.status(403).json({ error: 'You do not have access to this conversation.' });
    return;
  }
  markConversationRead(conversationId, req.user!.uid);
  res.json({ ok: true });
});

app.patch('/api/messages/:id', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const messageId = validateSafeId(req.params.id);
  if (!messageId) {
    res.status(400).json({ error: 'Invalid message ID.' });
    return;
  }
  const rawBody = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
  if (rawBody.length === 0 || rawBody.length > 2000) {
    res.status(400).json({ error: 'Messages must be between 1 and 2,000 characters.' });
    return;
  }
  try {
    const updated = editMessage(messageId, req.user!.uid, rawBody);
    broadcastToConversation(updated.conversationId, { type: 'message:updated', message: updated });
    res.json({ message: updated });
  } catch (err) {
    handleError(res, err);
  }
});

app.delete('/api/messages/:id', requireAuth, requireApproved, (req: AuthedRequest, res) => {
  const messageId = validateSafeId(req.params.id);
  if (!messageId) {
    res.status(400).json({ error: 'Invalid message ID.' });
    return;
  }
  try {
    const result = deleteMessage(messageId, req.user!.uid, req.user!.isAdmin);
    unlinkSafeFile('voicemail', result.orphanAudioFile);
    unlinkSafeFile('media', result.orphanMediaFile);
    broadcastToConversation(result.conversationId, {
      type: 'message:deleted',
      conversationId: result.conversationId,
      messageId: result.messageId,
    });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err);
  }
});

app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (
    typeof err === 'object' &&
    err !== null &&
    'type' in err &&
    (err as { type: unknown }).type === 'entity.too.large'
  ) {
    res.status(413).json({ error: 'Uploaded file exceeds the maximum allowed size limit.' });
    return;
  }
  next(err);
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API route not found.' });
});

// ---------- HTTP + WebSocket Server ----------

async function startServer(): Promise<void> {
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        // Disable Vite's standalone port-24678 WebSocket behind the single-port preview proxy
        hmr: false,
        ws: false,
        watch: process.env.DISABLE_HMR === 'true' ? null : undefined,
      },
      appType: 'spa',
    });
    // Vite 8 still calls transport.connect() to port 24678 inside /@vite/client even with hmr/ws disabled.
    // Keep all CSS/module exports intact while skipping the unreachable HMR socket handshake.
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const transformed = await vite.transformRequest('/@vite/client');
        if (!transformed) {
          next();
          return;
        }
        const patched = transformed.code.replace(
          /transport\.connect\([^;]*\);/,
          '/* HMR WebSocket disabled in single-port middleware mode */',
        );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(patched);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.use((_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output missing.');
      }
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });

  wss.on('connection', (ws) => {
    const tracked: TrackedSocket = {
      ws,
      uid: null,
      tokenHash: null,
      authTimer: setTimeout(() => {
        if (!tracked.uid) {
          ws.close(4001, 'Authentication timeout');
        }
      }, 8000),
      lastTypingAt: 0,
    };
    allTrackedSockets.add(tracked);

    ws.on('message', (raw) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw.toString('utf8'));
      } catch {
        return;
      }
      if (typeof parsed !== 'object' || parsed === null || !('type' in parsed)) return;
      const msg = parsed as Record<string, unknown>;

      if (!tracked.uid) {
        if (msg.type !== 'auth' || typeof msg.token !== 'string') {
          ws.close(4001, 'Authentication required');
          return;
        }
        const tokenHash = hashToken(msg.token.trim());
        const user = resolveSessionUser(tokenHash);
        if (!user) {
          ws.close(4001, 'Invalid session');
          return;
        }
        if (tracked.authTimer) {
          clearTimeout(tracked.authTimer);
          tracked.authTimer = null;
        }
        tracked.uid = user.uid;
        tracked.tokenHash = tokenHash;

        let userSockets = socketsByUid.get(user.uid);
        const wasOffline = !userSockets || userSockets.size === 0;
        if (!userSockets) {
          userSockets = new Set();
          socketsByUid.set(user.uid, userSockets);
        }
        userSockets.add(tracked);

        const now = Date.now();
        touchUserLastSeen(user.uid, now);
        if (wasOffline) {
          clearAutoReplyCooldownsForUser(user.uid);
        }
        sendWs(ws, { type: 'auth:ok', user });

        if (wasOffline && user.approved) {
          broadcastPresenceWithPrivacy(user.uid, true, now);
        }
        return;
      }

      const actorRow = findUserRowByUid(tracked.uid);
      if (!actorRow || actorRow.approved !== 1) return;

      // Typing indicator events
      if (msg.type === 'typing:start' || msg.type === 'typing:stop') {
        const now = Date.now();
        if (msg.type === 'typing:start' && now - tracked.lastTypingAt < 1000) return;
        tracked.lastTypingAt = now;

        const conversationId = validateSafeId(msg.conversationId);
        if (!conversationId) return;
        if (!isConversationMember(conversationId, tracked.uid)) return;

        broadcastToConversation(
          conversationId,
          {
            type: 'typing:update',
            conversationId,
            uid: actorRow.uid,
            userId: actorRow.user_id,
            displayName: actorRow.display_name,
            isTyping: msg.type === 'typing:start',
          },
          actorRow.uid,
        );
        return;
      }

      // ---------- WebRTC Video Call Signaling ----------

      if (msg.type === 'call:invite') {
        const conversationId = validateSafeId(msg.conversationId);
        const targetUid = validateSafeId(msg.targetUid);
        const video = msg.video !== false;
        if (!conversationId || !targetUid || targetUid === actorRow.uid) return;
        if (!isConversationMember(conversationId, actorRow.uid)) return;

        const targetRow = findUserRowByUid(targetUid);
        if (!targetRow || targetRow.approved !== 1) return;
        if (!isConversationMember(conversationId, targetUid)) return;

        const callId = generateId('call');

        const callBlocks = getBlockStatusBetween(actorRow.uid, targetUid);
        if (callBlocks.blockedByMe || callBlocks.blockedMe) {
          sendWs(ws, { type: 'call:declined', callId, reason: 'declined' });
          return;
        }

        if (callIdByUid.has(actorRow.uid) || groupCallByUid.has(actorRow.uid)) {
          sendWs(ws, { type: 'call:declined', callId, reason: 'busy' });
          return;
        }

        // Bot interactions happen inline inside the chat stream (no separate bot call interface)
        if (targetRow.uid === ECHO_BOT_UID || targetRow.is_bot === 1) {
          sendWs(ws, { type: 'call:declined', callId, reason: 'declined' });
          return;
        }

        // Human peer must be online and not busy
        if (!getOnlineUids().has(targetUid)) {
          sendWs(ws, { type: 'call:declined', callId, reason: 'offline' });
          persistCallOutcome({
            conversationId,
            callerUid: actorRow.uid,
            calleeUid: targetUid,
            video,
            status: 'offline',
            durationSec: 0,
            threadMessage: `${video ? 'Missed video call' : 'Missed voice call'} · @${targetRow.user_id} was offline`,
          });
          return;
        }
        if (callIdByUid.has(targetUid) || groupCallByUid.has(targetUid)) {
          sendWs(ws, { type: 'call:declined', callId, reason: 'busy' });
          persistCallOutcome({
            conversationId,
            callerUid: actorRow.uid,
            calleeUid: targetUid,
            video,
            status: 'missed',
            durationSec: 0,
            threadMessage: `${video ? 'Missed video call' : 'Missed voice call'} · @${targetRow.user_id} was busy`,
          });
          return;
        }

        const call: ActiveCall = {
          callId,
          conversationId,
          callerUid: actorRow.uid,
          calleeUid: targetUid,
          isBotCall: false,
          video,
          createdAt: Date.now(),
          acceptedAt: null,
          ringTimer: setTimeout(() => {
            const current = activeCalls.get(callId);
            if (!current || current.acceptedAt !== null) return;
            cleanupCall(current);
            broadcastToUid(current.callerUid, { type: 'call:declined', callId, reason: 'timeout' });
            broadcastToUid(current.calleeUid, { type: 'call:declined', callId, reason: 'timeout' });
            persistCallOutcome({
              conversationId: current.conversationId,
              callerUid: current.callerUid,
              calleeUid: current.calleeUid,
              video: current.video,
              status: 'timeout',
              durationSec: 0,
              threadMessage: current.video ? 'Missed video call' : 'Missed voice call',
            });
          }, 35_000),
        };
        activeCalls.set(callId, call);
        callIdByUid.set(actorRow.uid, callId);
        callIdByUid.set(targetUid, callId);

        broadcastToUid(actorRow.uid, {
          type: 'call:ringing',
          callId,
          conversationId,
          callee: {
            uid: targetRow.uid,
            userId: targetRow.user_id,
            displayName: targetRow.display_name,
            isBot: false,
          },
          video,
        });
        broadcastToUid(targetUid, {
          type: 'call:incoming',
          callId,
          conversationId,
          caller: {
            uid: actorRow.uid,
            userId: actorRow.user_id,
            displayName: actorRow.display_name,
            isBot: false,
          },
          video,
        });
        return;
      }

      if (msg.type === 'call:accept') {
        const callId = validateSafeId(msg.callId);
        if (!callId) return;
        const call = activeCalls.get(callId);
        if (!call || call.calleeUid !== actorRow.uid || call.acceptedAt !== null) return;
        if (call.ringTimer) {
          clearTimeout(call.ringTimer);
          call.ringTimer = null;
        }
        call.acceptedAt = Date.now();
        broadcastToUid(call.callerUid, { type: 'call:accepted', callId, byUid: actorRow.uid });
        broadcastToUid(call.calleeUid, { type: 'call:accepted', callId, byUid: actorRow.uid });
        return;
      }

      if (msg.type === 'call:decline') {
        const callId = validateSafeId(msg.callId);
        if (!callId) return;
        const call = activeCalls.get(callId);
        if (!call || call.calleeUid !== actorRow.uid || call.acceptedAt !== null) return;
        cleanupCall(call);
        broadcastToUid(call.callerUid, { type: 'call:declined', callId, reason: 'declined' });
        broadcastToUid(call.calleeUid, { type: 'call:declined', callId, reason: 'declined' });
        persistCallOutcome({
          conversationId: call.conversationId,
          callerUid: call.callerUid,
          calleeUid: call.calleeUid,
          video: call.video,
          status: 'declined',
          durationSec: 0,
          threadMessage: call.video ? 'Video call declined' : 'Voice call declined',
        });
        return;
      }

      if (msg.type === 'call:cancel') {
        const callId = validateSafeId(msg.callId);
        if (!callId) return;
        const call = activeCalls.get(callId);
        if (!call || call.callerUid !== actorRow.uid || call.acceptedAt !== null) return;
        cleanupCall(call);
        broadcastToUid(call.callerUid, { type: 'call:declined', callId, reason: 'cancelled' });
        broadcastToUid(call.calleeUid, { type: 'call:declined', callId, reason: 'cancelled' });
        persistCallOutcome({
          conversationId: call.conversationId,
          callerUid: call.callerUid,
          calleeUid: call.calleeUid,
          video: call.video,
          status: 'cancelled',
          durationSec: 0,
          threadMessage: call.video ? 'Missed video call' : 'Missed voice call',
        });
        return;
      }

      if (msg.type === 'call:end') {
        const callId = validateSafeId(msg.callId);
        if (!callId) return;
        const call = activeCalls.get(callId);
        if (!call) return;
        if (call.callerUid !== actorRow.uid && call.calleeUid !== actorRow.uid) return;
        const durationSec = call.acceptedAt
          ? Math.max(0, Math.round((Date.now() - call.acceptedAt) / 1000))
          : 0;
        cleanupCall(call);
        broadcastToUid(call.callerUid, {
          type: 'call:ended',
          callId,
          byUid: actorRow.uid,
          durationSec,
        });
        if (!call.isBotCall) {
          broadcastToUid(call.calleeUid, {
            type: 'call:ended',
            callId,
            byUid: actorRow.uid,
            durationSec,
          });
          persistCallOutcome({
            conversationId: call.conversationId,
            callerUid: call.callerUid,
            calleeUid: call.calleeUid,
            video: call.video,
            status: 'completed',
            durationSec,
            threadMessage: `${call.video ? 'Video call' : 'Voice call'} · ${formatCallDuration(durationSec)}`,
          });
        } else {
          persistCallOutcome({
            conversationId: call.conversationId,
            callerUid: call.callerUid,
            calleeUid: ECHO_BOT_UID,
            video: call.video,
            status: 'completed',
            durationSec,
            threadMessage:
              durationSec >= 1
                ? `${call.video ? 'Echo video preview' : 'Echo voice preview'} · ${formatCallDuration(durationSec)}`
                : null,
          });
        }
        return;
      }

      if (msg.type === 'call:signal') {
        const callId = validateSafeId(msg.callId);
        if (!callId) return;
        const call = activeCalls.get(callId);
        if (!call || call.isBotCall) return;
        if (call.callerUid !== actorRow.uid && call.calleeUid !== actorRow.uid) return;
        const rawSignal = msg.signal;
        if (typeof rawSignal !== 'object' || rawSignal === null || !('kind' in rawSignal)) return;
        const signal = rawSignal as Record<string, unknown>;
        if (signal.kind !== 'offer' && signal.kind !== 'answer' && signal.kind !== 'ice') return;

        const recipientUid = call.callerUid === actorRow.uid ? call.calleeUid : call.callerUid;
        broadcastToUid(recipientUid, {
          type: 'call:signal',
          callId,
          fromUid: actorRow.uid,
          signal: rawSignal as
            | { kind: 'offer'; sdp: RTCSessionDescriptionInit }
            | { kind: 'answer'; sdp: RTCSessionDescriptionInit }
            | { kind: 'ice'; candidate: RTCIceCandidateInit },
        });
        return;
      }

      // ---------- Group Room Audio / Video Call Signaling ----------

      if (msg.type === 'group-call:start' || msg.type === 'group-call:join') {
        const conversationId = validateSafeId(msg.conversationId);
        if (!conversationId) return;
        const conv = getConversationMeta(conversationId);
        if (!conv || conv.type === 'dm') {
          sendWs(ws, {
            type: 'group-call:error',
            conversationId,
            message: 'Group calls are only available in group chats.',
          });
          return;
        }
        if (!isConversationMember(conversationId, actorRow.uid)) {
          sendWs(ws, {
            type: 'group-call:error',
            conversationId,
            message: 'You are not a member of this group.',
          });
          return;
        }
        if (callIdByUid.has(actorRow.uid)) {
          sendWs(ws, {
            type: 'group-call:error',
            conversationId,
            message: 'End your current call before joining a group call.',
          });
          return;
        }
        const existingOtherConv = groupCallByUid.get(actorRow.uid);
        if (existingOtherConv && existingOtherConv !== conversationId) {
          removeUserFromGroupCall(actorRow.uid);
        }

        const existingCall = activeGroupCalls.get(conversationId);
        if (existingCall) {
          if (
            !existingCall.participants.has(actorRow.uid) &&
            existingCall.participants.size >= MAX_GROUP_CALL_PARTICIPANTS
          ) {
            sendWs(ws, {
              type: 'group-call:error',
              conversationId,
              message: `This group call has reached the ${MAX_GROUP_CALL_PARTICIPANTS}-participant live limit.`,
            });
            return;
          }
          const camOff = msg.video === false ? true : !existingCall.video;
          existingCall.participants.set(actorRow.uid, {
            uid: actorRow.uid,
            userId: actorRow.user_id,
            displayName: actorRow.display_name,
            micMuted: false,
            camOff,
          });
          existingCall.everJoinedUids.add(actorRow.uid);
          groupCallByUid.set(actorRow.uid, conversationId);
          broadcastToConversation(conversationId, {
            type: 'group-call:state',
            conversationId,
            call: serializeGroupCall(existingCall),
          });
          return;
        }

        if (msg.type === 'group-call:join') {
          sendWs(ws, {
            type: 'group-call:error',
            conversationId,
            message: 'That group call has already ended.',
          });
          return;
        }

        const video = msg.video !== false;
        const callId = generateId('gcall');
        const participants = new Map<string, GroupCallParticipant>();
        participants.set(actorRow.uid, {
          uid: actorRow.uid,
          userId: actorRow.user_id,
          displayName: actorRow.display_name,
          micMuted: false,
          camOff: !video,
        });
        const newCall: ActiveGroupCall = {
          callId,
          conversationId,
          conversationName: conv.name,
          video,
          startedByUid: actorRow.uid,
          startedByName: actorRow.display_name,
          startedAt: Date.now(),
          participants,
          everJoinedUids: new Set([actorRow.uid]),
        };
        activeGroupCalls.set(conversationId, newCall);
        groupCallByUid.set(actorRow.uid, conversationId);

        const summary = serializeGroupCall(newCall);
        broadcastToConversation(conversationId, {
          type: 'group-call:state',
          conversationId,
          call: summary,
        });

        // Ring online non-blocked members who are not already in a call
        const online = getOnlineUids();
        const onlineMembers = getOnlineMemberUidsForConversation(conversationId, online);
        for (const memberUid of onlineMembers) {
          if (memberUid === actorRow.uid || memberUid === ECHO_BOT_UID) continue;
          if (callIdByUid.has(memberUid) || groupCallByUid.has(memberUid)) continue;
          const blocks = getBlockStatusBetween(actorRow.uid, memberUid);
          if (blocks.blockedByMe || blocks.blockedMe) continue;
          broadcastToUid(memberUid, {
            type: 'group-call:ringing',
            call: summary,
            caller: {
              uid: actorRow.uid,
              userId: actorRow.user_id,
              displayName: actorRow.display_name,
              isBot: false,
            },
          });
        }
        return;
      }

      if (msg.type === 'group-call:media-state') {
        const callId = validateSafeId(msg.callId);
        if (!callId) return;
        const convId = groupCallByUid.get(actorRow.uid);
        if (!convId) return;
        const call = activeGroupCalls.get(convId);
        if (!call || call.callId !== callId) return;
        const entry = call.participants.get(actorRow.uid);
        if (!entry) return;
        if (typeof msg.micMuted === 'boolean') entry.micMuted = msg.micMuted;
        if (typeof msg.camOff === 'boolean') entry.camOff = msg.camOff;
        broadcastToConversation(convId, {
          type: 'group-call:state',
          conversationId: convId,
          call: serializeGroupCall(call),
        });
        return;
      }

      if (msg.type === 'group-call:signal') {
        const callId = validateSafeId(msg.callId);
        const targetUid = validateSafeId(msg.targetUid);
        if (!callId || !targetUid || targetUid === actorRow.uid) return;
        const convId = groupCallByUid.get(actorRow.uid);
        if (!convId) return;
        const call = activeGroupCalls.get(convId);
        if (!call || call.callId !== callId) return;
        if (!call.participants.has(actorRow.uid) || !call.participants.has(targetUid)) return;
        const rawSignal = msg.signal;
        if (typeof rawSignal !== 'object' || rawSignal === null || !('kind' in rawSignal)) return;
        const signal = rawSignal as Record<string, unknown>;
        if (signal.kind !== 'offer' && signal.kind !== 'answer' && signal.kind !== 'ice') return;

        broadcastToUid(targetUid, {
          type: 'group-call:signal',
          callId,
          conversationId: convId,
          fromUid: actorRow.uid,
          signal: rawSignal as
            | { kind: 'offer'; sdp: RTCSessionDescriptionInit }
            | { kind: 'answer'; sdp: RTCSessionDescriptionInit }
            | { kind: 'ice'; candidate: RTCIceCandidateInit },
        });
        return;
      }

      if (msg.type === 'group-call:leave') {
        const callId = validateSafeId(msg.callId);
        const convId = groupCallByUid.get(actorRow.uid);
        if (!convId) return;
        const call = activeGroupCalls.get(convId);
        if (!call || (callId && call.callId !== callId)) return;
        removeUserFromGroupCall(actorRow.uid);
        return;
      }

      if (msg.type === 'group-call:end') {
        const callId = validateSafeId(msg.callId);
        if (!callId) return;
        let found: ActiveGroupCall | undefined;
        for (const c of activeGroupCalls.values()) {
          if (c.callId === callId) {
            found = c;
            break;
          }
        }
        if (!found) return;
        const conv = getConversationMeta(found.conversationId);
        const canEnd =
          found.startedByUid === actorRow.uid ||
          (conv && canManageConversation(conv, actorRow.uid, actorRow.is_admin === 1));
        if (!canEnd) {
          sendWs(ws, {
            type: 'group-call:error',
            conversationId: found.conversationId,
            message: 'Only the host, group creator, or an admin can end the call for everyone.',
          });
          return;
        }
        finalizeGroupCall(found);
      }
    });

    ws.on('close', () => {
      if (tracked.authTimer) {
        clearTimeout(tracked.authTimer);
        tracked.authTimer = null;
      }
      allTrackedSockets.delete(tracked);
      if (tracked.uid) {
        const set = socketsByUid.get(tracked.uid);
        if (set) {
          set.delete(tracked);
          if (set.size === 0) {
            socketsByUid.delete(tracked.uid);
            const now = Date.now();
            const row = findUserRowByUid(tracked.uid);
            if (row) {
              touchUserLastSeen(tracked.uid, now);
              if (row.approved === 1) {
                broadcastPresenceWithPrivacy(tracked.uid, false, now);
              }
            }
            // Remove from any active group call
            removeUserFromGroupCall(tracked.uid);

            // Terminate any active 1:1 call if user went fully offline
            const activeId = callIdByUid.get(tracked.uid);
            if (activeId) {
              const call = activeCalls.get(activeId);
              if (call) {
                const peerUid = call.callerUid === tracked.uid ? call.calleeUid : call.callerUid;
                const wasAccepted = call.acceptedAt !== null;
                const durationSec = call.acceptedAt
                  ? Math.max(0, Math.round((Date.now() - call.acceptedAt) / 1000))
                  : 0;
                cleanupCall(call);
                if (!call.isBotCall) {
                  if (wasAccepted) {
                    broadcastToUid(peerUid, {
                      type: 'call:ended',
                      callId: call.callId,
                      byUid: tracked.uid,
                      durationSec,
                    });
                    persistCallOutcome({
                      conversationId: call.conversationId,
                      callerUid: call.callerUid,
                      calleeUid: call.calleeUid,
                      video: call.video,
                      status: 'completed',
                      durationSec,
                      threadMessage: `${call.video ? 'Video call' : 'Voice call'} · ${formatCallDuration(durationSec)}`,
                    });
                  } else {
                    const reason = call.callerUid === tracked.uid ? 'cancelled' : 'offline';
                    broadcastToUid(peerUid, {
                      type: 'call:declined',
                      callId: call.callId,
                      reason,
                    });
                    persistCallOutcome({
                      conversationId: call.conversationId,
                      callerUid: call.callerUid,
                      calleeUid: call.calleeUid,
                      video: call.video,
                      status: reason,
                      durationSec: 0,
                      threadMessage: call.video ? 'Missed video call' : 'Missed voice call',
                    });
                  }
                }
              }
            }
          }
        }
      }
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    runStatusExpiryCleanup();
    console.log(`ChatWeb server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start ChatWeb server:', err);
  process.exit(1);
});
