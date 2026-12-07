export type MessageType = 'text' | 'voicemail' | 'call' | 'image' | 'video' | 'moderation';

export type PrivacyVisibility = 'everyone' | 'contacts' | 'nobody';
export type ChatFontSize = 'small' | 'medium' | 'large';
export type BotVoiceName = 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';

export const BOT_VOICE_OPTIONS: ReadonlyArray<{
  value: BotVoiceName;
  label: string;
  description: string;
}> = [
  { value: 'Kore', label: 'Kore', description: 'Warm and clear' },
  { value: 'Puck', label: 'Puck', description: 'Upbeat and lively' },
  { value: 'Zephyr', label: 'Zephyr', description: 'Calm and bright' },
  { value: 'Charon', label: 'Charon', description: 'Deep and steady' },
  { value: 'Fenrir', label: 'Fenrir', description: 'Bold and direct' },
];

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  lastSeenVisibility: 'everyone',
  aboutVisibility: 'everyone',
  statusVisibility: 'everyone',
  readReceipts: true,
  enterToSend: true,
  fontSize: 'medium',
  autoDownloadMedia: true,
  notifyMessages: true,
  notifyGroups: true,
  notifyCalls: true,
  notifySound: true,
  notifyPreviews: true,
};

export interface UserPreferences {
  lastSeenVisibility: PrivacyVisibility;
  aboutVisibility: PrivacyVisibility;
  statusVisibility: PrivacyVisibility;
  readReceipts: boolean;
  enterToSend: boolean;
  fontSize: ChatFontSize;
  autoDownloadMedia: boolean;
  notifyMessages: boolean;
  notifyGroups: boolean;
  notifyCalls: boolean;
  notifySound: boolean;
  notifyPreviews: boolean;
}

export interface BlockedUserRecord {
  uid: string;
  userId: string;
  displayName: string;
  blockedAt: number;
}

export interface UserSelf {
  uid: string;
  email: string;
  userId: string;
  displayName: string;
  bio: string;
  avatarFile?: string | null;
  wallpaper: string;
  approved: boolean;
  isAdmin: boolean;
  isBot: boolean;
  autoReplyEnabled: boolean;
  autoReplyMessage: string;
  autoReplyCooldownSec: number;
  hasRecoveryKey: boolean;
  hasPassword: boolean;
  googleLinked: boolean;
  preferences: UserPreferences;
  createdAt: number;
  lastSeenAt: number;
}

export interface AutoReplySettings {
  enabled: boolean;
  message: string;
  cooldownSec: number;
}

export interface DirectoryUser {
  uid: string;
  userId: string;
  displayName: string;
  bio: string;
  avatarFile?: string | null;
  wallpaper: string;
  isAdmin: boolean;
  isBot: boolean;
  online: boolean;
  lastSeenAt: number;
  blockedByMe?: boolean;
  blockedMe?: boolean;
}

export interface UserProfileDetail {
  uid: string;
  userId: string;
  displayName: string;
  bio: string;
  avatarFile?: string | null;
  wallpaper: string;
  isAdmin: boolean;
  isBot: boolean;
  online: boolean;
  createdAt: number;
  lastSeenAt: number;
  mutualGroupsCount: number;
  blockedByMe: boolean;
  blockedMe: boolean;
}

export interface AdminUserRecord {
  uid: string;
  email: string;
  userId: string;
  displayName: string;
  approved: boolean;
  isAdmin: boolean;
  online: boolean;
  pendingResetRequestedAt: number | null;
  createdAt: number;
  lastSeenAt: number;
}

export interface UserReportRecord {
  id: string;
  reporterUid: string;
  reporterUserId: string;
  reporterDisplayName: string;
  reportedUid: string;
  reportedUserId: string;
  reportedDisplayName: string;
  conversationId: string | null;
  messageId: string | null;
  reason: string;
  details: string;
  status: 'open' | 'reviewed' | 'dismissed';
  createdAt: number;
  reviewedAt: number | null;
  reviewedByUserId: string | null;
}

export interface ModerationLogEntry {
  id: string;
  conversationId: string;
  targetUid: string | null;
  targetUserId: string;
  targetDisplayName: string;
  messageType: string;
  excerpt: string;
  category: string;
  reason: string;
  moderatorType: 'ai_bot' | 'admin' | 'creator';
  createdAt: number;
}

