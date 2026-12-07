import {
  Ban,
  Bot,
  Calendar,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Flag,
  Info,
  Link2,
  Loader2,
  MessageSquare,
  Phone,
  RotateCcw,
  Search,
  Shield,
  Trash2,
  UserPlus,
  Users,
  Video,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { api, ApiError } from '../lib/api';
import { formatConversationTime, formatRelativeLastSeen } from '../lib/format';
import {
  BOT_VOICE_OPTIONS,
  MAX_GROUP_MEMBERS,
  type ActiveGroupCallSummary,
  type BotVoiceName,
  type CallPeerInfo,
  type ConversationMember,
  type ConversationSummary,
  type DirectoryUser,
  type GroupInviteInfo,
  type ModerationLogEntry,
  type StatusGroup,
  type UserProfileDetail,
  type UserSelf,
} from '../types';
import { Avatar } from './Avatar';
import { isWallpaperDark, WallpaperBackdrop, WallpaperPicker } from './WallpaperBackdrop';

const BOT_PROMPT_PRESETS: ReadonlyArray<{ label: string; prompt: string }> = [
  {
    label: 'Friendly host',
    prompt:
      'Be a warm, welcoming group host. Greet newcomers briefly, summarize key takeaways when asked, and keep answers concise and helpful.',
  },
  {
    label: 'Strict topic mod',
    prompt:
      'Keep discussions focused on the group topic. Gently redirect off-topic chatter, flag promotional links or spam, and enforce respectful tone.',
  },
  {
    label: 'Q&A assistant',
    prompt:
      'Answer member questions directly with clear, accurate steps and bullet points when useful. Ask one brief clarifying question if a prompt is ambiguous.',
  },
  {
    label: 'Study buddy',
    prompt:
      'Act as an encouraging study partner. Explain concepts simply with examples, quiz members when asked, and avoid giving away spoilers before hints.',
  },
];

export type DrawerTarget =
  | { kind: 'conversation' }
  | { kind: 'user'; uid: string }
  | { kind: 'self' };

const MAX_AVATAR_BYTES = 4 * 1024 * 1024;
const ACCEPTED_AVATAR_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);

const REPORT_REASONS = [
  { value: 'spam', label: 'Spam or unwanted messages' },
  { value: 'harassment', label: 'Harassment or abusive behavior' },
  { value: 'inappropriate_media', label: 'Inappropriate or restricted media' },
  { value: 'scam', label: 'Scam, fraud, or phishing' },
  { value: 'impersonation', label: 'Impersonation' },
  { value: 'other', label: 'Other safety concern' },
] as const;

type ReportReason = (typeof REPORT_REASONS)[number]['value'];

interface InfoDrawerProps {
  target: DrawerTarget;
  token: string;
  currentUser: UserSelf;
  conversation: ConversationSummary | null;
  members: ConversationMember[];
  membersTotal: number;
  membersOnline: number;
  membersHasMore: boolean;
  membersLoading: boolean;
  memberSearch: string;
  onMemberSearchChange: (q: string) => void;
  onLoadMoreMembers: () => Promise<void>;
  directory: DirectoryUser[];
  refreshKey: number;
  onClose: () => void;
  onInspectUser: (uid: string) => void;
  onStartDm: (userId: string) => Promise<void>;
  onStartCall: (conversationId: string, peer: CallPeerInfo, video: boolean) => void;
  onCallUserDirect: (
    peer: {
      uid: string;
      userId: string;
      displayName: string;
      isBot: boolean;
    },
    video: boolean,
  ) => Promise<void>;
  activeGroupCall?: ActiveGroupCallSummary | null;
  onStartGroupCall?: (conversationId: string, video: boolean) => void;
  onJoinGroupCall?: (conversationId: string, video: boolean) => void;
  onUpdateProfile: (payload: {
    displayName?: string;
    bio?: string;
    wallpaper?: string;
  }) => Promise<void>;
  onUploadProfileWallpaper: (file: File) => Promise<void>;
  onUploadProfileAvatar?: (file: File) => Promise<void>;
  onDeleteProfileAvatar?: () => Promise<void>;
  onUploadBotAvatar?: (file: File) => Promise<void>;
  onDeleteBotAvatar?: () => Promise<void>;
  onUpdateConversation: (
    conversationId: string,
    payload: {
      name?: string;
      topic?: string;
      wallpaper?: string;
      botModerationEnabled?: boolean;
      botChatEnabled?: boolean;
      botPrompt?: string;
      botVoiceEnabled?: boolean;
      botVoiceName?: BotVoiceName;
      restrictedKeywords?: string;
    },
  ) => Promise<void>;
  onUploadConversationWallpaper: (conversationId: string, file: File) => Promise<void>;
  onUploadConversationAvatar: (conversationId: string, file: File) => Promise<void>;
  onRemoveConversationAvatar: (conversationId: string) => Promise<void>;
  onToggleBot: (conversationId: string, enabled: boolean) => Promise<void>;
  onAddMember: (conversationId: string, userId: string) => Promise<void>;
  onBlockUser: (uid: string) => Promise<void>;
  onUnblockUser: (uid: string) => Promise<void>;
  onReportUser: (payload: {
    reportedUid: string;
    reason: ReportReason;
    details: string;
    conversationId: string | null;
  }) => Promise<void>;
  userStatusGroup?: StatusGroup | null;
  conversationStatusGroup?: StatusGroup | null;
  onViewStatusGroup?: (group: StatusGroup) => void;
  onOpenStatusComposer?: (conversationId: string | null) => void;
}