export interface ConversationMember {
  uid: string;
  userId: string;
  displayName: string;
  bio: string;
  avatarFile?: string | null;
  wallpaper: string;
  isAdmin: boolean;
  isBot: boolean;
  role?: 'admin' | 'member';
  isGroupAdmin?: boolean;
  online: boolean;
  lastSeenAt: number;
  joinedAt: number;
}

export interface MessageReplyPreview {
  id: string;
  senderUid: string;
  senderUserId: string;
  senderDisplayName: string;
  messageType: MessageType;
  body: string;
  audioDurationMs: number | null;
  viewOnce?: boolean;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderUid: string;
  senderUserId: string;
  senderDisplayName: string;
  senderAvatarFile?: string | null;
  senderIsBot: boolean;
  messageType: MessageType;
  body: string;
  audioMime: string | null;
  audioDurationMs: number | null;
  audioSizeBytes: number | null;
  mediaMime: string | null;
  mediaSizeBytes: number | null;
  mediaName: string | null;
  viewOnce: boolean;
  viewedByMe: boolean;
  viewedCount: number;
  viewedOnceAt: number | null;
  mediaExpired: boolean;
  isAutoReply: boolean;
  replyToId: string | null;
  replyTo: MessageReplyPreview | null;
  createdAt: number;
  editedAt: number | null;
}

export const MAX_GROUP_MEMBERS = 20_000;

export interface PaginatedMembersResponse {
  members: ConversationMember[];
  totalCount: number;
  onlineCount: number;
  hasMore: boolean;
  nextOffset: number;
  maxMembers: number;
}

export interface GroupInviteInfo {
  conversationId: string;
  inviteCode: string;
  updatedAt: number;
  memberCount: number;
  maxMembers: number;
}

export interface GroupInvitePreview {
  id: string;
  type: 'channel' | 'group';
  name: string;
  topic: string;
  avatarFile: string | null;
  wallpaper: string;
  memberCount: number;
  maxMembers: number;
  alreadyMember: boolean;
  isFull: boolean;
}

export type CallLogStatus =
  | 'completed'
  | 'missed'
  | 'declined'
  | 'cancelled'
  | 'offline'
  | 'timeout';

export interface CallLogRecord {
  id: string;
  conversationId: string;
  conversationName?: string;
  isGroup?: boolean;
  peerUid: string;
  peerUserId: string;
  peerDisplayName: string;
  peerAvatarFile?: string | null;
  peerIsBot: boolean;
  peerOnline: boolean;
  direction: 'incoming' | 'outgoing';
  video: boolean;
  status: CallLogStatus;
  durationSec: number;
  createdAt: number;
}

export interface GroupCallParticipant {
  uid: string;
  userId: string;
  displayName: string;
  micMuted: boolean;
  camOff: boolean;
}

export interface ActiveGroupCallSummary {
  callId: string;
  conversationId: string;
  conversationName: string;
  video: boolean;
  startedByUid: string;
  startedByName: string;
  startedAt: number;
  maxParticipants: number;
  participants: GroupCallParticipant[];
}

export const STATUS_TTL_MS = 24 * 60 * 60 * 1000;

export type StatusMediaType = 'image' | 'video';

export interface StatusUpdateItem {
  id: string;
  scope: 'profile' | 'group';
  authorUid: string;
  authorUserId: string;
  authorDisplayName: string;
  authorAvatarFile?: string | null;
  authorIsBot: boolean;
  conversationId: string | null;
  conversationName: string | null;
  conversationType: 'channel' | 'group' | null;
  conversationAvatarFile: string | null;
  mediaType: StatusMediaType;
  mediaMime: string;
  mediaSizeBytes: number;
  mediaName: string | null;
  caption: string;
  durationMs: number;
  createdAt: number;
  expiresAt: number;
  viewedByMe: boolean;
  viewCount: number;
  canDelete: boolean;
  canViewViewers: boolean;
}

export interface StatusGroup {
  key: string; // "user:<uid>" or "conv:<conversationId>"
  scope: 'profile' | 'group';
  ownerUid: string | null;
  ownerUserId: string | null;
  conversationId: string | null;
  conversationType: 'channel' | 'group' | null;
  label: string;
  subtitle: string;
  avatarFile: string | null;
  isSelf: boolean;
  latestAt: number;
  totalCount: number;
  unseenCount: number;
  hasUnseen: boolean;
  items: StatusUpdateItem[];
}

export interface StatusViewerRecord {
  uid: string;
  userId: string;
  displayName: string;
  isBot: boolean;
  viewedAt: number;
}

export interface StatusFeedResponse {
  profileStories: StatusGroup[];
  groupStories: StatusGroup[];
}

export interface ConversationSummary {
  id: string;
  type: 'channel' | 'group' | 'dm';
  name: string;
  topic: string;
  avatarFile: string | null;
  wallpaper: string;
  createdBy: string | null;
  isDefault: boolean;
  botModerationEnabled: boolean;
  botChatEnabled: boolean;
  botPrompt: string;
  botVoiceEnabled: boolean;
  botVoiceName: BotVoiceName;
  restrictedKeywords: string;
  hasBot: boolean;
  blockedByMe: boolean;
  blockedMe: boolean;
  createdAt: number;
  updatedAt: number;
  memberCount: number;
  maxMembers: number;
  unreadCount: number;
  peer: DirectoryUser | null;
  lastMessage: {
    id: string;
    messageType: MessageType;
    body: string;
    audioDurationMs: number | null;
    viewOnce?: boolean;
    isAutoReply: boolean;
    senderUid: string;
    senderUserId: string;
    createdAt: number;
  } | null;
}

export interface CallPeerInfo {
  uid: string;
  userId: string;
  displayName: string;
  avatarFile?: string | null;
  isBot: boolean;
}

export type ServerWsEvent =
  | { type: 'auth:ok'; user: UserSelf }
  | { type: 'calls:updated' }
  | { type: 'statuses:updated'; scope: 'profile' | 'group'; conversationId?: string | null }
  | { type: 'user:status'; approved: boolean; isAdmin: boolean }
  | { type: 'user:deleted' }
  | { type: 'presence:update'; uid: string; online: boolean; lastSeenAt: number }
  | { type: 'conversation:created'; conversationId: string }
  | { type: 'conversation:updated'; conversationId: string }
  | { type: 'message:created'; message: ChatMessage }
  | { type: 'message:updated'; message: ChatMessage }
  | { type: 'message:deleted'; conversationId: string; messageId: string }
  | {
      type: 'typing:update';
      conversationId: string;
      uid: string;
      userId: string;
      displayName: string;
      isTyping: boolean;
    }
  | { type: 'directory:updated' }
  | { type: 'blocks:updated' }
  | { type: 'admin:users_updated' }
  | { type: 'admin:reports_updated' }
  | {
      type: 'call:ringing';
      callId: string;
      conversationId: string;
      callee: CallPeerInfo;
      video?: boolean;
    }
  | {
      type: 'call:incoming';
      callId: string;
      conversationId: string;
      caller: CallPeerInfo;
      video: boolean;
    }
  | {
      type: 'call:accepted';
      callId: string;
      byUid: string;
    }
  | {
      type: 'call:declined';
      callId: string;
      reason: 'declined' | 'busy' | 'offline' | 'timeout' | 'cancelled';
    }
  | {
      type: 'call:ended';
      callId: string;
      byUid: string;
      durationSec: number;
    }
  | {
      type: 'call:signal';
      callId: string;
      fromUid: string;
      signal:
        | { kind: 'offer'; sdp: RTCSessionDescriptionInit }
        | { kind: 'answer'; sdp: RTCSessionDescriptionInit }
        | { kind: 'ice'; candidate: RTCIceCandidateInit };
    }
  | {
      type: 'group-call:state';
      conversationId: string;
      call: ActiveGroupCallSummary | null;
    }
  | {
      type: 'group-call:ringing';
      call: ActiveGroupCallSummary;
      caller: CallPeerInfo;
    }
  | {
      type: 'group-call:signal';
      callId: string;
      conversationId: string;
      fromUid: string;
      signal:
        | { kind: 'offer'; sdp: RTCSessionDescriptionInit }
        | { kind: 'answer'; sdp: RTCSessionDescriptionInit }
        | { kind: 'ice'; candidate: RTCIceCandidateInit };
    }
  | {
      type: 'group-call:ended';
      callId: string;
      conversationId: string;
      durationSec: number;
    }
  | {
      type: 'group-call:error';
      conversationId: string;
      message: string;
    };