function formatJoinedDate(ms: number): string {
  try {
    return new Date(ms).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return '';
  }
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below for restricted iframe permissions
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', 'true');
    area.style.position = 'fixed';
    area.style.left = '-9999px';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export function InfoDrawer({
  target,
  token,
  currentUser,
  conversation,
  members,
  membersTotal,
  membersOnline,
  membersHasMore,
  membersLoading,
  memberSearch,
  onMemberSearchChange,
  onLoadMoreMembers,
  directory,
  refreshKey,
  onClose,
  onInspectUser,
  onStartDm,
  onStartCall,
  onCallUserDirect,
  activeGroupCall,
  onStartGroupCall,
  onJoinGroupCall,
  onUpdateProfile,
  onUploadProfileWallpaper,
  onUploadProfileAvatar,
  onDeleteProfileAvatar,
  onUploadBotAvatar,
  onDeleteBotAvatar,
  onUpdateConversation,
  onUploadConversationWallpaper,
  onUploadConversationAvatar,
  onRemoveConversationAvatar,
  onToggleBot,
  onAddMember,
  onBlockUser,
  onUnblockUser,
  onReportUser,
  userStatusGroup,
  conversationStatusGroup,
  onViewStatusGroup,
  onOpenStatusComposer,
}: InfoDrawerProps) {
  // User profile fetch state
  const [profile, setProfile] = useState<UserProfileDetail | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);

  // Self profile edit state
  const [selfName, setSelfName] = useState(currentUser.displayName);
  const [selfBio, setSelfBio] = useState(currentUser.bio);
  const [selfWallpaper, setSelfWallpaper] = useState(currentUser.wallpaper || 'default');

  // Group edit state
  const [groupName, setGroupName] = useState(conversation?.name ?? '');
  const [groupTopic, setGroupTopic] = useState(conversation?.topic ?? '');
  const [restrictedKeywords, setRestrictedKeywords] = useState(
    conversation?.restrictedKeywords ?? '',
  );
  const [botPrompt, setBotPrompt] = useState(conversation?.botPrompt ?? '');
  const [botVoiceName, setBotVoiceName] = useState<BotVoiceName>(
    conversation?.botVoiceName ?? 'Kore',
  );
  const [addMemberHandle, setAddMemberHandle] = useState('');
  const [showModLogs, setShowModLogs] = useState(false);
  const [modLogs, setModLogs] = useState<ModerationLogEntry[]>([]);
  const [loadingModLogs, setLoadingModLogs] = useState(false);

  // Group, self, and admin-only bot avatar upload state
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [uploadingSelfAvatar, setUploadingSelfAvatar] = useState(false);
  const [uploadingBotAvatar, setUploadingBotAvatar] = useState(false);
  const groupAvatarInputRef = useRef<HTMLInputElement | null>(null);
  const selfAvatarInputRef = useRef<HTMLInputElement | null>(null);
  const botAvatarInputRef = useRef<HTMLInputElement | null>(null);

  // Shareable invite link state
  const [inviteInfo, setInviteInfo] = useState<GroupInviteInfo | null>(null);
  const [loadingInvite, setLoadingInvite] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [confirmResetInvite, setConfirmResetInvite] = useState(false);
  const [resettingInvite, setResettingInvite] = useState(false);

  // Block / report state
  const [confirmBlock, setConfirmBlock] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState<ReportReason>('harassment');
  const [reportDetails, setReportDetails] = useState('');
  const [reportSent, setReportSent] = useState(false);

  // Shared busy/feedback state
  const [saving, setSaving] = useState(false);
  const [uploadingWp, setUploadingWp] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // Sync self profile inputs
  useEffect(() => {
    setSelfName(currentUser.displayName);
    setSelfBio(currentUser.bio);
    setSelfWallpaper(currentUser.wallpaper || 'default');
  }, [currentUser.displayName, currentUser.bio, currentUser.wallpaper]);

  // Sync group inputs when conversation changes
  useEffect(() => {
    if (!conversation) return;
    setGroupName(conversation.name);
    setGroupTopic(conversation.topic);
    setRestrictedKeywords(conversation.restrictedKeywords ?? '');
    setBotPrompt(conversation.botPrompt ?? '');
    setBotVoiceName(conversation.botVoiceName ?? 'Kore');
  }, [
    conversation?.id,
    conversation?.name,
    conversation?.topic,
    conversation?.restrictedKeywords,
    conversation?.botPrompt,
    conversation?.botVoiceName,
  ]);

  // Reset transient feedback when switching targets
  useEffect(() => {
    setError('');
    setNotice('');
    setConfirmBlock(false);
    setConfirmResetInvite(false);
    setCopiedInvite(false);
    setReportOpen(false);
    setReportDetails('');
    setReportSent(false);
    setAddMemberHandle('');
  }, [target.kind, target.kind === 'user' ? target.uid : conversation?.id]);

  // Load user profile detail
  useEffect(() => {
    if (target.kind !== 'user') {
      setProfile(null);
      return;
    }
    let cancelled = false;
    setLoadingProfile(true);
    setError('');
    api
      .getUserProfile(token, target.uid)
      .then((res) => {
        if (!cancelled) setProfile(res.profile);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load profile.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingProfile(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, target, refreshKey]);

  // Load group invite link when viewing group details
  useEffect(() => {
    if (target.kind !== 'conversation' || !conversation || conversation.type === 'dm') {
      setInviteInfo(null);
      return;
    }
    let cancelled = false;
    setLoadingInvite(true);
    api
      .getConversationInvite(token, conversation.id)
      .then((res) => {
        if (!cancelled) setInviteInfo(res.invite);
      })
      .catch(() => {
        if (!cancelled) setInviteInfo(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingInvite(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, target.kind, conversation?.id, conversation?.type, refreshKey]);

  // Load moderation logs when expanded
  useEffect(() => {
    if (
      target.kind !== 'conversation' ||
      !conversation ||
      conversation.type === 'dm' ||
      !showModLogs
    ) {
      return;
    }
    let cancelled = false;
    setLoadingModLogs(true);
    api
      .getModerationLogs(token, conversation.id)
      .then((res) => {
        if (!cancelled) setModLogs(res.logs);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingModLogs(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, target.kind, conversation?.id, conversation?.type, showModLogs, refreshKey]);

  // Close drawer on Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  function flashNotice(msg: string) {
    setNotice(msg);
    setTimeout(() => setNotice((curr) => (curr === msg ? '' : curr)), 2600);
  }

  async function handleSaveSelf(e: FormEvent) {
    e.preventDefault();
    const cleanName = selfName.trim();
    if (!cleanName) {
      setError('Display name cannot be empty.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onUpdateProfile({
        displayName: cleanName,
        bio: selfBio.trim(),
        wallpaper: selfWallpaper,
      });
      flashNotice('Profile updated');
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSelfWallpaperSelect(presetId: string) {
    setSelfWallpaper(presetId);
    setError('');
    try {
      await onUpdateProfile({ wallpaper: presetId });
      flashNotice('Profile wallpaper saved');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save wallpaper.');
    }
  }

  async function handleSelfWallpaperUpload(file: File) {
    setUploadingWp(true);
    setError('');
    try {
      await onUploadProfileWallpaper(file);
      flashNotice('Custom wallpaper uploaded');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to upload wallpaper.');
    } finally {
      setUploadingWp(false);
    }
  }

  async function handleSelfAvatarPick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onUploadProfileAvatar) return;
    const baseMime = (file.type || '').split(';')[0].trim().toLowerCase();
    const lowerName = (file.name || '').toLowerCase();
    const validExt =
      lowerName.endsWith('.jpg') ||
      lowerName.endsWith('.jpeg') ||
      lowerName.endsWith('.png') ||
      lowerName.endsWith('.webp');
    if (!ACCEPTED_AVATAR_TYPES.has(baseMime) && !validExt) {
      setError('Profile photo must be JPEG, PNG, or WebP.');
      return;
    }
    if (file.size > MAX_AVATAR_BYTES) {
      setError('Profile photo must be 4 MB or smaller.');
      return;
    }
    setUploadingSelfAvatar(true);
    setError('');
    try {
      await onUploadProfileAvatar(file);
      flashNotice('Profile picture updated');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to upload profile picture.');
    } finally {
      setUploadingSelfAvatar(false);
    }
  }

  async function handleRemoveSelfAvatar() {
    if (!onDeleteProfileAvatar) return;
    setUploadingSelfAvatar(true);
    setError('');
    try {
      await onDeleteProfileAvatar();
      flashNotice('Profile picture removed');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove profile picture.');
    } finally {
      setUploadingSelfAvatar(false);
    }
  }

  async function handleBotAvatarPick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !currentUser.isAdmin || !onUploadBotAvatar) return;
    const baseMime = (file.type || '').split(';')[0].trim().toLowerCase();
    const lowerName = (file.name || '').toLowerCase();
    const validExt =
      lowerName.endsWith('.jpg') ||
      lowerName.endsWith('.jpeg') ||
      lowerName.endsWith('.png') ||
      lowerName.endsWith('.webp');
    if (!ACCEPTED_AVATAR_TYPES.has(baseMime) && !validExt) {
      setError("Mia's profile photo must be JPEG, PNG, or WebP.");
      return;
    }
    if (file.size > MAX_AVATAR_BYTES) {
      setError("Mia's profile photo must be 4 MB or smaller.");
      return;
    }
    setUploadingBotAvatar(true);
    setError('');
    try {
      await onUploadBotAvatar(file);
      flashNotice("Mia's profile picture updated");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update Mia's profile picture.");
    } finally {
      setUploadingBotAvatar(false);
    }
  }

  async function handleResetBotAvatar() {
    if (!currentUser.isAdmin || !onDeleteBotAvatar) return;
    setUploadingBotAvatar(true);
    setError('');
    try {
      await onDeleteBotAvatar();
      flashNotice("Mia's photo reset to default");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to reset Mia's profile picture.");
    } finally {
      setUploadingBotAvatar(false);
    }
  }

  async function handleConvWallpaperSelect(convId: string, presetId: string) {
    setError('');
    try {
      await onUpdateConversation(convId, { wallpaper: presetId });
      flashNotice('Wallpaper updated');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update wallpaper.');
    }
  }

  async function handleConvWallpaperUpload(convId: string, file: File) {
    setUploadingWp(true);
    setError('');
    try {
      await onUploadConversationWallpaper(convId, file);
      flashNotice('Custom wallpaper uploaded');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to upload wallpaper.');
    } finally {
      setUploadingWp(false);
    }
  }

  async function handleGroupAvatarPick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !conversation) return;
    const baseMime = (file.type || '').split(';')[0].trim().toLowerCase();
    if (!ACCEPTED_AVATAR_TYPES.has(baseMime)) {
      setError('Group photo must be JPEG, PNG, or WebP.');
      return;
    }
    if (file.size > MAX_AVATAR_BYTES) {
      setError('Group photo must be under 4 MB.');
      return;
    }
    setUploadingAvatar(true);
    setError('');
    try {
      await onUploadConversationAvatar(conversation.id, file);
      flashNotice('Group photo updated');
    } catch (err) {
      setError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Unable to upload group photo.',
      );
    } finally {
      setUploadingAvatar(false);
    }
  }

  async function handleRemoveGroupAvatar() {
    if (!conversation) return;
    setUploadingAvatar(true);
    setError('');
    try {
      await onRemoveConversationAvatar(conversation.id);
      flashNotice('Group photo removed');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove group photo.');
    } finally {
      setUploadingAvatar(false);
    }
  }

  async function handleCopyInviteLink() {
    if (!inviteInfo) return;
    const shareUrl = `${window.location.origin}/?invite=${inviteInfo.inviteCode}`;
    const ok = await copyTextToClipboard(shareUrl);
    if (ok) {
      setCopiedInvite(true);
      flashNotice('Invite link copied');
      setTimeout(() => setCopiedInvite(false), 2000);
    } else {
      setError('Unable to copy automatically — select the link and copy manually.');
    }
  }

  async function handleResetInviteLink() {
    if (!conversation) return;
    setResettingInvite(true);
    setError('');
    try {
      const res = await api.resetConversationInvite(token, conversation.id);
      setInviteInfo(res.invite);
      setConfirmResetInvite(false);
      setCopiedInvite(false);
      flashNotice('Invite link reset — old link revoked');
    } catch (err) {
      setError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Unable to reset invite link.',
      );
    } finally {
      setResettingInvite(false);
    }
  }

  async function handleSaveGroupDetails(e: FormEvent) {
    e.preventDefault();
    if (!conversation) return;
    const cleanName = groupName.trim();
    if (cleanName.length < 2) {
      setError('Group name must be at least 2 characters.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onUpdateConversation(conversation.id, {
        name: cleanName,
        topic: groupTopic.trim(),
      });
      flashNotice('Group details saved');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save details.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveKeywords(e: FormEvent) {
    e.preventDefault();
    if (!conversation) return;
    setSaving(true);
    setError('');
    try {
      await onUpdateConversation(conversation.id, {
        restrictedKeywords: restrictedKeywords.trim(),
      });
      flashNotice('Moderation rules saved');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save rules.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveBotPrompt(e: FormEvent) {
    e.preventDefault();
    if (!conversation) return;
    setSaving(true);
    setError('');
    try {
      await onUpdateConversation(conversation.id, {
        botPrompt: botPrompt.trim(),
      });
      flashNotice('Bot management prompt saved');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save prompt.');
    } finally {
      setSaving(false);
    }
  }

  async function handleChangeBotVoice(nextVoice: BotVoiceName) {
    if (!conversation) return;
    setBotVoiceName(nextVoice);
    setError('');
    try {
      await onUpdateConversation(conversation.id, { botVoiceName: nextVoice });
      flashNotice(`Bot voice set to ${nextVoice}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update voice persona.');
    }
  }

  async function handleAddMemberSubmit(e: FormEvent) {
    e.preventDefault();
    if (!conversation || !addMemberHandle.trim()) return;
    setSaving(true);
    setError('');
    try {
      await onAddMember(conversation.id, addMemberHandle.trim().replace(/^@+/, ''));
      setAddMemberHandle('');
      flashNotice('Member added');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add member.');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleBlock(targetProfile: UserProfileDetail) {
    setSaving(true);
    setError('');
    try {
      if (targetProfile.blockedByMe) {
        await onUnblockUser(targetProfile.uid);
        setProfile({ ...targetProfile, blockedByMe: false });
        flashNotice(`Unblocked @${targetProfile.userId}`);
      } else {
        await onBlockUser(targetProfile.uid);
        setProfile({ ...targetProfile, blockedByMe: true });
        setConfirmBlock(false);
        flashNotice(`Blocked @${targetProfile.userId}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update block status.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSubmitReport(e: FormEvent, targetProfile: UserProfileDetail) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await onReportUser({
        reportedUid: targetProfile.uid,
        reason: reportReason,
        details: reportDetails.trim(),
        conversationId: conversation?.id ?? null,
      });
      setReportSent(true);
      setReportOpen(false);
      setReportDetails('');
      flashNotice('Report submitted to admins');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit report.');
    } finally {
      setSaving(false);
    }
  }

  const headerLabel =
    target.kind === 'self'
      ? 'Your profile'
      : target.kind === 'user'
        ? 'Profile'
        : 'Group details';

  const isGroupAdminMember = members.some(
    (m) => m.uid === currentUser.uid && (m.isGroupAdmin || m.role === 'admin'),
  );
  const canManageGroup =
    conversation !== null &&
    conversation.type !== 'dm' &&
    (currentUser.isAdmin || conversation.createdBy === currentUser.uid || isGroupAdminMember);

  const memberUidSet = new Set(members.map((m) => m.uid));
  const invitableUsers = directory.filter((u) => !memberUidSet.has(u.uid) && !u.isBot);
  const maxMembers = conversation?.maxMembers || MAX_GROUP_MEMBERS;
  const shareUrl = inviteInfo ? `${window.location.origin}/?invite=${inviteInfo.inviteCode}` : '';

  const content = (
    <aside className="w-full max-w-[348px] lg:w-[328px] shrink-0 flex flex-col bg-surface border-l border-hairline h-full shadow-lg lg:shadow-none">
      <input
        ref={groupAvatarInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
        onChange={(e) => void handleGroupAvatarPick(e)}
        className="hidden"
      />

      {/* Header */}
      <div className="h-16 px-4 border-b border-hairline flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Info className="w-4 h-4 text-brand shrink-0" />
          <h2 className="font-display text-sm font-bold text-ink truncate">{headerLabel}</h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close details panel"
          className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-muted hover:bg-canvas hover:text-ink transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Feedback strip */}
      {(error || notice) && (
        <div className="px-4 pt-3 shrink-0">
          {error ? (
            <div className="px-3 py-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          ) : (
            <div className="px-3 py-2 rounded-lg bg-brand-tint border border-brand-border text-xs text-brand-deep flex items-center gap-1.5">
              <Check className="w-3.5 h-3.5 shrink-0" />
              <span>{notice}</span>
            </div>
          )}
        </div>
      )}

      {/* Scrollable body */}
      <div className="flex-1 overflow-y-auto scroll-quiet">
        {/* ---------- SELF PROFILE MODE ---------- */}
        {target.kind === 'self' && (
          <div>
            <div className="relative h-28 overflow-hidden border-b border-hairline">
              <WallpaperBackdrop wallpaper={selfWallpaper} token={token} variant="banner" />
            </div>
            <input
              ref={selfAvatarInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
              onChange={(e) => void handleSelfAvatarPick(e)}
              className="hidden"
            />
            <div className="px-5 -mt-8 relative z-10 flex flex-col items-center text-center">
              <div className="relative p-1 rounded-full bg-surface shadow-xs">
                <Avatar
                  seed={currentUser.uid}
                  label={currentUser.displayName}
                  size="lg"
                  avatarFile={currentUser.avatarFile}
                  token={token}
                  online
                />
                {onUploadProfileAvatar && (
                  <button
                    type="button"
                    disabled={uploadingSelfAvatar}
                    onClick={() => selfAvatarInputRef.current?.click()}
                    aria-label="Upload profile picture from gallery"
                    title="Change profile picture"
                    className="absolute bottom-0.5 right-0.5 w-6 h-6 rounded-full bg-brand hover:bg-brand-strong text-white ring-2 ring-surface flex items-center justify-center transition-colors disabled:opacity-60"
                  >
                    {uploadingSelfAvatar ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Camera className="w-3 h-3" />
                    )}
                  </button>
                )}
              </div>
              {onUploadProfileAvatar && (
                <div className="mt-2 flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={uploadingSelfAvatar}
                    onClick={() => selfAvatarInputRef.current?.click()}
                    className="h-7 px-2.5 rounded-md border border-hairline-strong bg-surface hover:bg-surface-muted text-[11px] font-medium text-ink transition-colors disabled:opacity-55"
                  >
                    {currentUser.avatarFile ? 'Change photo' : 'Upload photo'}
                  </button>
                  {currentUser.avatarFile && onDeleteProfileAvatar && (
                    <button
                      type="button"
                      disabled={uploadingSelfAvatar}
                      onClick={() => void handleRemoveSelfAvatar()}
                      className="h-7 px-2 rounded-md border border-hairline-strong bg-surface hover:bg-rose-50 dark:hover:bg-rose-950/40 text-[11px] font-medium text-ink-secondary hover:text-rose-700 dark:hover:text-rose-300 transition-colors disabled:opacity-55"
                    >
                      Remove
                    </button>
                  )}
                </div>
              )}
              <h3 className="mt-2 font-display text-base font-bold text-ink">
                {currentUser.displayName}
              </h3>
              <p className="text-xs text-ink-muted">
                <span className="font-mono">@{currentUser.userId}</span>
                {currentUser.isAdmin ? ' · Admin' : ''}
              </p>
            </div>

            <form onSubmit={(e) => void handleSaveSelf(e)} className="p-5 space-y-4">
              <div>
                <label htmlFor="self-name" className="block text-xs font-medium text-ink-secondary">
                  Display name
                </label>
                <input
                  id="self-name"
                  type="text"
                  maxLength={40}
                  value={selfName}
                  onChange={(e) => setSelfName(e.target.value)}
                  className="mt-1 w-full h-9 px-3 rounded-lg bg-surface-muted border border-hairline-strong text-sm text-ink focus:outline-none focus:bg-surface focus:border-brand"
                />
              </div>

              <div>
                <div className="flex items-baseline justify-between">
                  <label
                    htmlFor="self-bio"
                    className="block text-xs font-medium text-ink-secondary"
                  >
                    Description / Bio
                  </label>
                  <span className="text-[11px] font-mono text-ink-muted tabular-nums">
                    {selfBio.length}/240
                  </span>
                </div>
                <textarea
                  id="self-bio"
                  rows={3}
                  maxLength={240}
                  value={selfBio}
                  onChange={(e) => setSelfBio(e.target.value)}
                  placeholder="Share a short description about yourself..."
                  className="mt-1 w-full p-2.5 rounded-lg bg-surface-muted border border-hairline-strong text-sm text-ink placeholder:text-ink-muted resize-none focus:outline-none focus:bg-surface focus:border-brand"
                />
              </div>

              <button
                type="submit"
                disabled={saving}
                className="w-full h-9 rounded-lg bg-brand hover:bg-brand-strong disabled:opacity-50 text-white text-xs font-medium transition-colors"
              >
                {saving ? 'Saving...' : 'Save profile details'}
              </button>
            </form>

            <div className="px-5 pb-6 pt-4 border-t border-hairline-subtle">
              <div className="text-xs font-medium text-ink mb-1">Profile wallpaper</div>
              <p className="text-[11px] text-ink-muted mb-3">
                Displayed as the background banner when members view your profile.
              </p>
              <WallpaperPicker
                compact
                value={selfWallpaper}
                token={token}
                uploading={uploadingWp}
                onSelect={(id) => void handleSelfWallpaperSelect(id)}
                onUploadFile={(file) => void handleSelfWallpaperUpload(file)}
              />
            </div>
          </div>
        )}

        {/* ---------- USER PROFILE MODE ---------- */}
        {target.kind === 'user' && (
          <div>
            {loadingProfile ? (
              <div className="py-16 flex flex-col items-center justify-center gap-2 text-xs text-ink-muted">
                <Loader2 className="w-5 h-5 animate-spin text-brand" />
                <span>Loading profile...</span>
              </div>
            ) : !profile ? (
              <div className="p-6 text-center text-sm text-ink-muted">
                Profile details unavailable.
              </div>
            ) : (
              <div>
                <div className="relative h-28 overflow-hidden border-b border-hairline">
                  <WallpaperBackdrop wallpaper={profile.wallpaper} token={token} variant="banner" />
                  {profile.isBot && (
                    <div
                      className={`absolute bottom-2 right-2.5 text-[10px] font-medium px-2 py-0.5 rounded ${
                        isWallpaperDark(profile.wallpaper)
                          ? 'bg-black/45 text-white/90'
                          : 'bg-surface/85 text-brand-deep'
                      }`}
                    >
                      AI Assistant · EN / മലയാളം
                    </div>
                  )}
                </div>

                {profile.isBot && currentUser.isAdmin && onUploadBotAvatar && (
                  <input
                    ref={botAvatarInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                    onChange={(e) => void handleBotAvatarPick(e)}
                    className="hidden"
                  />
                )}

                <div className="px-5 -mt-8 relative z-10 flex flex-col items-center text-center pb-5 border-b border-hairline-subtle">
                  <div className="relative p-1 rounded-full bg-surface shadow-xs">
                    <Avatar
                      seed={profile.uid}
                      label={profile.displayName}
                      size="lg"
                      kind={profile.isBot ? 'bot' : 'user'}
                      avatarFile={profile.avatarFile}
                      token={token}
                      online={profile.online && !profile.blockedByMe && !profile.blockedMe}
                    />
                    {profile.isBot && currentUser.isAdmin && onUploadBotAvatar && (
                      <button
                        type="button"
                        disabled={uploadingBotAvatar}
                        onClick={() => botAvatarInputRef.current?.click()}
                        aria-label="Change Mia's profile picture (admin only)"
                        title="Change Mia's profile picture (admin only)"
                        className="absolute bottom-0.5 right-0.5 w-6 h-6 rounded-full bg-brand hover:bg-brand-strong text-white ring-2 ring-surface flex items-center justify-center transition-colors disabled:opacity-60"
                      >
                        {uploadingBotAvatar ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Camera className="w-3 h-3" />
                        )}
                      </button>
                    )}
                  </div>
                  {profile.isBot && currentUser.isAdmin && onUploadBotAvatar && (
                    <div className="mt-2 flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={uploadingBotAvatar}
                        onClick={() => botAvatarInputRef.current?.click()}
                        className="h-7 px-2.5 rounded-md border border-hairline-strong bg-surface hover:bg-surface-muted text-[11px] font-medium text-ink transition-colors disabled:opacity-55"
                      >
                        {uploadingBotAvatar ? 'Uploading...' : 'Change photo'}
                      </button>
                      {profile.avatarFile && onDeleteBotAvatar && (
                        <button
                          type="button"
                          disabled={uploadingBotAvatar}
                          onClick={() => void handleResetBotAvatar()}
                          className="h-7 px-2 rounded-md border border-hairline-strong bg-surface hover:bg-rose-50 dark:hover:bg-rose-950/40 text-[11px] font-medium text-ink-secondary hover:text-rose-700 dark:hover:text-rose-300 transition-colors disabled:opacity-55"
                        >
                          Reset default
                        </button>
                      )}
                    </div>
                  )}
                  <h3 className="mt-2 font-display text-base font-bold text-ink">
                    {profile.displayName}
                  </h3>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    <span className="font-mono">@{profile.userId}</span>
                    {profile.isBot ? ' · AI Bot · English & മലയാളം' : profile.isAdmin ? ' · Admin' : ''}
                    {' · '}
                    {profile.blockedByMe
                      ? 'Blocked'
                      : profile.online
                        ? 'Online'
                        : formatRelativeLastSeen(profile.lastSeenAt)}
                  </p>

                  {profile.uid !== currentUser.uid && (
                    <div className="mt-4 flex items-center gap-1.5 w-full justify-center">
                      <button
                        type="button"
                        disabled={profile.blockedByMe || profile.blockedMe}
                        onClick={() => void onStartDm(profile.userId)}
                        className="h-9 px-3 rounded-lg bg-brand hover:bg-brand-strong disabled:opacity-45 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        Message
                      </button>
                      {!profile.isBot && (
                        <>
                          <button
                            type="button"
                            disabled={profile.blockedByMe || profile.blockedMe}
                            onClick={() => {
                              if (
                                conversation &&
                                conversation.type === 'dm' &&
                                conversation.peer?.uid === profile.uid
                              ) {
                                onStartCall(
                                  conversation.id,
                                  {
                                    uid: profile.uid,
                                    userId: profile.userId,
                                    displayName: profile.displayName,
                                    isBot: false,
                                  },
                                  false,
                                );
                              } else {
                                void onCallUserDirect(
                                  {
                                    uid: profile.uid,
                                    userId: profile.userId,
                                    displayName: profile.displayName,
                                    isBot: false,
                                  },
                                  false,
                                );
                              }
                            }}
                            className="h-9 px-3 rounded-lg border border-hairline-strong bg-surface hover:bg-brand-tint hover:border-brand-border disabled:opacity-45 text-xs font-medium text-brand-deep inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                          >
                            <Phone className="w-3.5 h-3.5" />
                            Audio
                          </button>
                          <button
                            type="button"
                            disabled={profile.blockedByMe || profile.blockedMe}
                            onClick={() => {
                              if (
                                conversation &&
                                conversation.type === 'dm' &&
                                conversation.peer?.uid === profile.uid
                              ) {
                                onStartCall(
                                  conversation.id,
                                  {
                                    uid: profile.uid,
                                    userId: profile.userId,
                                    displayName: profile.displayName,
                                    isBot: false,
                                  },
                                  true,
                                );
                              } else {
                                void onCallUserDirect(
                                  {
                                    uid: profile.uid,
                                    userId: profile.userId,
                                    displayName: profile.displayName,
                                    isBot: false,
                                  },
                                  true,
                                );
                              }
                            }}
                            className="h-9 px-3 rounded-lg border border-hairline-strong bg-surface hover:bg-brand-tint hover:border-brand-border disabled:opacity-45 text-xs font-medium text-brand-deep inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                          >
                            <Video className="w-3.5 h-3.5" />
                            Video
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>

                {/* Active profile status story */}
                {userStatusGroup && onViewStatusGroup && (
                  <div className="px-5 py-3.5 border-b border-hairline-subtle flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar
                        seed={profile.uid}
                        label={profile.displayName}
                        size="sm"
                        kind={profile.isBot ? 'bot' : 'user'}
                        avatarFile={profile.avatarFile}
                        token={token}
                        storyRing={userStatusGroup.hasUnseen ? 'unseen' : 'seen'}
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-ink">Active status</div>
                        <div className="text-[11px] text-ink-muted tabular-nums">
                          {userStatusGroup.totalCount}{' '}
                          {userStatusGroup.totalCount === 1 ? 'update' : 'updates'} ·{' '}
                          {formatConversationTime(userStatusGroup.latestAt)}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onViewStatusGroup(userStatusGroup)}
                      className="h-8 px-3 rounded-lg bg-brand-tint hover:bg-brand-tint-hover text-brand-deep text-xs font-medium transition-colors whitespace-nowrap shrink-0"
                    >
                      View
                    </button>
                  </div>
                )}

                {/* About & Metadata */}
                <div className="p-5 space-y-4 border-b border-hairline-subtle">
                  <div>
                    <div className="text-xs font-medium text-ink-muted">About</div>
                    <p className="mt-1 text-sm text-ink leading-relaxed whitespace-pre-wrap">
                      {profile.bio ? profile.bio : 'No description added yet.'}
                    </p>
                  </div>

                  <div className="space-y-2 text-xs text-ink-secondary pt-1">
                    <div className="flex items-center gap-2">
                      <Calendar className="w-3.5 h-3.5 text-ink-muted shrink-0" />
                      <span>Joined {formatJoinedDate(profile.createdAt)}</span>
                    </div>
                    {profile.uid !== currentUser.uid && (
                      <div className="flex items-center gap-2">
                        <Users className="w-3.5 h-3.5 text-ink-muted shrink-0" />
                        <span className="tabular-nums">
                          {profile.mutualGroupsCount}{' '}
                          {profile.mutualGroupsCount === 1 ? 'mutual group' : 'mutual groups'}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* AI Bot controls for personal chats (both Echo Bot DM and human-to-human DMs) */}
                {conversation &&
                  conversation.type === 'dm' &&
                  conversation.peer?.uid === profile.uid && (
                    <div className="p-5 border-b border-hairline-subtle space-y-3.5">
                      <div className="flex items-center gap-2 text-xs font-medium text-ink">
                        <Bot className="w-3.5 h-3.5 text-brand" />
                        <span>AI bot in this chat</span>
                      </div>

                      <div className="flex items-center justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <div className="font-medium text-ink">Bot interaction</div>
                          <div className="text-[11px] text-ink-muted">
                            {profile.isBot
                              ? 'Reply automatically to your text and voice messages'
                              : 'Actively join this chat with inline text and voice replies'}
                          </div>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={conversation.botChatEnabled}
                          disabled={saving}
                          onClick={() =>
                            void onUpdateConversation(conversation.id, {
                              botChatEnabled: !conversation.botChatEnabled,
                            })
                          }
                          className={`w-10 h-6 rounded-full transition-colors p-0.5 shrink-0 disabled:opacity-45 ${
                            conversation.botChatEnabled ? 'bg-brand' : 'bg-hairline-strong'
                          }`}
                        >
                          <span
                            className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                              conversation.botChatEnabled ? 'translate-x-4' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </div>

                      <div className="flex items-center justify-between gap-3 text-xs pt-2 border-t border-hairline-subtle">
                        <div className="min-w-0">
                          <div className="font-medium text-ink">Inline voice responses</div>
                          <div className="text-[11px] text-ink-muted">
                            Post spoken audio replies with transcripts in this thread
                          </div>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={conversation.botVoiceEnabled && conversation.botChatEnabled}
                          disabled={saving || !conversation.botChatEnabled}
                          onClick={() =>
                            void onUpdateConversation(conversation.id, {
                              botVoiceEnabled: !conversation.botVoiceEnabled,
                            })
                          }
                          className={`w-10 h-6 rounded-full transition-colors p-0.5 shrink-0 disabled:opacity-45 ${
                            conversation.botVoiceEnabled && conversation.botChatEnabled
                              ? 'bg-brand'
                              : 'bg-hairline-strong'
                          }`}
                        >
                          <span
                            className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                              conversation.botVoiceEnabled && conversation.botChatEnabled
                                ? 'translate-x-4'
                                : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </div>

                      {conversation.botChatEnabled && conversation.botVoiceEnabled && (
                        <div>
                          <label
                            htmlFor="dm-bot-voice"
                            className="block text-[11px] font-medium text-ink-secondary mb-1"
                          >
                            Voice persona
                          </label>
                          <select
                            id="dm-bot-voice"
                            value={botVoiceName}
                            onChange={(e) =>
                              void handleChangeBotVoice(e.target.value as BotVoiceName)
                            }
                            className="w-full h-9 px-2.5 rounded-lg bg-surface-muted border border-hairline-strong text-xs text-ink focus:outline-none focus:bg-surface focus:border-brand"
                          >
                            {BOT_VOICE_OPTIONS.map((v) => (
                              <option key={v.value} value={v.value}>
                                {v.label} — {v.description}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      {conversation.botChatEnabled && (
                        <form
                          onSubmit={(e) => void handleSaveBotPrompt(e)}
                          className="pt-2 border-t border-hairline-subtle space-y-2"
                        >
                          <div className="flex items-baseline justify-between gap-2">
                            <label
                              htmlFor="dm-bot-prompt"
                              className="text-[11px] font-medium text-ink-secondary"
                            >
                              Custom bot instructions
                            </label>
                            <span className="text-[10px] font-mono tabular-nums text-ink-muted">
                              {botPrompt.length}/1000
                            </span>
                          </div>
                          <textarea
                            id="dm-bot-prompt"
                            rows={2}
                            maxLength={1000}
                            value={botPrompt}
                            onChange={(e) => setBotPrompt(e.target.value)}
                            placeholder="Optional tone or topic instructions for Mia (English & Malayalam only)..."
                            className="w-full p-2.5 rounded-lg bg-surface-muted border border-hairline-strong text-xs text-ink placeholder:text-ink-muted resize-none focus:outline-none focus:bg-surface focus:border-brand"
                          />
                          <div className="flex items-center justify-end gap-2">
                            {botPrompt && (
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => setBotPrompt('')}
                                className="h-7 px-2 rounded-md text-[11px] text-ink-muted hover:text-ink"
                              >
                                Clear
                              </button>
                            )}
                            <button
                              type="submit"
                              disabled={
                                saving || botPrompt.trim() === (conversation.botPrompt ?? '')
                              }
                              className="h-7 px-3 rounded-md bg-brand hover:bg-brand-strong disabled:opacity-45 text-white text-[11px] font-medium transition-colors"
                            >
                              Save prompt
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  )}

                {/* Chat wallpaper customization if viewing active DM peer */}
                {conversation &&
                  conversation.type === 'dm' &&
                  conversation.peer?.uid === profile.uid && (
                    <div className="p-5 border-b border-hairline-subtle">
                      <div className="text-xs font-medium text-ink mb-1">
                        Chat background wallpaper
                      </div>
                      <p className="text-[11px] text-ink-muted mb-3">
                        Customize the background behind this direct message thread.
                      </p>
                      <WallpaperPicker
                        compact
                        value={conversation.wallpaper || 'default'}
                        token={token}
                        uploading={uploadingWp}
                        onSelect={(id) => void handleConvWallpaperSelect(conversation.id, id)}
                        onUploadFile={(file) =>
                          void handleConvWallpaperUpload(conversation.id, file)
                        }
                      />
                    </div>
                  )}

                {/* Safety: Block & Report */}
                {profile.uid !== currentUser.uid && !profile.isBot && (
                  <div className="p-5 space-y-2.5">
                    <div className="text-xs font-medium text-ink-muted mb-1">Safety & privacy</div>

                    {confirmBlock ? (
                      <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 space-y-2.5">
                        <p className="text-xs text-rose-800 dark:text-rose-200 leading-relaxed">
                          Block <span className="font-mono">@{profile.userId}</span>? They will not
                          be able to send you direct messages or start video calls, and their group
                          messages will be collapsed.
                        </p>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleToggleBlock(profile)}
                            className="h-8 px-3 rounded-md bg-rose-700 hover:bg-rose-800 text-white text-xs font-medium"
                          >
                            {saving ? 'Blocking...' : 'Confirm block'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmBlock(false)}
                            className="h-8 px-3 rounded-md bg-surface border border-hairline-strong text-xs text-ink-secondary"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => {
                          if (profile.blockedByMe) {
                            void handleToggleBlock(profile);
                          } else {
                            setConfirmBlock(true);
                          }
                        }}
                        className={`w-full h-9 px-3 rounded-lg border text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors ${
                          profile.blockedByMe
                            ? 'border-hairline-strong bg-surface hover:bg-canvas text-ink'
                            : 'border-rose-300 dark:border-rose-900 bg-surface hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        <Ban className="w-3.5 h-3.5" />
                        <span>
                          {profile.blockedByMe
                            ? `Unblock @${profile.userId}`
                            : `Block @${profile.userId}`}
                        </span>
                      </button>
                    )}

                    {reportSent ? (
                      <div className="px-3 py-2 rounded-lg bg-canvas text-xs text-ink-secondary flex items-center gap-2">
                        <Check className="w-3.5 h-3.5 text-brand shrink-0" />
                        <span>Report submitted for admin review.</span>
                      </div>
                    ) : reportOpen ? (
                      <form
                        onSubmit={(e) => void handleSubmitReport(e, profile)}
                        className="p-3 rounded-lg bg-surface-muted border border-hairline space-y-2.5"
                      >
                        <div className="text-xs font-medium text-ink">
                          Report @{profile.userId}
                        </div>
                        <select
                          value={reportReason}
                          onChange={(e) => setReportReason(e.target.value as ReportReason)}
                          aria-label="Report reason"
                          className="w-full h-9 px-2.5 rounded-lg bg-surface border border-hairline-strong text-xs text-ink focus:outline-none focus:border-brand"
                        >
                          {REPORT_REASONS.map((r) => (
                            <option key={r.value} value={r.value}>
                              {r.label}
                            </option>
                          ))}
                        </select>
                        <textarea
                          rows={3}
                          maxLength={600}
                          value={reportDetails}
                          onChange={(e) => setReportDetails(e.target.value)}
                          placeholder="Add context or examples for admins (optional)..."
                          className="w-full p-2.5 rounded-lg bg-surface border border-hairline-strong text-xs text-ink placeholder:text-ink-muted resize-none focus:outline-none focus:border-brand"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="submit"
                            disabled={saving}
                            className="h-8 px-3 rounded-md bg-rose-700 hover:bg-rose-800 disabled:opacity-50 text-white text-xs font-medium"
                          >
                            {saving ? 'Submitting...' : 'Submit report'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setReportOpen(false)}
                            className="h-8 px-3 rounded-md bg-surface border border-hairline-strong text-xs text-ink-secondary"
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setReportOpen(true)}
                        className="w-full h-9 px-3 rounded-lg border border-hairline-strong bg-surface hover:bg-surface-muted text-xs font-medium text-ink-secondary hover:text-ink inline-flex items-center justify-center gap-2 transition-colors"
                      >
                        <Flag className="w-3.5 h-3.5" />
                        <span>Report @{profile.userId}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ---------- GROUP DETAILS MODE ---------- */}
        {target.kind === 'conversation' && conversation && conversation.type !== 'dm' && (
          <div>
            <div className="relative h-24 overflow-hidden border-b border-hairline">
              <WallpaperBackdrop
                wallpaper={conversation.wallpaper}
                token={token}
                variant="banner"
              />
            </div>

            <div className="px-5 -mt-9 relative z-10 flex flex-col items-center text-center pb-5 border-b border-hairline-subtle">
              <div className="relative">
                <div className="p-1 rounded-full bg-surface shadow-xs">
                  <Avatar
                    seed={conversation.id}
                    label={conversation.name}
                    size="xl"
                    kind="group"
                    avatarFile={conversation.avatarFile}
                    token={token}
                  />
                </div>
                {canManageGroup && (
                  <button
                    type="button"
                    disabled={uploadingAvatar}
                    onClick={() => groupAvatarInputRef.current?.click()}
                    title="Change group photo"
                    aria-label="Change group photo"
                    className="absolute bottom-0.5 right-0.5 w-7 h-7 rounded-full bg-brand hover:bg-brand-strong disabled:opacity-55 text-white flex items-center justify-center ring-2 ring-surface shadow-xs transition-colors"
                  >
                    {uploadingAvatar ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Camera className="w-3.5 h-3.5" />
                    )}
                  </button>
                )}
              </div>

              <h3 className="mt-2 font-display text-base font-bold text-ink">
                {conversation.name}
              </h3>
              <p className="mt-0.5 text-xs text-ink-muted tabular-nums">
                {conversation.memberCount.toLocaleString()} / {maxMembers.toLocaleString()} members
                {membersOnline > 0 ? ` · ${membersOnline.toLocaleString()} online` : ''}
                {conversation.botModerationEnabled && conversation.hasBot
                  ? ' · AI moderated'
                  : ''}
              </p>

              {/* Direct group audio & video calls */}
              {(onStartGroupCall || onJoinGroupCall) && (
                <div className="mt-3.5 flex items-center justify-center gap-2 w-full">
                  <button
                    type="button"
                    onClick={() => {
                      if (activeGroupCall && onJoinGroupCall) {
                        onJoinGroupCall(conversation.id, false);
                      } else if (onStartGroupCall) {
                        onStartGroupCall(conversation.id, false);
                      }
                    }}
                    className="flex-1 h-9 px-3 rounded-lg border border-hairline-strong bg-surface hover:bg-brand-tint hover:border-brand-border text-brand-deep text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <Phone className="w-3.5 h-3.5" />
                    {activeGroupCall && !activeGroupCall.video ? 'Join voice' : 'Voice call'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (activeGroupCall && onJoinGroupCall) {
                        onJoinGroupCall(conversation.id, true);
                      } else if (onStartGroupCall) {
                        onStartGroupCall(conversation.id, true);
                      }
                    }}
                    className="flex-1 h-9 px-3 rounded-lg bg-brand hover:bg-brand-strong text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <Video className="w-3.5 h-3.5" />
                    {activeGroupCall && activeGroupCall.video ? 'Join video' : 'Video call'}
                  </button>
                </div>
              )}

              {activeGroupCall && (
                <p className="mt-2 text-[11px] font-medium text-brand-deep tabular-nums">
                  Live {activeGroupCall.video ? 'video' : 'voice'} call ·{' '}
                  {activeGroupCall.participants.length} in call
                </p>
              )}

              {canManageGroup && (
                <div className="mt-2.5 flex items-center justify-center gap-3 text-[11px]">
                  <button
                    type="button"
                    disabled={uploadingAvatar}
                    onClick={() => groupAvatarInputRef.current?.click()}
                    className="font-medium text-brand-deep hover:underline disabled:opacity-50"
                  >
                    {conversation.avatarFile ? 'Change photo' : 'Upload photo'}
                  </button>
                  {conversation.avatarFile && (
                    <>
                      <span aria-hidden="true" className="text-hairline-strong">
                        ·
                      </span>
                      <button
                        type="button"
                        disabled={uploadingAvatar}
                        onClick={() => void handleRemoveGroupAvatar()}
                        className="font-medium text-rose-700 dark:text-rose-300 hover:underline disabled:opacity-50 inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3 h-3" />
                        Remove photo
                      </button>
                    </>
                  )}
                </div>
              )}

              {!canManageGroup && conversation.topic && (
                <p className="mt-2 text-xs text-ink-secondary leading-relaxed">
                  {conversation.topic}
                </p>
              )}
            </div>

            {/* Group status stories */}
            {onOpenStatusComposer && (
              <div className="p-5 space-y-2.5 border-b border-hairline-subtle">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-medium text-ink">
                    <Camera className="w-3.5 h-3.5 text-brand shrink-0" />
                    <span>Group status</span>
                  </div>
                  <span className="text-[11px] text-ink-muted tabular-nums">
                    {conversationStatusGroup
                      ? `${conversationStatusGroup.totalCount} active · 24h`
                      : '24h stories'}
                  </span>
                </div>
                <p className="text-[11px] text-ink-muted leading-relaxed">
                  {conversationStatusGroup
                    ? `Latest update ${formatConversationTime(conversationStatusGroup.latestAt)}. Only room members can view.`
                    : 'Share a photo or video status visible to everyone in this group for 24 hours.'}
                </p>
                <div className="flex items-center gap-2 pt-0.5">
                  {conversationStatusGroup && onViewStatusGroup && (
                    <button
                      type="button"
                      onClick={() => onViewStatusGroup(conversationStatusGroup)}
                      className="flex-1 h-9 px-3 rounded-lg bg-brand-tint hover:bg-brand-tint-hover text-brand-deep text-xs font-medium transition-colors whitespace-nowrap"
                    >
                      View status ({conversationStatusGroup.totalCount})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onOpenStatusComposer(conversation.id)}
                    className={`${
                      conversationStatusGroup ? 'flex-1' : 'w-full'
                    } h-9 px-3 rounded-lg border border-hairline-strong bg-surface hover:bg-canvas text-ink text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap`}
                  >
                    <Camera className="w-3.5 h-3.5 text-brand" />
                    <span>Post status</span>
                  </button>
                </div>
              </div>
            )}

            {/* Shareable Group Invite Link */}
            <div className="p-5 space-y-2.5 border-b border-hairline-subtle">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-medium text-ink">
                  <Link2 className="w-3.5 h-3.5 text-brand shrink-0" />
                  <span>Invite link</span>
                </div>
                <span className="text-[11px] text-ink-muted tabular-nums">
                  Up to {maxMembers.toLocaleString()}
                </span>
              </div>

              {loadingInvite ? (
                <div className="h-9 rounded-lg bg-surface-muted border border-hairline animate-pulse" />
              ) : inviteInfo ? (
                <>
                  <p className="text-[11px] text-ink-muted leading-relaxed">
                    Anyone signed in with this link can preview and join this group.
                  </p>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      readOnly
                      value={shareUrl}
                      aria-label="Shareable invite link"
                      onFocus={(e) => e.currentTarget.select()}
                      className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-surface-muted border border-hairline-strong font-mono text-[11px] text-ink-secondary focus:outline-none focus:border-brand"
                    />
                    <button
                      type="button"
                      onClick={() => void handleCopyInviteLink()}
                      className="h-8 px-2.5 rounded-lg bg-brand hover:bg-brand-strong text-white text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                    >
                      {copiedInvite ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          Copy
                        </>
                      )}
                    </button>
                  </div>

                  {canManageGroup && (
                    <div className="pt-1">
                      {confirmResetInvite ? (
                        <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-900 space-y-2">
                          <p className="text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                            Generate a new link? The current invite link will stop working
                            immediately.
                          </p>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={resettingInvite}
                              onClick={() => void handleResetInviteLink()}
                              className="h-7 px-2.5 rounded-md bg-brand hover:bg-brand-strong disabled:opacity-50 text-white text-[11px] font-medium"
                            >
                              {resettingInvite ? 'Resetting...' : 'Confirm reset'}
                            </button>
                            <button
                              type="button"
                              disabled={resettingInvite}
                              onClick={() => setConfirmResetInvite(false)}
                              className="h-7 px-2.5 rounded-md border border-hairline-strong bg-surface text-[11px] text-ink-secondary"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-ink-muted tabular-nums">
                            {inviteInfo.updatedAt
                              ? `Updated ${formatConversationTime(inviteInfo.updatedAt)}`
                              : 'Active link'}
                          </span>
                          <button
                            type="button"
                            onClick={() => setConfirmResetInvite(true)}
                            className="inline-flex items-center gap-1 font-medium text-ink-secondary hover:text-ink transition-colors whitespace-nowrap"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Reset link
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <div className="space-y-2">
                  <p className="text-[11px] text-ink-muted">
                    No invite link has been generated yet.
                  </p>
                  {canManageGroup && (
                    <button
                      type="button"
                      disabled={resettingInvite}
                      onClick={() => void handleResetInviteLink()}
                      className="h-8 px-3 rounded-lg border border-hairline-strong bg-surface hover:bg-canvas text-xs font-medium text-ink inline-flex items-center gap-1.5"
                    >
                      <Link2 className="w-3.5 h-3.5 text-brand" />
                      {resettingInvite ? 'Creating...' : 'Create invite link'}
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Editable group name & description */}
            {canManageGroup && (
              <form
                onSubmit={(e) => void handleSaveGroupDetails(e)}
                className="p-5 space-y-3 border-b border-hairline-subtle"
              >
                <div className="text-xs font-medium text-ink">Group information</div>
                <input
                  type="text"
                  minLength={2}
                  maxLength={48}
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  aria-label="Group name"
                  className="w-full h-9 px-3 rounded-lg bg-surface-muted border border-hairline-strong text-sm text-ink focus:outline-none focus:bg-surface focus:border-brand"
                />
                <textarea
                  rows={2}
                  maxLength={140}
                  value={groupTopic}
                  onChange={(e) => setGroupTopic(e.target.value)}
                  placeholder="Describe this group's purpose or rules..."
                  aria-label="Group description"
                  className="w-full p-2.5 rounded-lg bg-surface-muted border border-hairline-strong text-xs text-ink placeholder:text-ink-muted resize-none focus:outline-none focus:bg-surface focus:border-brand"
                />
                <button
                  type="submit"
                  disabled={
                    saving ||
                    (groupName.trim() === conversation.name &&
                      groupTopic.trim() === conversation.topic)
                  }
                  className="h-8 px-3 rounded-lg bg-brand hover:bg-brand-strong disabled:opacity-45 text-white text-xs font-medium transition-colors"
                >
                  Save changes
                </button>
              </form>
            )}

            {/* Group Background Wallpaper */}
            <div className="p-5 border-b border-hairline-subtle">
              <div className="text-xs font-medium text-ink mb-1">Group wallpaper</div>
              <p className="text-[11px] text-ink-muted mb-3">
                {canManageGroup
                  ? 'Shared background for everyone in this group.'
                  : 'Only the group creator or an admin can change the group wallpaper.'}
              </p>
              <WallpaperPicker
                compact
                disabled={!canManageGroup}
                value={conversation.wallpaper || 'default'}
                token={token}
                uploading={uploadingWp}
                onSelect={(id) => void handleConvWallpaperSelect(conversation.id, id)}
                onUploadFile={
                  canManageGroup
                    ? (file) => void handleConvWallpaperUpload(conversation.id, file)
                    : undefined
                }
              />
            </div>

            {/* Group Bot Controls (Chat, Voice, Prompt, Moderation) */}
            <div className="p-5 border-b border-hairline-subtle space-y-3.5">
              <div className="flex items-center gap-2 text-xs font-medium text-ink">
                <Shield className="w-3.5 h-3.5 text-brand" />
                <span>Group bot controls</span>
              </div>

              <div className="flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="font-medium text-ink flex items-center gap-1.5">
                    <Bot className="w-3.5 h-3.5 text-brand" />
                    <span>Mia (@mia)</span>
                  </div>
                  <div className="text-[11px] text-ink-muted">
                    {conversation.hasBot ? 'Active in this group' : 'Not in this group'}
                  </div>
                </div>
                {canManageGroup && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void onToggleBot(conversation.id, !conversation.hasBot)}
                    className={`h-7 px-2.5 rounded-md border text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      conversation.hasBot
                        ? 'border-hairline-strong bg-surface hover:bg-rose-50 dark:hover:bg-rose-950/40 hover:text-rose-700 dark:hover:text-rose-300 text-ink-secondary'
                        : 'border-brand bg-brand-tint text-brand-deep hover:bg-brand-tint-hover'
                    }`}
                  >
                    {conversation.hasBot ? 'Remove' : 'Add bot'}
                  </button>
                )}
              </div>

              {conversation.hasBot && (
                <>
                  {/* Bot chat replies toggle */}
                  <div className="flex items-center justify-between gap-3 text-xs pt-2 border-t border-hairline-subtle">
                    <div className="min-w-0">
                      <div className="font-medium text-ink">Bot chat replies</div>
                      <div className="text-[11px] text-ink-muted">
                        Actively join group conversations with text and voice replies
                      </div>
                    </div>
                    {canManageGroup ? (
                      <button
                        type="button"
                        role="switch"
                        aria-checked={conversation.botChatEnabled}
                        disabled={saving}
                        onClick={() =>
                          void onUpdateConversation(conversation.id, {
                            botChatEnabled: !conversation.botChatEnabled,
                          })
                        }
                        className={`w-10 h-6 rounded-full transition-colors p-0.5 shrink-0 ${
                          conversation.botChatEnabled ? 'bg-brand' : 'bg-hairline-strong'
                        }`}
                      >
                        <span
                          className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                            conversation.botChatEnabled ? 'translate-x-4' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    ) : (
                      <span className="text-[11px] font-medium text-brand-deep">
                        {conversation.botChatEnabled ? 'On' : 'Off'}
                      </span>
                    )}
                  </div>

                  {/* Inline bot voice responses toggle */}
                  <div className="flex items-center justify-between gap-3 text-xs pt-1">
                    <div className="min-w-0">
                      <div className="font-medium text-ink">Inline voice responses</div>
                      <div className="text-[11px] text-ink-muted">
                        Spoken audio replies posted directly in chat
                      </div>
                    </div>
                    {canManageGroup ? (
                      <button
                        type="button"
                        role="switch"
                        aria-checked={conversation.botVoiceEnabled && conversation.botChatEnabled}
                        disabled={saving || !conversation.botChatEnabled}
                        onClick={() =>
                          void onUpdateConversation(conversation.id, {
                            botVoiceEnabled: !conversation.botVoiceEnabled,
                          })
                        }
                        className={`w-10 h-6 rounded-full transition-colors p-0.5 shrink-0 disabled:opacity-45 ${
                          conversation.botVoiceEnabled && conversation.botChatEnabled
                            ? 'bg-brand'
                            : 'bg-hairline-strong'
                        }`}
                      >
                        <span
                          className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                            conversation.botVoiceEnabled && conversation.botChatEnabled
                              ? 'translate-x-4'
                              : 'translate-x-0'
                          }`}
                        />
                      </button>
                    ) : (
                      <span className="text-[11px] font-medium text-brand-deep">
                        {conversation.botVoiceEnabled && conversation.botChatEnabled ? 'On' : 'Off'}
                      </span>
                    )}
                  </div>

                  {/* Voice persona selector */}
                  {conversation.botVoiceEnabled && conversation.botChatEnabled && (
                    <div className="space-y-2 pt-1">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="group-bot-voice"
                          className="text-[11px] font-medium text-ink-secondary"
                        >
                          Voice persona
                        </label>
                        {!canManageGroup && (
                          <span className="text-[11px] font-medium text-ink">
                            {conversation.botVoiceName}
                          </span>
                        )}
                      </div>
                      {canManageGroup && (
                        <select
                          id="group-bot-voice"
                          value={botVoiceName}
                          onChange={(e) =>
                            void handleChangeBotVoice(e.target.value as BotVoiceName)
                          }
                          className="w-full h-8 px-2.5 rounded-lg bg-surface-muted border border-hairline-strong text-xs text-ink focus:outline-none focus:bg-surface focus:border-brand"
                        >
                          {BOT_VOICE_OPTIONS.map((v) => (
                            <option key={v.value} value={v.value}>
                              {v.label} — {v.description}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  )}

                  {/* Custom management prompt */}
                  {canManageGroup ? (
                    <form
                      onSubmit={(e) => void handleSaveBotPrompt(e)}
                      className="pt-2 border-t border-hairline-subtle space-y-2"
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <label
                          htmlFor="group-bot-prompt"
                          className="text-[11px] font-medium text-ink-secondary"
                        >
                          Custom management prompt
                        </label>
                        <span className="text-[10px] font-mono tabular-nums text-ink-muted">
                          {botPrompt.length}/1000
                        </span>
                      </div>
                      <textarea
                        id="group-bot-prompt"
                        rows={3}
                        maxLength={1000}
                        value={botPrompt}
                        onChange={(e) => setBotPrompt(e.target.value)}
                        placeholder="Give Mia instructions, tone, or rules to manage this group (EN / മലയാളം)..."
                        className="w-full p-2.5 rounded-lg bg-surface-muted border border-hairline-strong text-xs text-ink placeholder:text-ink-muted resize-none focus:outline-none focus:bg-surface focus:border-brand"
                      />
                      <div className="flex flex-wrap gap-1">
                        {BOT_PROMPT_PRESETS.map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() => setBotPrompt(preset.prompt)}
                            className="h-6 px-2 rounded border border-hairline bg-canvas hover:border-brand-border hover:text-brand-deep text-[10px] font-medium text-ink-secondary transition-colors"
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                      <div className="flex items-center justify-end gap-1.5">
                        {botPrompt && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => setBotPrompt('')}
                            className="h-7 px-2 rounded-md text-[11px] text-ink-muted hover:text-ink"
                          >
                            Clear
                          </button>
                        )}
                        <button
                          type="submit"
                          disabled={saving || botPrompt.trim() === (conversation.botPrompt ?? '')}
                          className="h-7 px-2.5 rounded-md bg-brand hover:bg-brand-strong disabled:opacity-45 text-white text-[11px] font-medium shrink-0"
                        >
                          Save prompt
                        </button>
                      </div>
                    </form>
                  ) : conversation.botPrompt ? (
                    <div className="pt-2 border-t border-hairline-subtle space-y-1">
                      <div className="text-[11px] font-medium text-ink-secondary">
                        Group bot instructions
                      </div>
                      <p className="text-[11px] text-ink-muted leading-relaxed whitespace-pre-wrap">
                        {conversation.botPrompt}
                      </p>
                    </div>
                  ) : null}
                </>
              )}

              <div className="flex items-center justify-between gap-3 text-xs pt-2 border-t border-hairline-subtle">
                <div className="min-w-0">
                  <div className="font-medium text-ink">Auto-delete restricted content</div>
                  <div className="text-[11px] text-ink-muted">
                    Scans messages, captions & shared photos
                  </div>
                </div>
                {canManageGroup ? (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={conversation.botModerationEnabled && conversation.hasBot}
                    disabled={saving}
                    onClick={() =>
                      void onUpdateConversation(conversation.id, {
                        botModerationEnabled: !(
                          conversation.botModerationEnabled && conversation.hasBot
                        ),
                      })
                    }
                    className={`w-10 h-6 rounded-full transition-colors p-0.5 shrink-0 ${
                      conversation.botModerationEnabled && conversation.hasBot
                        ? 'bg-brand'
                        : 'bg-hairline-strong'
                    }`}
                  >
                    <span
                      className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                        conversation.botModerationEnabled && conversation.hasBot
                          ? 'translate-x-4'
                          : 'translate-x-0'
                      }`}
                    />
                  </button>
                ) : (
                  <span className="text-[11px] font-medium text-brand-deep">
                    {conversation.botModerationEnabled && conversation.hasBot ? 'On' : 'Off'}
                  </span>
                )}
              </div>

              {canManageGroup && conversation.botModerationEnabled && conversation.hasBot && (
                <form onSubmit={(e) => void handleSaveKeywords(e)} className="pt-1 space-y-2">
                  <label
                    htmlFor="mod-keywords"
                    className="block text-[11px] font-medium text-ink-secondary"
                  >
                    Restricted keywords (comma-separated)
                  </label>
                  <input
                    id="mod-keywords"
                    type="text"
                    maxLength={300}
                    value={restrictedKeywords}
                    onChange={(e) => setRestrictedKeywords(e.target.value)}
                    placeholder="e.g. spoilers, giveaway, promo"
                    className="w-full h-8 px-2.5 rounded-lg bg-surface-muted border border-hairline-strong text-xs text-ink placeholder:text-ink-muted focus:outline-none focus:bg-surface focus:border-brand"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] text-ink-muted">
                      Tip: Reply with <span className="font-mono">@mia remove</span> to delete
                    </span>
                    <button
                      type="submit"
                      disabled={
                        saving || restrictedKeywords.trim() === conversation.restrictedKeywords
                      }
                      className="h-7 px-2.5 rounded-md bg-brand hover:bg-brand-strong disabled:opacity-45 text-white text-[11px] font-medium shrink-0"
                    >
                      Save
                    </button>
                  </div>
                </form>
              )}

              {/* Expandable moderation log */}
              <button
                type="button"
                onClick={() => setShowModLogs((prev) => !prev)}
                className="w-full pt-2 border-t border-hairline-subtle flex items-center justify-between text-xs font-medium text-ink-secondary hover:text-ink"
              >
                <span>Moderation activity log</span>
                {showModLogs ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>

              {showModLogs && (
                <div className="space-y-2 max-h-52 overflow-y-auto scroll-quiet">
                  {loadingModLogs ? (
                    <p className="text-[11px] text-ink-muted py-2">Loading activity...</p>
                  ) : modLogs.length === 0 ? (
                    <p className="text-[11px] text-ink-muted py-2">
                      No messages or media have been removed in this group.
                    </p>
                  ) : (
                    modLogs.map((log) => (
                      <div
                        key={log.id}
                        className="p-2.5 rounded-lg bg-surface-muted border border-hairline-subtle text-[11px]"
                      >
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="font-mono font-medium text-ink">
                            @{log.targetUserId}
                          </span>
                          <span className="font-mono text-[10px] text-ink-muted tabular-nums">
                            {formatConversationTime(log.createdAt)}
                          </span>
                        </div>
                        <div className="text-ink-secondary mt-0.5">{log.reason}</div>
                        <div className="text-[10px] text-ink-muted mt-0.5 truncate">
                          {log.moderatorType === 'ai_bot' ? 'AI Bot' : 'Moderator'} · {log.category}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* Scaled Members List + Search + Pagination + Add Member */}
            <div className="p-4 space-y-2.5">
              <div className="flex items-baseline justify-between gap-2">
                <div className="text-xs font-medium text-ink tabular-nums">
                  Members ({conversation.memberCount.toLocaleString()} /{' '}
                  {maxMembers.toLocaleString()})
                </div>
                {membersOnline > 0 && (
                  <span className="text-[11px] text-brand-deep tabular-nums">
                    {membersOnline.toLocaleString()} online
                  </span>
                )}
              </div>

              {canManageGroup && (
                <form
                  onSubmit={(e) => void handleAddMemberSubmit(e)}
                  className="flex items-center gap-1.5"
                >
                  <input
                    type="text"
                    value={addMemberHandle}
                    onChange={(e) => setAddMemberHandle(e.target.value)}
                    list="invitable-handles"
                    placeholder="Add @user_id..."
                    disabled={conversation.memberCount >= maxMembers}
                    className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-surface-muted border border-hairline-strong text-xs text-ink placeholder:text-ink-muted focus:outline-none focus:bg-surface focus:border-brand disabled:opacity-50"
                  />
                  <datalist id="invitable-handles">
                    {invitableUsers.map((u) => (
                      <option key={u.uid} value={u.userId}>
                        {u.displayName}
                      </option>
                    ))}
                  </datalist>
                  <button
                    type="submit"
                    disabled={
                      saving ||
                      !addMemberHandle.trim() ||
                      conversation.memberCount >= maxMembers
                    }
                    aria-label="Add member"
                    className="h-8 px-2.5 rounded-lg bg-brand hover:bg-brand-strong disabled:opacity-45 text-white text-xs font-medium inline-flex items-center gap-1 shrink-0 whitespace-nowrap"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    Add
                  </button>
                </form>
              )}

              {/* Server-side paginated member search */}
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={memberSearch}
                  onChange={(e) => onMemberSearchChange(e.target.value)}
                  placeholder="Search up to 20,000 members..."
                  aria-label="Search group members"
                  className="w-full h-8 pl-8 pr-2.5 rounded-lg bg-surface-muted border border-hairline text-xs text-ink placeholder:text-ink-muted focus:outline-none focus:bg-surface focus:border-brand"
                />
              </div>

              {membersLoading && members.length === 0 ? (
                <div className="py-6 flex items-center justify-center gap-2 text-xs text-ink-muted">
                  <Loader2 className="w-4 h-4 animate-spin text-brand" />
                  <span>Loading members...</span>
                </div>
              ) : members.length === 0 ? (
                <p className="py-5 text-center text-xs text-ink-muted">
                  {memberSearch.trim()
                    ? 'No members match that search.'
                    : 'No members loaded yet.'}
                </p>
              ) : (
                <ul className="space-y-1">
                  {members.map((member) => {
                    const isSelf = member.uid === currentUser.uid;
                    return (
                      <li
                        key={member.uid}
                        className="px-2 py-2 rounded-lg flex items-center gap-2 hover:bg-surface-muted transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => onInspectUser(member.uid)}
                          className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                        >
                          <Avatar
                            seed={member.uid}
                            label={member.displayName}
                            size="sm"
                            kind={member.isBot ? 'bot' : 'user'}
                            avatarFile={member.avatarFile}
                            token={token}
                            online={member.online}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-medium text-ink truncate">
                              {member.displayName}
                              {isSelf ? ' (you)' : ''}
                            </div>
                            <div className="text-xs text-ink-muted truncate">
                              <span className="font-mono">@{member.userId}</span>
                              {member.isBot
                                ? ' · Bot · Group Admin'
                                : conversation.createdBy === member.uid
                                  ? ' · Creator · Group Admin'
                                  : member.isGroupAdmin || member.role === 'admin'
                                    ? ' · Group Admin'
                                    : member.isAdmin
                                      ? ' · Admin'
                                      : ''}
                            </div>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => onInspectUser(member.uid)}
                          aria-label={`View ${member.displayName} profile`}
                          title="View profile"
                          className="w-7 h-7 rounded-md flex items-center justify-center text-ink-muted hover:bg-canvas hover:text-ink shrink-0 transition-colors"
                        >
                          <Info className="w-3.5 h-3.5" />
                        </button>

                        {!isSelf && !member.isBot && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                onStartCall(
                                  conversation.id,
                                  {
                                    uid: member.uid,
                                    userId: member.userId,
                                    displayName: member.displayName,
                                    isBot: false,
                                  },
                                  false,
                                )
                              }
                              aria-label={`Voice call ${member.displayName}`}
                              title={`Voice call ${member.displayName}`}
                              className="w-7 h-7 rounded-md flex items-center justify-center text-brand-deep hover:bg-brand-tint shrink-0 transition-colors"
                            >
                              <Phone className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onStartCall(
                                  conversation.id,
                                  {
                                    uid: member.uid,
                                    userId: member.userId,
                                    displayName: member.displayName,
                                    isBot: false,
                                  },
                                  true,
                                )
                              }
                              aria-label={`Video call ${member.displayName}`}
                              title={`Video call ${member.displayName}`}
                              className="w-7 h-7 rounded-md flex items-center justify-center text-brand-deep hover:bg-brand-tint shrink-0 transition-colors"
                            >
                              <Video className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}

              {(membersHasMore || membersTotal > members.length) && (
                <div className="pt-1 space-y-1.5 text-center">
                  <div className="text-[11px] text-ink-muted tabular-nums">
                    Showing {members.length.toLocaleString()} of {membersTotal.toLocaleString()}
                  </div>
                  {membersHasMore && (
                    <button
                      type="button"
                      disabled={membersLoading}
                      onClick={() => void onLoadMoreMembers()}
                      className="w-full h-8 rounded-lg border border-hairline-strong bg-surface hover:bg-canvas disabled:opacity-50 text-xs font-medium text-ink inline-flex items-center justify-center gap-1.5 transition-colors"
                    >
                      {membersLoading ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          Loading...
                        </>
                      ) : (
                        'Load more members'
                      )}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );

  return (
    <>
      {/* Overlay slide-over on < lg viewports */}
      <div
        className="lg:hidden fixed inset-0 z-40 flex justify-end bg-black/45 backdrop-blur-[1px]"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        {content}
      </div>
      {/* Docked right column on lg+ viewports */}
      <div className="hidden lg:flex h-full shrink-0">{content}</div>
    </>
  );
}
