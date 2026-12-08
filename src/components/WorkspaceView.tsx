import {
  Camera,
  CircleUserRound,
  Link2,
  Loader2,
  MessageSquare,
  Moon,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  Plus,
  Search,
  ShieldCheck,
  Sun,
  Terminal,
  Users,
  Video,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';
import {
  formatConversationTime,
  formatDurationMs,
  formatDurationSec,
} from '../lib/format';
import { playNotificationTone } from '../lib/sound';
import {
  DEFAULT_USER_PREFERENCES,
  MAX_GROUP_MEMBERS,
  type ActiveGroupCallSummary,
  type AdminUserRecord,
  type AutoReplySettings,
  type BotVoiceName,
  type CallLogRecord,
  type CallPeerInfo,
  type ChatMessage,
  type ConversationMember,
  type ConversationSummary,
  type DirectoryUser,
  type ServerWsEvent,
  type StatusGroup,
  type UserPreferences,
  type UserReportRecord,
  type UserSelf,
} from '../types';
import { AdminConsole } from './AdminConsole';
import { AutoReplyModal } from './AutoReplyModal';
import { Avatar } from './Avatar';
import { ChatThread } from './ChatThread';
import { CreateGroupView } from './CreateGroupView';
import { GroupCallModal, IncomingGroupCallModal } from './GroupCallModal';
import { InfoDrawer, type DrawerTarget } from './InfoDrawer';
import { JoinGroupModal } from './JoinGroupModal';
import { NewChatModal } from './NewChatModal';
import { MatrixRainCanvas } from './MatrixRainCanvas';
import { ProfileTabView } from './ProfileTabView';
import { SecurityModal } from './SecurityModal';
import { StatusComposerModal } from './StatusComposerModal';
import { evictCachedStatusMedia, StatusViewerModal } from './StatusViewerModal';
import { VideoCallModal } from './VideoCallModal';
import type { ActiveCallSession } from './VideoCallModal';

type SidebarTab = 'chats' | 'groups' | 'profile' | 'calls';

interface WorkspaceViewProps {
  token: string;
  user: UserSelf;
  theme: 'light' | 'dark' | 'neon';
  onToggleTheme: () => void;
  onSetTheme: (next: 'light' | 'dark' | 'neon') => void;
  pendingInviteCode: string | null;
  onClearPendingInvite: () => void;
  subscribeWs: (listener: (event: ServerWsEvent) => void) => () => void;
  wsConnected: boolean;
  onSendWs: (payload: Record<string, unknown>) => void;
  onUpdateUser: (user: UserSelf) => void;
  onUpdateAutoReply: (settings: AutoReplySettings) => void;
  onUpdateHasRecoveryKey: (hasKey: boolean) => void;
  onLogout: () => Promise<void>;
}

interface TypingEntry {
  uid: string;
  userId: string;
  displayName: string;
  expiresAt: number;
}

interface MembersMeta {
  totalCount: number;
  onlineCount: number;
  hasMore: boolean;
  nextOffset: number | null;
  maxMembers: number;
}

const DEFAULT_MEMBERS_META: MembersMeta = {
  totalCount: 0,
  onlineCount: 0,
  hasMore: false,
  nextOffset: null,
  maxMembers: MAX_GROUP_MEMBERS,
};

function formatCallStatusLabel(call: CallLogRecord): string {
  switch (call.status) {
    case 'completed':
      return call.durationSec > 0 ? `Completed · ${formatDurationSec(call.durationSec)}` : 'Completed';
    case 'missed':
      return call.direction === 'incoming' ? 'Missed call' : 'No answer';
    case 'timeout':
      return call.direction === 'incoming' ? 'Missed call' : 'No answer';
    case 'declined':
      return call.direction === 'incoming' ? 'Declined' : 'Call declined';
    case 'cancelled':
      return call.direction === 'incoming' ? 'Missed call' : 'Cancelled';
    case 'offline':
      return call.direction === 'incoming' ? 'Missed (offline)' : 'Offline';
  }
}

export function WorkspaceView({
  token,
  user,
  theme,
  onToggleTheme,
  onSetTheme,
  pendingInviteCode,
  onClearPendingInvite,
  subscribeWs,
  wsConnected,
  onSendWs,
  onUpdateUser,
  onUpdateAutoReply,
  onUpdateHasRecoveryKey,
  onLogout,
}: WorkspaceViewProps) {
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('chats');
  const [mainMode, setMainMode] = useState<'chat' | 'approvals' | 'create-group'>('chat');
  const [mobileShowDetail, setMobileShowDetail] = useState(false);

  const [search, setSearch] = useState('');
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [directory, setDirectory] = useState<DirectoryUser[]>([]);
  const [adminUsers, setAdminUsers] = useState<AdminUserRecord[]>([]);
  const [adminReports, setAdminReports] = useState<UserReportRecord[]>([]);
  const [adminLoading, setAdminLoading] = useState(false);

  // Calls history tab state
  const [callLogs, setCallLogs] = useState<CallLogRecord[]>([]);
  const [callsFilter, setCallsFilter] = useState<'all' | 'missed' | 'group'>('all');
  const [callsLoading, setCallsLoading] = useState(false);

  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messagesByConv, setMessagesByConv] = useState<Record<string, ChatMessage[]>>({});
  const [hasMoreByConv, setHasMoreByConv] = useState<Record<string, boolean>>({});
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);

  // Right drawer & scaled paginated members state
  const [drawerTarget, setDrawerTarget] = useState<DrawerTarget | null>(null);
  const [drawerRefreshKey, setDrawerRefreshKey] = useState(0);
  const [activeMembers, setActiveMembers] = useState<ConversationMember[]>([]);
  const [membersMeta, setMembersMeta] = useState<MembersMeta>(DEFAULT_MEMBERS_META);
  const [membersLoading, setMembersLoading] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');

  // Status stories state (24h profile & group photo/video updates)
  const [profileStories, setProfileStories] = useState<StatusGroup[]>([]);
  const [groupStories, setGroupStories] = useState<StatusGroup[]>([]);
  const [statusComposerOpen, setStatusComposerOpen] = useState(false);
  const [statusComposerConvId, setStatusComposerConvId] = useState<string | null>(null);
  const [statusViewerState, setStatusViewerState] = useState<{
    pool: 'all' | 'profile' | 'group';
    initialKey: string;
    initialItemId?: string | null;
  } | null>(null);

  // Modals
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [joinGroupOpen, setJoinGroupOpen] = useState(false);
  const [autoReplyOpen, setAutoReplyOpen] = useState(false);
  const [securityOpen, setSecurityOpen] = useState(false);
  const [typingByConv, setTypingByConv] = useState<Record<string, TypingEntry[]>>({});

  const [callSession, setCallSession] = useState<ActiveCallSession | null>(null);
  const [activeGroupCallsByConv, setActiveGroupCallsByConv] = useState<
    Record<string, ActiveGroupCallSummary>
  >({});
  const [joinedGroupCallConvId, setJoinedGroupCallConvId] = useState<string | null>(null);
  const [incomingGroupCall, setIncomingGroupCall] = useState<{
    call: ActiveGroupCallSummary;
    caller: CallPeerInfo;
  } | null>(null);
  const [groupCallError, setGroupCallError] = useState<string | null>(null);

  const userPrefs: UserPreferences = user.preferences ?? DEFAULT_USER_PREFERENCES;

  const activeConvIdRef = useRef<string | null>(null);
  activeConvIdRef.current = activeConvId;
  const memberSearchRef = useRef('');
  memberSearchRef.current = memberSearch;
  const callsFilterRef = useRef<'all' | 'missed' | 'group'>('all');
  callsFilterRef.current = callsFilter;
  const userPrefsRef = useRef<UserPreferences>(userPrefs);
  userPrefsRef.current = userPrefs;
  const conversationsRef = useRef<ConversationSummary[]>(conversations);
  conversationsRef.current = conversations;
  const callSessionRef = useRef<ActiveCallSession | null>(callSession);
  callSessionRef.current = callSession;
  const joinedGroupCallConvIdRef = useRef<string | null>(joinedGroupCallConvId);
  joinedGroupCallConvIdRef.current = joinedGroupCallConvId;

  const infoOpen = drawerTarget !== null;

  useEffect(() => {
    if (!groupCallError) return;
    const t = setTimeout(() => setGroupCallError(null), 4000);
    return () => clearTimeout(t);
  }, [groupCallError]);

  // Automatically open JoinGroupModal when arriving via ?invite=<code>
  useEffect(() => {
    if (pendingInviteCode) {
      setJoinGroupOpen(true);
    }
  }, [pendingInviteCode]);

  const loadConversations = useCallback(async () => {
    const res = await api.listConversations(token);
    setConversations(res.conversations);
    setActiveConvId((prev) => {
      if (prev && res.conversations.some((c) => c.id === prev)) return prev;
      return res.conversations[0]?.id ?? null;
    });
  }, [token]);

  const loadDirectory = useCallback(async () => {
    const res = await api.listUsers(token);
    setDirectory(res.users);
  }, [token]);

  const botAvatarFile = useMemo(
    () => directory.find((u) => u.isBot)?.avatarFile ?? null,
    [directory],
  );

  const loadCallLogs = useCallback(
    async (filterOverride?: 'all' | 'missed' | 'group') => {
      const f = filterOverride ?? callsFilterRef.current;
      const apiFilter: 'all' | 'missed' = f === 'missed' ? 'missed' : 'all';
      setCallsLoading(true);
      try {
        const res = await api.listCallLogs(token, { filter: apiFilter, limit: 500 });
        if (callsFilterRef.current === f) {
          setCallLogs(res.calls);
        }
      } catch {
        // Ignore transient error
      } finally {
        setCallsLoading(false);
      }
    },
    [token],
  );

  const loadStatuses = useCallback(async () => {
    try {
      const feed = await api.listStatuses(token);
      setProfileStories(feed.profileStories);
      setGroupStories(feed.groupStories);
    } catch {
      // Ignore transient error
    }
  }, [token]);

  const loadActiveGroupCalls = useCallback(async () => {
    try {
      const res = await api.listActiveGroupCalls(token);
      const map: Record<string, ActiveGroupCallSummary> = {};
      for (const c of res.groupCalls) {
        map[c.conversationId] = c;
      }
      setActiveGroupCallsByConv(map);
      setJoinedGroupCallConvId((prev) => {
        if (!prev) return null;
        const active = map[prev];
        if (!active || !active.participants.some((p) => p.uid === user.uid)) return null;
        return prev;
      });
    } catch {
      // Ignore transient error
    }
  }, [token, user.uid]);

  const loadAdminUsers = useCallback(async () => {
    if (!user.isAdmin) {
      setAdminUsers([]);
      return;
    }
    setAdminLoading(true);
    try {
      const res = await api.listAdminUsers(token);
      setAdminUsers(res.users);
    } finally {
      setAdminLoading(false);
    }
  }, [token, user.isAdmin]);

  const loadAdminReports = useCallback(async () => {
    if (!user.isAdmin) {
      setAdminReports([]);
      return;
    }
    try {
      const res = await api.listAdminReports(token);
      setAdminReports(res.reports);
    } catch {
      // Ignore transient error
    }
  }, [token, user.isAdmin]);

  const loadActiveMembers = useCallback(
    async (
      convId: string,
      options: { q?: string; offset?: number; append?: boolean } = {},
    ) => {
      const query = options.q ?? memberSearchRef.current;
      const offset = options.offset ?? 0;
      setMembersLoading(true);
      try {
        const res = await api.getConversationMembers(token, convId, {
          q: query,
          limit: 50,
          offset,
        });
        if (activeConvIdRef.current !== convId) return;
        setActiveMembers((prev) => {
          if (!options.append) return res.members;
          const seen = new Set(prev.map((m) => m.uid));
          return [...prev, ...res.members.filter((m) => !seen.has(m.uid))];
        });
        setMembersMeta({
          totalCount: res.totalCount,
          onlineCount: res.onlineCount,
          hasMore: res.hasMore,
          nextOffset: res.nextOffset,
          maxMembers: res.maxMembers,
        });
      } catch {
        // Ignore transient error
      } finally {
        setMembersLoading(false);
      }
    },
    [token],
  );

  // Initial sync & re-sync when WebSocket reconnects
  useEffect(() => {
    void loadConversations();
    void loadDirectory();
    void loadCallLogs();
    void loadStatuses();
    void loadActiveGroupCalls();
    if (user.isAdmin) {
      void loadAdminUsers();
      void loadAdminReports();
    } else if (mainMode === 'approvals') {
      setMainMode('chat');
      setSidebarTab('chats');
    }
  }, [
    loadConversations,
    loadDirectory,
    loadCallLogs,
    loadStatuses,
    loadActiveGroupCalls,
    loadAdminUsers,
    loadAdminReports,
    user.isAdmin,
    wsConnected,
  ]);

  // Refetch call logs when switching filter
  useEffect(() => {
    void loadCallLogs(callsFilter);
  }, [callsFilter, loadCallLogs]);

  // Reset member search when switching active conversation
  useEffect(() => {
    setMemberSearch('');
    setActiveMembers([]);
    setMembersMeta(DEFAULT_MEMBERS_META);
  }, [activeConvId]);

  // Load messages when active conversation changes
  useEffect(() => {
    if (!activeConvId) return;
    let cancelled = false;
    setLoadingMsgs(true);
    api
      .getMessages(token, activeConvId, { limit: 60 })
      .then((res) => {
        if (cancelled) return;
        setMessagesByConv((prev) => ({ ...prev, [activeConvId]: res.messages }));
        setHasMoreByConv((prev) => ({ ...prev, [activeConvId]: res.messages.length >= 60 }));
        setConversations((prev) =>
          prev.map((c) => (c.id === activeConvId ? { ...c, unreadCount: 0 } : c)),
        );
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingMsgs(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, activeConvId]);

  // Debounced server-side member search & initial member fetch when right panel opens
  useEffect(() => {
    if (!infoOpen || !activeConvId) return;
    const delay = memberSearch.trim() ? 220 : 0;
    const timer = setTimeout(() => {
      void loadActiveMembers(activeConvId, { q: memberSearch, offset: 0, append: false });
    }, delay);
    return () => clearTimeout(timer);
  }, [activeConvId, infoOpen, memberSearch, loadActiveMembers]);

  // Expire stale typing indicators
  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now();
      setTypingByConv((prev) => {
        let changed = false;
        const next: Record<string, TypingEntry[]> = {};
        for (const [convId, entries] of Object.entries(prev)) {
          const alive = entries.filter((e) => e.expiresAt > now);
          if (alive.length !== entries.length) changed = true;
          if (alive.length > 0) next[convId] = alive;
        }
        return changed ? next : prev;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // React to incoming WebSocket events idempotently via direct subscription
  useEffect(() => {
    return subscribeWs((event) => {
      switch (event.type) {
        case 'message:created': {
          const msg = event.message;
          const convId = msg.conversationId;
          const viewing = activeConvIdRef.current === convId && mainMode === 'chat';

          setMessagesByConv((prev) => {
            const existing = prev[convId];
            if (!existing) return prev;
            if (existing.some((m) => m.id === msg.id)) return prev;
            return { ...prev, [convId]: [...existing, msg] };
          });

          setTypingByConv((prev) => {
            const list = prev[convId];
            if (!list) return prev;
            const filtered = list.filter((e) => e.uid !== msg.senderUid);
            if (filtered.length === list.length) return prev;
            return { ...prev, [convId]: filtered };
          });

          setConversations((prev) => {
            const found = prev.some((c) => c.id === convId);
            if (!found) {
              void loadConversations();
              return prev;
            }
            const updated = prev.map((c) => {
              if (c.id !== convId) return c;
              const shouldIncrement =
                !viewing &&
                msg.senderUid !== user.uid &&
                msg.messageType !== 'call' &&
                msg.messageType !== 'moderation';
              return {
                ...c,
                updatedAt: msg.createdAt,
                unreadCount: shouldIncrement ? c.unreadCount + 1 : viewing ? 0 : c.unreadCount,
                lastMessage: {
                  id: msg.id,
                  messageType: msg.messageType,
                  body: msg.body,
                  audioDurationMs: msg.audioDurationMs,
                  viewOnce: msg.viewOnce,
                  isAutoReply: msg.isAutoReply,
                  senderUid: msg.senderUid,
                  senderUserId: msg.senderUserId,
                  createdAt: msg.createdAt,
                },
              };
            });
            return [...updated].sort((a, b) => b.updatedAt - a.updatedAt);
          });

          if (viewing && msg.senderUid !== user.uid) {
            void api.markRead(token, convId);
          } else if (
            !viewing &&
            msg.senderUid !== user.uid &&
            msg.messageType !== 'call' &&
            msg.messageType !== 'moderation'
          ) {
            const prefs = userPrefsRef.current;
            const conv = conversationsRef.current.find((c) => c.id === convId);
            const isGroupConv = conv ? conv.type !== 'dm' : false;
            const allowTone = isGroupConv ? prefs.notifyGroups : prefs.notifyMessages;
            if (prefs.notifySound && allowTone) {
              playNotificationTone('message');
            }
          }
          break;
        }

        case 'message:updated': {
          const msg = event.message;
          setMessagesByConv((prev) => {
            const existing = prev[msg.conversationId];
            if (!existing) return prev;
            return {
              ...prev,
              [msg.conversationId]: existing.map((m) => (m.id === msg.id ? msg : m)),
            };
          });
          setConversations((prev) =>
            prev.map((c) =>
              c.id === msg.conversationId && c.lastMessage?.id === msg.id
                ? { ...c, lastMessage: { ...c.lastMessage, body: msg.body } }
                : c,
            ),
          );
          break;
        }

        case 'message:deleted': {
          const { conversationId, messageId } = event;
          setMessagesByConv((prev) => {
            const existing = prev[conversationId];
            if (!existing) return prev;
            return {
              ...prev,
              [conversationId]: existing.filter((m) => m.id !== messageId),
            };
          });
          void loadConversations();
          break;
        }

        case 'conversation:created': {
          void loadConversations();
          break;
        }

        case 'conversation:updated': {
          void loadConversations();
          if (infoOpen && activeConvIdRef.current === event.conversationId) {
            void loadActiveMembers(event.conversationId, { offset: 0, append: false });
          }
          setDrawerRefreshKey((k) => k + 1);
          break;
        }

        case 'calls:updated': {
          void loadCallLogs();
          break;
        }

        case 'presence:update': {
          const { uid, online, lastSeenAt } = event;
          setDirectory((prev) =>
            prev.map((u) => (u.uid === uid && !u.isBot ? { ...u, online, lastSeenAt } : u)),
          );
          setAdminUsers((prev) =>
            prev.map((u) => (u.uid === uid ? { ...u, online, lastSeenAt } : u)),
          );
          setConversations((prev) =>
            prev.map((c) =>
              c.peer && c.peer.uid === uid && !c.peer.isBot
                ? { ...c, peer: { ...c.peer, online, lastSeenAt } }
                : c,
            ),
          );
          setActiveMembers((prev) =>
            prev.map((m) => (m.uid === uid && !m.isBot ? { ...m, online, lastSeenAt } : m)),
          );
          setCallLogs((prev) =>
            prev.map((entry) =>
              entry.peerUid === uid && !entry.peerIsBot ? { ...entry, peerOnline: online } : entry,
            ),
          );
          break;
        }

        case 'typing:update': {
          const { conversationId, uid, userId, displayName, isTyping } = event;
          if (uid === user.uid) return;
          setTypingByConv((prev) => {
            const current = prev[conversationId] ?? [];
            const without = current.filter((e) => e.uid !== uid);
            if (!isTyping) {
              return { ...prev, [conversationId]: without };
            }
            return {
              ...prev,
              [conversationId]: [
                ...without,
                { uid, userId, displayName, expiresAt: Date.now() + 3500 },
              ],
            };
          });
          break;
        }

        case 'directory:updated': {
          void loadDirectory();
          void loadConversations();
          void loadStatuses();
          if (infoOpen && activeConvIdRef.current) {
            void loadActiveMembers(activeConvIdRef.current, { offset: 0, append: false });
          }
          setDrawerRefreshKey((k) => k + 1);
          break;
        }

        case 'blocks:updated': {
          void loadDirectory();
          void loadConversations();
          void loadStatuses();
          setDrawerRefreshKey((k) => k + 1);
          break;
        }

        case 'statuses:updated': {
          void loadStatuses();
          break;
        }

        case 'admin:users_updated': {
          if (user.isAdmin) {
            void loadAdminUsers();
          }
          break;
        }

        case 'admin:reports_updated': {
          if (user.isAdmin) {
            void loadAdminReports();
          }
          break;
        }

        // Direct 1:1 audio & video call signaling lifecycle
        case 'call:ringing': {
          setCallSession({
            callId: event.callId,
            conversationId: event.conversationId,
            direction: 'outgoing',
            status: 'ringing',
            peer: event.callee,
            video: event.video !== false,
          });
          break;
        }

        case 'call:incoming': {
          setCallSession({
            callId: event.callId,
            conversationId: event.conversationId,
            direction: 'incoming',
            status: 'ringing',
            peer: event.caller,
            video: event.video,
          });
          if (userPrefsRef.current.notifySound && userPrefsRef.current.notifyCalls) {
            playNotificationTone('call');
          }
          break;
        }

        case 'call:accepted': {
          setCallSession((prev) =>
            prev && prev.callId === event.callId ? { ...prev, status: 'active' } : prev,
          );
          break;
        }

        case 'call:declined': {
          setCallSession((prev) => {
            if (!prev) return prev;
            if (prev.callId !== event.callId && prev.callId !== 'pending') return prev;
            if (event.reason === 'cancelled' && prev.direction === 'incoming') {
              return null;
            }
            return { ...prev, callId: event.callId, status: 'ended', endReason: event.reason };
          });
          void loadCallLogs();
          break;
        }

        case 'call:ended': {
          setCallSession((prev) =>
            prev && prev.callId === event.callId
              ? { ...prev, status: 'ended', endReason: 'ended' }
              : prev,
          );
          void loadCallLogs();
          break;
        }

        // Group room audio & video call signaling lifecycle
        case 'group-call:state': {
          setActiveGroupCallsByConv((prev) => {
            const next = { ...prev };
            if (!event.call) {
              delete next[event.conversationId];
            } else {
              next[event.conversationId] = event.call;
            }
            return next;
          });
          if (!event.call) {
            setJoinedGroupCallConvId((prev) => (prev === event.conversationId ? null : prev));
            setIncomingGroupCall((prev) =>
              prev && prev.call.conversationId === event.conversationId ? null : prev,
            );
          } else {
            const iAmIn = event.call.participants.some((p) => p.uid === user.uid);
            if (iAmIn) {
              setJoinedGroupCallConvId(event.conversationId);
              setIncomingGroupCall((prev) =>
                prev && prev.call.conversationId === event.conversationId ? null : prev,
              );
            } else {
              setJoinedGroupCallConvId((prev) => (prev === event.conversationId ? null : prev));
              setIncomingGroupCall((prev) =>
                prev && prev.call.conversationId === event.conversationId
                  ? { ...prev, call: event.call! }
                  : prev,
              );
            }
          }
          break;
        }

        case 'group-call:ringing': {
          const busyInDirect =
            callSessionRef.current !== null && callSessionRef.current.status !== 'ended';
          const busyInGroup = joinedGroupCallConvIdRef.current !== null;
          setActiveGroupCallsByConv((prev) => ({
            ...prev,
            [event.call.conversationId]: event.call,
          }));
          if (!busyInDirect && !busyInGroup) {
            setIncomingGroupCall({ call: event.call, caller: event.caller });
            if (userPrefsRef.current.notifySound && userPrefsRef.current.notifyCalls) {
              playNotificationTone('call');
            }
          }
          break;
        }

        case 'group-call:ended': {
          setActiveGroupCallsByConv((prev) => {
            if (!(event.conversationId in prev)) return prev;
            const next = { ...prev };
            delete next[event.conversationId];
            return next;
          });
          setJoinedGroupCallConvId((prev) => (prev === event.conversationId ? null : prev));
          setIncomingGroupCall((prev) =>
            prev && prev.call.conversationId === event.conversationId ? null : prev,
          );
          void loadCallLogs();
          break;
        }

        case 'group-call:error': {
          setGroupCallError(event.message || 'Unable to connect group call.');
          break;
        }
      }
    });
  }, [
    subscribeWs,
    mainMode,
    user.uid,
    user.isAdmin,
    token,
    infoOpen,
    loadConversations,
    loadDirectory,
    loadCallLogs,
    loadStatuses,
    loadAdminUsers,
    loadAdminReports,
    loadActiveMembers,
  ]);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConvId) ?? null,
    [conversations, activeConvId],
  );

  const blockedUidSet = useMemo(() => {
    const set = new Set<string>();
    for (const u of directory) {
      if (u.blockedByMe) set.add(u.uid);
    }
    return set;
  }, [directory]);

  const adminAlertCount = useMemo(() => {
    const userAlerts = adminUsers.filter(
      (u) => !u.approved || u.pendingResetRequestedAt !== null,
    ).length;
    const openReports = adminReports.filter((r) => r.status === 'open').length;
    return userAlerts + openReports;
  }, [adminUsers, adminReports]);

  const groupConversations = useMemo(
    () => conversations.filter((c) => c.type === 'group' || c.type === 'channel'),
    [conversations],
  );

  const totalChatsUnread = useMemo(
    () => conversations.reduce((sum, c) => sum + (c.unreadCount || 0), 0),
    [conversations],
  );

  const totalGroupsUnread = useMemo(
    () => groupConversations.reduce((sum, c) => sum + (c.unreadCount || 0), 0),
    [groupConversations],
  );

  const profileStoryByUid = useMemo(() => {
    const map = new Map<string, StatusGroup>();
    for (const g of profileStories) {
      if (g.ownerUid) map.set(g.ownerUid, g);
    }
    return map;
  }, [profileStories]);

  const groupStoryByConvId = useMemo(() => {
    const map = new Map<string, StatusGroup>();
    for (const g of groupStories) {
      if (g.conversationId) map.set(g.conversationId, g);
    }
    return map;
  }, [groupStories]);

  const myStatusGroup = useMemo(
    () => profileStoryByUid.get(user.uid) ?? null,
    [profileStoryByUid, user.uid],
  );

  const combinedStoryGroups = useMemo(() => {
    const others = profileStories.filter((g) => !g.isSelf);
    const merged = [...others, ...groupStories].sort((a, b) => {
      if (a.hasUnseen !== b.hasUnseen) return a.hasUnseen ? -1 : 1;
      return b.latestAt - a.latestAt;
    });
    return myStatusGroup ? [myStatusGroup, ...merged] : merged;
  }, [profileStories, groupStories, myStatusGroup]);

  const viewerGroups = useMemo(() => {
    if (!statusViewerState) return [];
    if (statusViewerState.pool === 'profile') return profileStories;
    if (statusViewerState.pool === 'group') return groupStories;
    return combinedStoryGroups;
  }, [statusViewerState, profileStories, groupStories, combinedStoryGroups]);

  const openStatusComposer = useCallback(
    (conversationId: string | null) => {
      if (conversationId === '__pick_group__') {
        setStatusComposerConvId(groupConversations[0]?.id ?? null);
      } else {
        setStatusComposerConvId(conversationId);
      }
      setStatusComposerOpen(true);
    },
    [groupConversations],
  );

  const handleMarkedStatusViewed = useCallback((statusId: string) => {
    const updateList = (list: StatusGroup[]) =>
      list.map((grp) => {
        if (!grp.items.some((it) => it.id === statusId && !it.viewedByMe)) return grp;
        const nextItems = grp.items.map((it) =>
          it.id === statusId ? { ...it, viewedByMe: true } : it,
        );
        const unseenCount = nextItems.filter((it) => !it.viewedByMe).length;
        return {
          ...grp,
          items: nextItems,
          unseenCount,
          hasUnseen: unseenCount > 0,
        };
      });
    setProfileStories(updateList);
    setGroupStories(updateList);
  }, []);

  const handlePostStatus = useCallback(
    async (payload: {
      file: File;
      conversationId: string | null;
      caption: string;
      durationMs: number;
    }) => {
      const res = await api.uploadStatus(token, payload);
      await loadStatuses();
      return res.status;
    },
    [token, loadStatuses],
  );

  const handleDeleteStatus = useCallback(
    async (statusId: string) => {
      await api.deleteStatus(token, statusId);
      evictCachedStatusMedia(statusId);
      await loadStatuses();
    },
    [token, loadStatuses],
  );

  const filteredConversations = useMemo(() => {
    const q = search.trim().toLowerCase().replace(/^[@#]+/, '');
    if (!q) return conversations;
    return conversations.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.peer && c.peer.userId.includes(q)) ||
        (c.lastMessage && c.lastMessage.body.toLowerCase().includes(q)),
    );
  }, [conversations, search]);

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase().replace(/^[@#]+/, '');
    if (!q) return groupConversations;
    return groupConversations.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.topic.toLowerCase().includes(q) ||
        (c.lastMessage && c.lastMessage.body.toLowerCase().includes(q)),
    );
  }, [groupConversations, search]);

  const { filteredCalls, groupCallParticipantsByKey } = useMemo(() => {
    const deduped: CallLogRecord[] = [];
    const seen = new Set<string>();
    const participantsMap = new Map<string, Set<string>>();
    for (const c of callLogs) {
      if (c.isGroup) {
        const key = `g:${c.conversationId}:${c.createdAt}`;
        let set = participantsMap.get(key);
        if (!set) {
          set = new Set<string>([user.uid]);
          participantsMap.set(key, set);
        }
        if (c.peerUid) set.add(c.peerUid);
        if (seen.has(key)) continue;
        seen.add(key);
        deduped.push(c);
      } else {
        if (seen.has(c.id)) continue;
        seen.add(c.id);
        deduped.push(c);
      }
    }
    const countMap = new Map<string, number>();
    for (const [key, set] of participantsMap.entries()) {
      countMap.set(key, set.size);
    }
    const modeFiltered =
      callsFilter === 'group' ? deduped.filter((c) => Boolean(c.isGroup)) : deduped;
    const q = search.trim().toLowerCase().replace(/^@+/, '');
    if (!q) {
      return { filteredCalls: modeFiltered, groupCallParticipantsByKey: countMap };
    }
    return {
      groupCallParticipantsByKey: countMap,
      filteredCalls: modeFiltered.filter(
        (c) =>
          (c.conversationName && c.conversationName.toLowerCase().includes(q)) ||
          c.peerDisplayName.toLowerCase().includes(q) ||
          c.peerUserId.toLowerCase().includes(q),
      ),
    };
  }, [callLogs, callsFilter, search, user.uid]);

  async function handleOpenDm(targetUserId: string): Promise<string | null> {
    if (targetUserId === user.userId) return null;
    const { conversationId } = await api.startDm(token, targetUserId);
    await loadConversations();
    setActiveConvId(conversationId);
    setMainMode('chat');
    setMobileShowDetail(true);
    return conversationId;
  }

  function openInspectUser(uid: string) {
    if (uid === user.uid) {
      setDrawerTarget({ kind: 'self' });
    } else {
      setDrawerTarget({ kind: 'user', uid });
    }
    setMobileShowDetail(true);
  }

  function handleToggleHeaderInfo() {
    if (!activeConversation) return;
    if (activeConversation.type === 'dm' && activeConversation.peer) {
      const peerUid = activeConversation.peer.uid;
      setDrawerTarget((prev) =>
        prev?.kind === 'user' && prev.uid === peerUid ? null : { kind: 'user', uid: peerUid },
      );
    } else {
      setDrawerTarget((prev) =>
        prev?.kind === 'conversation' ? null : { kind: 'conversation' },
      );
    }
  }

  async function handleCallFromDirectory(
    member: {
      uid: string;
      userId: string;
      displayName: string;
      isBot: boolean;
    },
    video = true,
  ) {
    if (member.uid === user.uid) return;
    const convId = await handleOpenDm(member.userId);
    if (!convId || member.isBot) return;
    handleStartCall(
      convId,
      {
        uid: member.uid,
        userId: member.userId,
        displayName: member.displayName,
        isBot: false,
      },
      video,
    );
  }

  function handleStartCall(conversationId: string, peer: CallPeerInfo, video = true) {
    if (peer.isBot) return;
    if ((callSession && callSession.status !== 'ended') || joinedGroupCallConvId) return;
    setCallSession({
      callId: 'pending',
      conversationId,
      direction: 'outgoing',
      status: 'ringing',
      peer,
      video,
    });
    onSendWs({
      type: 'call:invite',
      conversationId,
      targetUid: peer.uid,
      video,
    });
  }

  function handleStartGroupCall(conversationId: string, video: boolean) {
    if (callSession && callSession.status !== 'ended') {
      setGroupCallError('End your current call before starting a group call.');
      return;
    }
    if (joinedGroupCallConvId && joinedGroupCallConvId !== conversationId) {
      setGroupCallError('Leave your current group call first.');
      return;
    }
    const existing = activeGroupCallsByConv[conversationId];
    if (existing) {
      onSendWs({ type: 'group-call:join', conversationId, video });
      setIncomingGroupCall((prev) =>
        prev && prev.call.conversationId === conversationId ? null : prev,
      );
      return;
    }
    onSendWs({ type: 'group-call:start', conversationId, video });
  }

  function handleJoinGroupCall(conversationId: string, video: boolean) {
    if (callSession && callSession.status !== 'ended') {
      setGroupCallError('End your current call before joining a group call.');
      return;
    }
    if (joinedGroupCallConvId && joinedGroupCallConvId !== conversationId) {
      setGroupCallError('Leave your current group call first.');
      return;
    }
    setIncomingGroupCall((prev) =>
      prev && prev.call.conversationId === conversationId ? null : prev,
    );
    onSendWs({ type: 'group-call:join', conversationId, video });
  }

  async function handleCreateGroup(payload: {
    name: string;
    topic?: string;
    memberUserIds: string[];
    wallpaper: string;
    customWallpaperFile?: File | null;
    customAvatarFile?: File | null;
    includeBot: boolean;
    botChatEnabled: boolean;
    botPrompt: string;
    botVoiceEnabled: boolean;
    botVoiceName: BotVoiceName;
    botModerationEnabled: boolean;
    restrictedKeywords: string;
  }) {
    const { conversationId } = await api.createGroup(token, {
      name: payload.name,
      topic: payload.topic,
      memberUserIds: payload.memberUserIds,
      wallpaper: payload.wallpaper,
      includeBot: payload.includeBot,
      botChatEnabled: payload.botChatEnabled,
      botPrompt: payload.botPrompt,
      botVoiceEnabled: payload.botVoiceEnabled,
      botVoiceName: payload.botVoiceName,
      botModerationEnabled: payload.botModerationEnabled,
      restrictedKeywords: payload.restrictedKeywords,
    });
    if (payload.customWallpaperFile) {
      await api.uploadConversationWallpaper(token, conversationId, payload.customWallpaperFile);
    }
    if (payload.customAvatarFile) {
      await api.uploadConversationAvatar(token, conversationId, payload.customAvatarFile);
    }
    await loadConversations();
    setActiveConvId(conversationId);
    setMainMode('chat');
    setSidebarTab('groups');
    setMobileShowDetail(true);
  }

  async function handleLoadMoreMembers() {
    if (!activeConvId || !membersMeta.hasMore || membersMeta.nextOffset === null) return;
    await loadActiveMembers(activeConvId, {
      q: memberSearch,
      offset: membersMeta.nextOffset,
      append: true,
    });
  }

  async function handleLoadOlder() {
    if (!activeConvId) return;
    const current = messagesByConv[activeConvId] ?? [];
    if (current.length === 0) return;
    setLoadingOlder(true);
    try {
      const res = await api.getMessages(token, activeConvId, {
        limit: 60,
        before: current[0].createdAt,
      });
      setMessagesByConv((prev) => {
        const list = prev[activeConvId] ?? [];
        const existingIds = new Set(list.map((m) => m.id));
        const older = res.messages.filter((m) => !existingIds.has(m.id));
        return { ...prev, [activeConvId]: [...older, ...list] };
      });
      setHasMoreByConv((prev) => ({ ...prev, [activeConvId]: res.messages.length >= 60 }));
    } finally {
      setLoadingOlder(false);
    }
  }

  async function handleSendMessage(body: string, replyToId: string | null) {
    if (!activeConvId) return;
    const { message } = await api.sendMessage(token, activeConvId, { body, replyToId });
    setMessagesByConv((prev) => {
      const list = prev[activeConvId] ?? [];
      if (list.some((m) => m.id === message.id)) return prev;
      return { ...prev, [activeConvId]: [...list, message] };
    });
  }

  async function handleSendVoicemail(payload: {
    blob: Blob;
    mimeType: string;
    durationMs: number;
    replyToId: string | null;
  }) {
    if (!activeConvId) return;
    const { message } = await api.sendVoicemail(token, activeConvId, payload);
    setMessagesByConv((prev) => {
      const list = prev[activeConvId] ?? [];
      if (list.some((m) => m.id === message.id)) return prev;
      return { ...prev, [activeConvId]: [...list, message] };
    });
  }

  async function handleSendMedia(payload: {
    file: File;
    caption: string;
    viewOnce: boolean;
    replyToId: string | null;
  }) {
    if (!activeConvId) return;
    const { message } = await api.sendMedia(token, activeConvId, payload);
    setMessagesByConv((prev) => {
      const list = prev[activeConvId] ?? [];
      if (list.some((m) => m.id === message.id)) return prev;
      return { ...prev, [activeConvId]: [...list, message] };
    });
  }

  function handleViewOnceConsumed(messageId: string) {
    if (!activeConvId) return;
    const convType = activeConversation?.type;
    setMessagesByConv((prev) => {
      const list = prev[activeConvId];
      if (!list) return prev;
      return {
        ...prev,
        [activeConvId]: list.map((m) =>
          m.id === messageId
            ? {
                ...m,
                viewedByMe: true,
                mediaExpired: convType === 'dm' ? true : m.mediaExpired,
              }
            : m,
        ),
      };
    });
  }

  async function handleEditMessage(messageId: string, body: string) {
    const { message } = await api.editMessage(token, messageId, body);
    setMessagesByConv((prev) => {
      const list = prev[message.conversationId];
      if (!list) return prev;
      return {
        ...prev,
        [message.conversationId]: list.map((m) => (m.id === message.id ? message : m)),
      };
    });
  }

  async function handleDeleteMessage(messageId: string) {
    await api.deleteMessage(token, messageId);
  }

  async function handleModerateMessage(messageId: string) {
    await api.moderateMessage(token, messageId);
    setDrawerRefreshKey((k) => k + 1);
  }

  function handleTyping(isTyping: boolean) {
    if (!activeConvId) return;
    onSendWs({
      type: isTyping ? 'typing:start' : 'typing:stop',
      conversationId: activeConvId,
    });
  }

  async function handleSaveAutoReply(settings: AutoReplySettings) {
    const res = await api.updateAutoReplySettings(token, settings);
    onUpdateAutoReply(res.settings);
  }

  function formatLastPreview(conv: ConversationSummary): string {
    const lm = conv.lastMessage;
    if (!lm) {
      if (conv.type === 'dm' && conv.peer) {
        return conv.peer.isBot ? 'AI Assistant · Contextual replies' : `@${conv.peer.userId}`;
      }
      return conv.topic || 'No messages yet';
    }
    if (lm.messageType === 'call' || lm.messageType === 'moderation') return lm.body;
    if (!userPrefs.notifyPreviews && conv.unreadCount > 0 && lm.senderUid !== user.uid) {
      return conv.unreadCount === 1 ? '1 new message' : `${conv.unreadCount} new messages`;
    }
    const text =
      lm.messageType === 'voicemail'
        ? (() => {
            const trimmed = (lm.body || '').trim();
            const isGeneric = /^(?:voicemail|voice message)(?:\s*\([^)]*\))?$/i.test(trimmed);
            return trimmed && !isGeneric
              ? `Audio: ${trimmed}`
              : `Voice message (${formatDurationMs(lm.audioDurationMs)})`;
          })()
        : lm.messageType === 'image'
          ? lm.viewOnce
            ? 'View once photo'
            : lm.body
              ? `Photo: ${lm.body}`
              : 'Photo'
          : lm.messageType === 'video'
            ? lm.viewOnce
              ? 'View once video'
              : lm.body
                ? `Video: ${lm.body}`
                : 'Video'
            : lm.body;
    if (lm.isAutoReply) return `Auto-reply: ${text}`;
    if (lm.senderUid === user.uid) return `You: ${text}`;
    if (conv.type === 'dm') return text;
    return `@${lm.senderUserId}: ${text}`;
  }

  const searchPlaceholder =
    sidebarTab === 'groups'
      ? 'Search groups...'
      : sidebarTab === 'calls'
        ? 'Search call history...'
        : 'Search chats...';

  function renderConversationItem(conv: ConversationSummary, showMemberMeta = false) {
    const isActive = mainMode === 'chat' && conv.id === activeConvId;
    const label = conv.name;
    const preview = formatLastPreview(conv);
    const liveCall = conv.type !== 'dm' ? (activeGroupCallsByConv[conv.id] ?? null) : null;
    const storyGroup =
      conv.type === 'dm'
        ? conv.peer
          ? (profileStoryByUid.get(conv.peer.uid) ?? null)
          : null
        : (groupStoryByConvId.get(conv.id) ?? null);
    const ringState = storyGroup ? (storyGroup.hasUnseen ? 'unseen' : 'seen') : 'none';

    return (
      <li key={conv.id}>
        <div
          className={`w-full px-4 py-2.5 flex items-center gap-3 transition-colors ${
            isActive ? 'bg-brand-tint/80' : 'hover:bg-surface-muted'
          }`}
        >
          {storyGroup ? (
            <button
              type="button"
              onClick={() =>
                setStatusViewerState({
                  pool: conv.type === 'dm' ? 'profile' : 'group',
                  initialKey: storyGroup.key,
                })
              }
              aria-label={`View ${label} status updates`}
              title={`View status (${storyGroup.totalCount})`}
              className="rounded-full shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              <Avatar
                seed={conv.peer?.uid ?? conv.id}
                label={conv.name}
                kind={
                  conv.type === 'dm'
                    ? conv.peer?.isBot
                      ? 'bot'
                      : 'user'
                    : conv.type
                }
                avatarFile={
                  conv.type === 'dm'
                    ? (conv.peer?.avatarFile ?? conv.avatarFile ?? null)
                    : (conv.avatarFile ?? null)
                }
                token={token}
                online={conv.peer?.online}
                storyRing={ringState}
              />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setActiveConvId(conv.id);
                setMainMode('chat');
                setMobileShowDetail(true);
              }}
              tabIndex={-1}
              aria-hidden="true"
              className="rounded-full shrink-0"
            >
              <Avatar
                seed={conv.peer?.uid ?? conv.id}
                label={conv.name}
                kind={
                  conv.type === 'dm'
                    ? conv.peer?.isBot
                      ? 'bot'
                      : 'user'
                    : conv.type
                }
                avatarFile={
                  conv.type === 'dm'
                    ? (conv.peer?.avatarFile ?? conv.avatarFile ?? null)
                    : (conv.avatarFile ?? null)
                }
                token={token}
                online={conv.peer?.online}
              />
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setActiveConvId(conv.id);
              setMainMode('chat');
              setMobileShowDetail(true);
            }}
            className="min-w-0 flex-1 text-left py-0.5"
          >
            <div className="flex items-baseline justify-between gap-2">
              <span
                className={`text-sm truncate ${
                  conv.unreadCount > 0 || isActive
                    ? 'font-semibold text-ink'
                    : 'font-medium text-ink'
                }`}
              >
                {label}
                {conv.peer?.isBot ? (
                  <span className="ml-1.5 text-[11px] font-normal text-brand-deep">· Bot</span>
                ) : liveCall ? (
                  <span className="ml-1.5 text-[11px] font-medium text-brand-deep">
                    · Live call
                  </span>
                ) : null}
              </span>
              <span className="text-[11px] font-mono tabular-nums text-ink-muted shrink-0">
                {formatConversationTime(conv.lastMessage?.createdAt ?? conv.updatedAt)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 mt-0.5">
              <p
                className={`text-xs truncate ${
                  conv.unreadCount > 0 ? 'font-medium text-ink' : 'text-ink-muted'
                }`}
              >
                {showMemberMeta ? (
                  <>
                    <span className="tabular-nums">
                      {conv.memberCount.toLocaleString()}{' '}
                      {conv.memberCount === 1 ? 'member' : 'members'}
                    </span>
                    {' · '}
                    {preview}
                  </>
                ) : (
                  preview
                )}
              </p>
              {conv.unreadCount > 0 && (
                <span className="font-mono text-[11px] font-semibold tabular-nums text-brand-deep shrink-0">
                  {conv.unreadCount}
                </span>
              )}
            </div>
          </button>
        </div>
      </li>
    );
  }

  return (
    <div className="h-dvh w-full flex overflow-hidden bg-canvas">
      {/* Left Sidebar with WhatsApp-style bottom navigation bar */}
      <aside
        className={`${
          mobileShowDetail ? 'hidden md:flex' : 'flex'
        } w-full md:w-[324px] lg:w-[344px] shrink-0 flex-col bg-surface border-r border-hairline h-full`}
      >
        {/* Compact Top Brand Header (56px mobile, 64px desktop to align with thread header) */}
        <div className="h-14 md:h-16 px-4 border-b border-hairline flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/assets/aistudio/IMG_0239_83a4d31c.jpeg"
              alt="CyberKing"
              className="w-8 h-8 rounded-lg object-cover ring-1 ring-hairline shrink-0"
            />
            <div className="flex items-baseline gap-1.5 min-w-0">
              <span
                className={`font-display text-lg font-bold tracking-tight whitespace-nowrap ${
                  theme === 'neon' ? 'neon-text-glow' : 'text-ink'
                }`}
              >
                CyberKing
              </span>
              {sidebarTab !== 'chats' && (
                <span className="text-xs font-medium text-ink-muted truncate">
                  ·{' '}
                  {sidebarTab === 'groups'
                    ? 'Groups'
                    : sidebarTab === 'profile'
                      ? 'Profile'
                      : 'Calls'}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => openStatusComposer(null)}
              aria-label="Post a status update"
              title="New status update"
              className="h-9 w-9 rounded-lg hover:bg-canvas text-ink-secondary hover:text-ink inline-flex items-center justify-center transition-colors shrink-0"
            >
              <Camera className="w-[18px] h-[18px]" />
            </button>
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={
                theme === 'neon'
                  ? 'Theme: Neon Matrix (click for Dark)'
                  : theme === 'dark'
                    ? 'Theme: Dark (click for Light)'
                    : 'Theme: Light (click for Neon Matrix)'
              }
              title={
                theme === 'neon'
                  ? 'Theme: Neon Matrix · Switch to Dark'
                  : theme === 'dark'
                    ? 'Theme: Dark · Switch to Light'
                    : 'Theme: Light · Switch to Neon Matrix'
              }
              className={`h-9 w-9 rounded-lg hover:bg-canvas inline-flex items-center justify-center transition-colors shrink-0 ${
                theme === 'neon'
                  ? 'text-[#00ffcc] hover:bg-[#00ffcc]/10'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              {theme === 'neon' ? (
                <Terminal className="w-[18px] h-[18px]" />
              ) : theme === 'dark' ? (
                <Sun className="w-[18px] h-[18px]" />
              ) : (
                <Moon className="w-[18px] h-[18px]" />
              )}
            </button>
            {user.isAdmin && (
              <button
                type="button"
                onClick={() => {
                  setMainMode('approvals');
                  setMobileShowDetail(true);
                }}
                aria-label="Open admin console"
                title={
                  adminAlertCount > 0
                    ? `Admin console (${adminAlertCount} pending)`
                    : 'Admin console'
                }
                className={`relative h-9 w-9 rounded-lg inline-flex items-center justify-center transition-colors shrink-0 ${
                  mainMode === 'approvals'
                    ? 'bg-brand-tint text-brand-deep'
                    : 'hover:bg-canvas text-ink-secondary hover:text-ink'
                }`}
              >
                <ShieldCheck className="w-[18px] h-[18px]" />
                {adminAlertCount > 0 && (
                  <span className="absolute top-1 right-1 min-w-[14px] h-[14px] px-0.5 rounded-full bg-brand text-white text-[9px] font-mono font-bold tabular-nums flex items-center justify-center">
                    {adminAlertCount > 9 ? '9+' : adminAlertCount}
                  </span>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => setNewChatOpen(true)}
              aria-label="Start a new chat"
              title="New chat"
              className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-brand hover:bg-brand-strong text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0 ml-0.5"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={2.4} />
              <span>New</span>
            </button>
          </div>
        </div>

        {/* Search bar (shown on Chats, Groups, Calls) */}
        {sidebarTab !== 'profile' && (
          <div className="px-3 py-2.5 border-b border-hairline-subtle shrink-0">
            <div className="relative">
              <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={searchPlaceholder}
                className="w-full h-9 pl-9 pr-3 rounded-lg bg-canvas border border-transparent text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:bg-surface focus:border-brand transition-colors"
              />
            </div>
          </div>
        )}

        {/* Scrollable body per active bottom tab */}
        <div className="flex-1 overflow-y-auto scroll-quiet">
          {sidebarTab === 'profile' ? (
            <ProfileTabView
              token={token}
              user={user}
              wsConnected={wsConnected}
              theme={theme}
              myStatusGroup={myStatusGroup}
              hasGroups={groupConversations.length > 0}
              adminAlertCount={adminAlertCount}
              onSetTheme={onSetTheme}
              onOpenAutoReply={() => setAutoReplyOpen(true)}
              onOpenSecurity={() => setSecurityOpen(true)}
              onOpenAdmin={() => {
                setMainMode('approvals');
                setMobileShowDetail(true);
              }}
              onLogout={onLogout}
              onUpdateProfile={async (payload) => {
                const res = await api.updateProfile(token, payload);
                onUpdateUser(res.user);
                await loadDirectory();
              }}
              onUploadProfileWallpaper={async (file) => {
                const res = await api.uploadProfileWallpaper(token, file);
                onUpdateUser(res.user);
                await loadDirectory();
              }}
              onUploadProfileAvatar={async (file) => {
                const res = await api.uploadProfileAvatar(token, file);
                onUpdateUser(res.user);
                await Promise.all([loadDirectory(), loadConversations(), loadStatuses()]);
                setDrawerRefreshKey((k) => k + 1);
              }}
              onDeleteProfileAvatar={async () => {
                const res = await api.deleteProfileAvatar(token);
                onUpdateUser(res.user);
                await Promise.all([loadDirectory(), loadConversations(), loadStatuses()]);
                setDrawerRefreshKey((k) => k + 1);
              }}
              onUpdatePreferences={async (partial) => {
                const res = await api.updatePreferences(token, partial);
                onUpdateUser(res.user);
              }}
              onUnblockUser={async (uid) => {
                await api.unblockUser(token, uid);
                await loadDirectory();
                await loadConversations();
                await loadStatuses();
                setDrawerRefreshKey((k) => k + 1);
              }}
              onOpenStatusComposer={openStatusComposer}
              onOpenMyStatus={(itemId) => {
                if (!myStatusGroup) return;
                setStatusViewerState({
                  pool: 'profile',
                  initialKey: myStatusGroup.key,
                  initialItemId: itemId ?? null,
                });
              }}
              onDeleteStatus={handleDeleteStatus}
            />
          ) : sidebarTab === 'groups' ? (
            <div className="py-1.5">
              {/* Groups action bar */}
              <div className="px-3.5 pt-1 pb-2.5 flex items-center gap-1.5 border-b border-hairline-subtle">
                <button
                  type="button"
                  onClick={() => {
                    setMainMode('create-group');
                    setDrawerTarget(null);
                    setMobileShowDetail(true);
                  }}
                  className="flex-1 h-8 px-2 rounded-lg bg-brand hover:bg-brand-strong text-white text-xs font-medium inline-flex items-center justify-center gap-1 transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" strokeWidth={2.4} />
                  <span>New group</span>
                </button>
                <button
                  type="button"
                  onClick={() => setJoinGroupOpen(true)}
                  className="flex-1 h-8 px-2 rounded-lg border border-hairline-strong bg-surface hover:bg-canvas text-ink text-xs font-medium inline-flex items-center justify-center gap-1 transition-colors whitespace-nowrap shrink-0"
                >
                  <Link2 className="w-3.5 h-3.5 text-brand" />
                  <span>Join link</span>
                </button>
                {groupConversations.length > 0 && (
                  <button
                    type="button"
                    onClick={() => openStatusComposer('__pick_group__')}
                    title="Post a group status update"
                    aria-label="Post a group status update"
                    className="h-8 px-2.5 rounded-lg border border-hairline-strong bg-surface hover:bg-canvas text-ink text-xs font-medium inline-flex items-center justify-center gap-1 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Camera className="w-3.5 h-3.5 text-brand" />
                    <span>Status</span>
                  </button>
                )}
              </div>

              {/* Group status stories strip */}
              {groupStories.length > 0 && !search && (
                <div className="px-3.5 py-2.5 border-b border-hairline-subtle">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[11px] font-medium text-ink-muted">
                      Group status
                    </span>
                    <span className="text-[11px] text-ink-muted tabular-nums">
                      {groupStories.length} active
                    </span>
                  </div>
                  <div className="flex items-start gap-3 overflow-x-auto scroll-quiet pb-1 pt-0.5 px-0.5">
                    {groupStories.map((grp) => (
                      <button
                        key={grp.key}
                        type="button"
                        onClick={() =>
                          setStatusViewerState({
                            pool: 'group',
                            initialKey: grp.key,
                          })
                        }
                        className="flex flex-col items-center gap-1.5 w-14 shrink-0 group focus-visible:outline-none"
                      >
                        <Avatar
                          seed={grp.conversationId ?? grp.key}
                          label={grp.label}
                          size="md"
                          kind={grp.conversationType ?? 'group'}
                          avatarFile={grp.avatarFile}
                          token={token}
                          storyRing={grp.hasUnseen ? 'unseen' : 'seen'}
                        />
                        <span className="text-[11px] text-ink-secondary group-hover:text-ink truncate w-full text-center leading-tight">
                          {grp.label}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {filteredGroups.length === 0 ? (
                <div className="px-5 py-10 text-center">
                  <p className="text-sm text-ink-muted">
                    {search ? 'No groups match your search.' : 'No groups yet.'}
                  </p>
                  {!search && (
                    <p className="mt-1 text-xs text-ink-muted">
                      Create a group for up to {MAX_GROUP_MEMBERS.toLocaleString()} members or join
                      with an invite link.
                    </p>
                  )}
                </div>
              ) : (
                <ul className="pt-1">
                  {filteredGroups.map((conv) => renderConversationItem(conv, true))}
                </ul>
              )}
            </div>
          ) : sidebarTab === 'calls' ? (
            <div className="py-1.5">
              {/* Calls All / Missed / Group filter bar */}
              <div className="px-3.5 pt-1.5 pb-2.5 flex items-center justify-between gap-2 border-b border-hairline-subtle">
                <div
                  role="tablist"
                  aria-label="Filter call history"
                  className="grid grid-cols-3 p-0.5 rounded-lg bg-canvas border border-hairline w-[212px]"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={callsFilter === 'all'}
                    onClick={() => setCallsFilter('all')}
                    className={`py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      callsFilter === 'all'
                        ? 'bg-surface text-ink shadow-xs'
                        : 'text-ink-secondary hover:text-ink'
                    }`}
                  >
                    All
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={callsFilter === 'missed'}
                    onClick={() => setCallsFilter('missed')}
                    className={`py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      callsFilter === 'missed'
                        ? 'bg-surface text-ink shadow-xs'
                        : 'text-ink-secondary hover:text-ink'
                    }`}
                  >
                    Missed
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={callsFilter === 'group'}
                    onClick={() => setCallsFilter('group')}
                    className={`py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      callsFilter === 'group'
                        ? 'bg-surface text-ink shadow-xs'
                        : 'text-ink-secondary hover:text-ink'
                    }`}
                  >
                    Groups
                  </button>
                </div>
                <span className="text-[11px] text-ink-muted tabular-nums whitespace-nowrap">
                  {filteredCalls.length} {filteredCalls.length === 1 ? 'call' : 'calls'}
                </span>
              </div>

              {callsLoading && callLogs.length === 0 ? (
                <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-ink-muted">
                  <Loader2 className="w-5 h-5 animate-spin text-brand" />
                  <span>Loading call history...</span>
                </div>
              ) : filteredCalls.length === 0 ? (
                <div className="px-5 py-10 text-center">
                  <p className="text-sm text-ink-muted">
                    {search
                      ? 'No calls match your search.'
                      : callsFilter === 'missed'
                        ? 'No missed calls.'
                        : callsFilter === 'group'
                          ? 'No group calls yet.'
                          : 'No call history yet.'}
                  </p>
                  {!search && callsFilter === 'all' && (
                    <button
                      type="button"
                      onClick={() => setSidebarTab('chats')}
                      className="mt-3 text-xs font-medium text-brand-deep hover:underline"
                    >
                      Open chats
                    </button>
                  )}
                </div>
              ) : (
                <ul className="pt-1">
                  {filteredCalls.map((call) => {
                    const isMissedAlert =
                      call.direction === 'incoming' &&
                      (call.status === 'missed' ||
                        call.status === 'timeout' ||
                        call.status === 'offline' ||
                        call.status === 'cancelled');
                    const isBlocked = blockedUidSet.has(call.peerUid);

                    const isGroupCall = Boolean(call.isGroup);
                    const matchedGroup = isGroupCall
                      ? conversations.find((c) => c.id === call.conversationId) ?? null
                      : null;
                    const rowTitle = isGroupCall
                      ? (call.conversationName || matchedGroup?.name || 'Group call')
                      : call.peerDisplayName;
                    const callModeLabel = call.video ? 'Video' : 'Voice';

                    return (
                      <li
                        key={call.id}
                        className="px-4 py-2.5 flex items-center gap-1.5 hover:bg-surface-muted transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (
                              call.conversationId &&
                              conversations.some((c) => c.id === call.conversationId)
                            ) {
                              setActiveConvId(call.conversationId);
                              setMainMode('chat');
                              setMobileShowDetail(true);
                            } else if (!isGroupCall) {
                              void handleOpenDm(call.peerUserId);
                            }
                          }}
                          className="flex items-center gap-3 min-w-0 flex-1 text-left"
                        >
                          <Avatar
                            seed={isGroupCall ? call.conversationId : call.peerUid}
                            label={rowTitle}
                            kind={isGroupCall ? 'group' : call.peerIsBot ? 'bot' : 'user'}
                            avatarFile={
                              isGroupCall
                                ? (matchedGroup?.avatarFile ?? null)
                                : (call.peerAvatarFile ?? null)
                            }
                            token={token}
                            online={!isGroupCall && call.peerOnline && !isBlocked}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-baseline justify-between gap-2">
                              <span
                                className={`text-sm font-medium truncate ${
                                  isMissedAlert ? 'text-rose-700 dark:text-rose-400' : 'text-ink'
                                }`}
                              >
                                {rowTitle}
                              </span>
                              <span
                                title={new Date(call.createdAt).toLocaleString()}
                                className="text-[11px] font-mono tabular-nums text-ink-muted shrink-0"
                              >
                                {formatConversationTime(call.createdAt)}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 text-xs text-ink-muted mt-0.5 truncate">
                              {isMissedAlert ? (
                                <PhoneMissed className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                              ) : call.direction === 'outgoing' ? (
                                <PhoneOutgoing className="w-3.5 h-3.5 text-brand shrink-0" />
                              ) : (
                                <PhoneIncoming className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                              )}
                              <span className="truncate tabular-nums">
                                {isGroupCall
                                  ? `Group ${callModeLabel.toLowerCase()} · `
                                  : `${callModeLabel} · `}
                                {formatCallStatusLabel(call)}
                                {isGroupCall
                                  ? (() => {
                                      const count =
                                        groupCallParticipantsByKey.get(
                                          `g:${call.conversationId}:${call.createdAt}`,
                                        ) ?? 1;
                                      return count > 1 ? ` · ${count} joined` : '';
                                    })()
                                  : ''}
                              </span>
                            </div>
                          </div>
                        </button>

                        {!isGroupCall && !isBlocked && !call.peerIsBot && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                void handleCallFromDirectory(
                                  {
                                    uid: call.peerUid,
                                    userId: call.peerUserId,
                                    displayName: call.peerDisplayName,
                                    isBot: false,
                                  },
                                  false,
                                )
                              }
                              aria-label={`Voice call ${call.peerDisplayName}`}
                              title={`Voice call ${call.peerDisplayName}`}
                              className="w-8 h-8 rounded-lg flex items-center justify-center text-brand-deep hover:bg-brand-tint transition-colors shrink-0"
                            >
                              <Phone className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void handleCallFromDirectory(
                                  {
                                    uid: call.peerUid,
                                    userId: call.peerUserId,
                                    displayName: call.peerDisplayName,
                                    isBot: false,
                                  },
                                  true,
                                )
                              }
                              aria-label={`Video call ${call.peerDisplayName}`}
                              title={`Video call ${call.peerDisplayName}`}
                              className="w-8 h-8 rounded-lg flex items-center justify-center text-brand-deep hover:bg-brand-tint transition-colors shrink-0"
                            >
                              <Video className="w-4 h-4" />
                            </button>
                          </>
                        )}
                        {isGroupCall && matchedGroup && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleStartGroupCall(matchedGroup.id, false)}
                              aria-label={`Voice call ${rowTitle}`}
                              title={`Voice call ${rowTitle}`}
                              className="w-8 h-8 rounded-lg flex items-center justify-center text-brand-deep hover:bg-brand-tint transition-colors shrink-0"
                            >
                              <Phone className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleStartGroupCall(matchedGroup.id, true)}
                              aria-label={`Video call ${rowTitle}`}
                              title={`Video call ${rowTitle}`}
                              className="w-8 h-8 rounded-lg flex items-center justify-center text-brand-deep hover:bg-brand-tint transition-colors shrink-0"
                            >
                              <Video className="w-4 h-4" />
                            </button>
                          </>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          ) : (
            <div className="py-1.5">
              {/* WhatsApp-style Status Stories Strip (profiles + groups) */}
              {!search && (
                <div className="px-3.5 pt-1 pb-2.5 border-b border-hairline-subtle">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[11px] font-medium text-ink-muted">Status</span>
                    <button
                      type="button"
                      onClick={() => openStatusComposer(null)}
                      className="text-[11px] font-medium text-brand-deep hover:underline whitespace-nowrap"
                    >
                      Add update
                    </button>
                  </div>
                  <div className="flex items-start gap-3 overflow-x-auto scroll-quiet pb-1 pt-0.5 px-0.5">
                    {/* My status tile */}
                    <div className="flex flex-col items-center gap-1.5 w-14 shrink-0">
                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => {
                            if (myStatusGroup) {
                              setStatusViewerState({
                                pool: 'all',
                                initialKey: myStatusGroup.key,
                              });
                            } else {
                              openStatusComposer(null);
                            }
                          }}
                          aria-label={
                            myStatusGroup ? 'View your status updates' : 'Add a status update'
                          }
                          className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                        >
                          <Avatar
                            seed={user.uid}
                            label={user.displayName}
                            size="md"
                            avatarFile={user.avatarFile}
                            token={token}
                            storyRing={myStatusGroup ? 'unseen' : 'none'}
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => openStatusComposer(null)}
                          aria-label="Add new status"
                          title="Add status"
                          className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-brand hover:bg-brand-strong text-white ring-2 ring-surface flex items-center justify-center"
                        >
                          <Plus className="w-2.5 h-2.5" strokeWidth={3} />
                        </button>
                      </div>
                      <span className="text-[11px] text-ink-secondary truncate w-full text-center leading-tight">
                        My status
                      </span>
                    </div>

                    {/* Contacts & group story rings */}
                    {combinedStoryGroups
                      .filter((g) => !g.isSelf)
                      .map((grp) => (
                        <button
                          key={grp.key}
                          type="button"
                          onClick={() =>
                            setStatusViewerState({
                              pool: 'all',
                              initialKey: grp.key,
                            })
                          }
                          className="flex flex-col items-center gap-1.5 w-14 shrink-0 group focus-visible:outline-none"
                        >
                          <Avatar
                            seed={
                              grp.scope === 'group'
                                ? (grp.conversationId ?? grp.key)
                                : (grp.ownerUid ?? grp.key)
                            }
                            label={grp.label}
                            size="md"
                            kind={
                              grp.scope === 'group'
                                ? (grp.conversationType ?? 'group')
                                : 'user'
                            }
                            avatarFile={grp.avatarFile ?? null}
                            token={token}
                            storyRing={grp.hasUnseen ? 'unseen' : 'seen'}
                          />
                          <span
                            className={`text-[11px] truncate w-full text-center leading-tight ${
                              grp.hasUnseen
                                ? 'text-ink font-medium'
                                : 'text-ink-muted group-hover:text-ink'
                            }`}
                          >
                            {grp.label}
                          </span>
                        </button>
                      ))}
                  </div>
                </div>
              )}

              {filteredConversations.length === 0 ? (
                <div className="px-5 py-10 text-center">
                  <p className="text-sm text-ink-muted">
                    {search ? 'No conversations match your search.' : 'No conversations yet.'}
                  </p>
                  {!search && (
                    <button
                      type="button"
                      onClick={() => setNewChatOpen(true)}
                      className="mt-3 text-xs font-medium text-brand-deep hover:underline"
                    >
                      Start a conversation
                    </button>
                  )}
                </div>
              ) : (
                <ul className="pt-1">
                  {filteredConversations.map((conv) => renderConversationItem(conv, false))}
                </ul>
              )}
            </div>
          )}
        </div>

        {/* WhatsApp-style Bottom Navigation Bar: Chats · Groups · Profile · Calls */}
        <nav
          role="tablist"
          aria-label="Primary navigation"
          className="h-[60px] px-1 border-t border-hairline bg-surface/95 backdrop-blur-md grid grid-cols-4 items-center shrink-0"
        >
          <button
            type="button"
            role="tab"
            aria-selected={sidebarTab === 'chats'}
            onClick={() => {
              setSidebarTab('chats');
              if (mainMode === 'approvals') setMainMode('chat');
            }}
            className="min-h-[48px] flex flex-col items-center justify-center gap-0.5 text-[11px] leading-tight transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand rounded-lg"
          >
            <span
              className={`relative px-3.5 py-1 rounded-full flex items-center justify-center transition-colors ${
                sidebarTab === 'chats'
                  ? 'bg-brand-tint text-brand-deep'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              <MessageSquare
                className="w-[18px] h-[18px] shrink-0"
                strokeWidth={sidebarTab === 'chats' ? 2.3 : 1.9}
              />
              {totalChatsUnread > 0 && (
                <span className="absolute -top-0.5 right-1 min-w-[15px] h-[15px] px-1 rounded-full bg-brand text-white text-[9px] font-mono font-bold tabular-nums flex items-center justify-center">
                  {totalChatsUnread > 99 ? '99+' : totalChatsUnread}
                </span>
              )}
            </span>
            <span
              className={
                sidebarTab === 'chats' ? 'font-semibold text-ink' : 'font-medium text-ink-secondary'
              }
            >
              Chats
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={sidebarTab === 'groups'}
            onClick={() => {
              setSidebarTab('groups');
              if (mainMode === 'approvals') setMainMode('chat');
            }}
            className="min-h-[48px] flex flex-col items-center justify-center gap-0.5 text-[11px] leading-tight transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand rounded-lg"
          >
            <span
              className={`relative px-3.5 py-1 rounded-full flex items-center justify-center transition-colors ${
                sidebarTab === 'groups'
                  ? 'bg-brand-tint text-brand-deep'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              <Users
                className="w-[18px] h-[18px] shrink-0"
                strokeWidth={sidebarTab === 'groups' ? 2.3 : 1.9}
              />
              {totalGroupsUnread > 0 && (
                <span className="absolute -top-0.5 right-1 min-w-[15px] h-[15px] px-1 rounded-full bg-brand text-white text-[9px] font-mono font-bold tabular-nums flex items-center justify-center">
                  {totalGroupsUnread > 99 ? '99+' : totalGroupsUnread}
                </span>
              )}
            </span>
            <span
              className={
                sidebarTab === 'groups'
                  ? 'font-semibold text-ink'
                  : 'font-medium text-ink-secondary'
              }
            >
              Groups
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={sidebarTab === 'profile'}
            onClick={() => setSidebarTab('profile')}
            className="min-h-[48px] flex flex-col items-center justify-center gap-0.5 text-[11px] leading-tight transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand rounded-lg"
          >
            <span
              className={`px-3.5 py-1 rounded-full flex items-center justify-center transition-colors ${
                sidebarTab === 'profile'
                  ? 'bg-brand-tint text-brand-deep'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              <CircleUserRound
                className="w-[18px] h-[18px] shrink-0"
                strokeWidth={sidebarTab === 'profile' ? 2.3 : 1.9}
              />
            </span>
            <span
              className={
                sidebarTab === 'profile'
                  ? 'font-semibold text-ink'
                  : 'font-medium text-ink-secondary'
              }
            >
              Profile
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={sidebarTab === 'calls'}
            onClick={() => {
              setSidebarTab('calls');
              void loadCallLogs();
            }}
            className="min-h-[48px] flex flex-col items-center justify-center gap-0.5 text-[11px] leading-tight transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand rounded-lg"
          >
            <span
              className={`px-3.5 py-1 rounded-full flex items-center justify-center transition-colors ${
                sidebarTab === 'calls'
                  ? 'bg-brand-tint text-brand-deep'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              <Phone
                className="w-[18px] h-[18px] shrink-0"
                strokeWidth={sidebarTab === 'calls' ? 2.3 : 1.9}
              />
            </span>
            <span
              className={
                sidebarTab === 'calls' ? 'font-semibold text-ink' : 'font-medium text-ink-secondary'
              }
            >
              Calls
            </span>
          </button>
        </nav>
      </aside>

      {/* Main Content Area */}
      <main
        className={`${
          mobileShowDetail ? 'flex' : 'hidden md:flex'
        } flex-1 min-w-0 h-full`}
      >
        {mainMode === 'approvals' && user.isAdmin ? (
          <AdminConsole
            token={token}
            currentUid={user.uid}
            users={adminUsers}
            reports={adminReports}
            loading={adminLoading}
            botAvatarFile={botAvatarFile}
            onUploadBotAvatar={async (file) => {
              await api.uploadAdminBotAvatar(token, file);
              await Promise.all([loadDirectory(), loadConversations(), loadStatuses()]);
              if (activeConvIdRef.current) {
                await loadActiveMembers(activeConvIdRef.current, { offset: 0, append: false });
              }
              setDrawerRefreshKey((k) => k + 1);
            }}
            onDeleteBotAvatar={async () => {
              await api.deleteAdminBotAvatar(token);
              await Promise.all([loadDirectory(), loadConversations(), loadStatuses()]);
              if (activeConvIdRef.current) {
                await loadActiveMembers(activeConvIdRef.current, { offset: 0, append: false });
              }
              setDrawerRefreshKey((k) => k + 1);
            }}
            onBackMobile={() => {
              setMobileShowDetail(false);
              setSidebarTab('chats');
            }}
            onApprove={async (uid) => {
              await api.approveUser(token, uid);
              await loadAdminUsers();
              await loadDirectory();
              await loadConversations();
            }}
            onRevoke={async (uid) => {
              await api.revokeUser(token, uid);
              await loadAdminUsers();
              await loadDirectory();
            }}
            onToggleRole={async (uid, nextIsAdmin) => {
              await api.setUserRole(token, uid, nextIsAdmin);
              await loadAdminUsers();
              await loadDirectory();
            }}
            onDelete={async (uid) => {
              await api.deleteUser(token, uid);
              await loadAdminUsers();
              await loadDirectory();
            }}
            onStartDm={async (handle) => {
              await handleOpenDm(handle);
            }}
            onIssueResetCode={async (uid) => {
              const issued = await api.issueAdminResetCode(token, uid);
              await loadAdminUsers();
              return issued;
            }}
            onDismissResetRequest={async (uid) => {
              await api.dismissAdminResetRequest(token, uid);
              await loadAdminUsers();
            }}
            onUpdateReportStatus={async (reportId, status) => {
              await api.updateAdminReportStatus(token, reportId, status);
              await loadAdminReports();
            }}
          />
        ) : mainMode === 'create-group' ? (
          <CreateGroupView
            token={token}
            currentUid={user.uid}
            users={directory}
            onCancel={() => {
              setMainMode('chat');
              setMobileShowDetail(false);
            }}
            onCreateGroup={handleCreateGroup}
          />
        ) : activeConversation ? (
          <ChatThread
            token={token}
            conversation={activeConversation}
            currentUser={user}
            messages={messagesByConv[activeConversation.id] ?? []}
            members={activeMembers}
            blockedUidSet={blockedUidSet}
            loading={loadingMsgs && !messagesByConv[activeConversation.id]}
            hasMore={Boolean(hasMoreByConv[activeConversation.id])}
            loadingOlder={loadingOlder}
            typingMembers={typingByConv[activeConversation.id] ?? []}
            infoOpen={infoOpen}
            onToggleInfo={handleToggleHeaderInfo}
            onInspectUser={openInspectUser}
            onBackMobile={() => setMobileShowDetail(false)}
            onLoadOlder={handleLoadOlder}
            onSend={handleSendMessage}
            onSendVoicemail={handleSendVoicemail}
            onSendMedia={handleSendMedia}
            onViewOnceConsumed={handleViewOnceConsumed}
            onEdit={handleEditMessage}
            onDelete={handleDeleteMessage}
            onModerateMessage={handleModerateMessage}
            onUnblockPeer={async (uid) => {
              await api.unblockUser(token, uid);
              await loadDirectory();
              await loadConversations();
              setDrawerRefreshKey((k) => k + 1);
            }}
            onTyping={handleTyping}
            onStartCall={handleStartCall}
            activeGroupCall={
              activeConversation.type !== 'dm'
                ? (activeGroupCallsByConv[activeConversation.id] ?? null)
                : null
            }
            onStartGroupCall={handleStartGroupCall}
            onJoinGroupCall={handleJoinGroupCall}
            onToggleDmBot={
              activeConversation.type === 'dm'
                ? async (enabled: boolean) => {
                    await api.updateConversation(token, activeConversation.id, {
                      botChatEnabled: enabled,
                    });
                    await loadConversations();
                    setDrawerRefreshKey((k) => k + 1);
                  }
                : undefined
            }
            onRequestMembers={() => {
              if (activeConversation) {
                void loadActiveMembers(activeConversation.id, { q: '', offset: 0, append: false });
              }
            }}
            activeStatusGroup={
              activeConversation.type === 'dm'
                ? activeConversation.peer
                  ? (profileStoryByUid.get(activeConversation.peer.uid) ?? null)
                  : null
                : (groupStoryByConvId.get(activeConversation.id) ?? null)
            }
            onViewStatus={() => {
              if (activeConversation.type === 'dm' && activeConversation.peer) {
                const grp = profileStoryByUid.get(activeConversation.peer.uid);
                if (grp) {
                  setStatusViewerState({ pool: 'profile', initialKey: grp.key });
                }
              } else if (activeConversation.type !== 'dm') {
                const grp = groupStoryByConvId.get(activeConversation.id);
                if (grp) {
                  setStatusViewerState({ pool: 'group', initialKey: grp.key });
                }
              }
            }}
            onPostGroupStatus={
              activeConversation.type !== 'dm'
                ? () => openStatusComposer(activeConversation.id)
                : undefined
            }
            neonTheme={theme === 'neon'}
          />
        ) : theme === 'neon' ? (
          <div className="relative flex-1 flex flex-col items-center justify-between overflow-hidden bg-[#040908] p-8">
            <img
              src="/assets/aistudio/IMG_0418_f02db0f6.jpeg"
              alt=""
              aria-hidden="true"
              referrerPolicy="no-referrer"
              className="absolute inset-0 w-full h-full object-cover object-center"
            />
            <div aria-hidden="true" className="absolute inset-0 bg-black/60" />
            <MatrixRainCanvas opacityClass="opacity-55" />

            <div />
            <div className="relative z-10 max-w-md w-full text-center bg-[#0b1012]/88 backdrop-blur-md border border-[#00ffcc]/30 neon-panel-glow rounded-2xl p-8">
              <h2 className="font-display text-xl font-bold neon-text-glow">
                Select a conversation
              </h2>
              <p className="mt-2 text-sm text-ink-secondary leading-relaxed">
                Choose a thread from the sidebar, start a private chat, or create a new group.
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setNewChatOpen(true)}
                  className="neon-send-btn h-10 px-4 rounded-lg text-sm font-semibold transition-all whitespace-nowrap"
                >
                  New chat
                </button>
                <button
                  type="button"
                  onClick={() => setMainMode('create-group')}
                  className="h-10 px-4 rounded-lg border border-[#00ffcc]/35 bg-[#121212]/90 hover:bg-[#00ffcc]/10 text-[#e8fff9] text-sm font-medium transition-colors whitespace-nowrap"
                >
                  New group
                </button>
                <button
                  type="button"
                  onClick={() => setJoinGroupOpen(true)}
                  className="h-10 px-4 rounded-lg border border-[#00ffcc]/35 bg-[#121212]/90 hover:bg-[#00ffcc]/10 text-[#e8fff9] text-sm font-medium transition-colors whitespace-nowrap"
                >
                  Join via link
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setNewChatOpen(true)}
              className="relative z-10 neon-chat-bar w-full max-w-xl px-6 py-3.5 text-center font-mono text-[15px] neon-text-glow hover:scale-[1.01] transition-transform"
            >
              Start a new encrypted chat...
            </button>
          </div>
        ) : (
          <div className="flex-1 flex items-center justify-center chat-canvas-pattern p-8">
            <div className="max-w-sm text-center bg-surface border border-hairline rounded-xl p-8">
              <h2 className="font-display text-lg font-bold text-ink">Select a conversation</h2>
              <p className="mt-1.5 text-sm text-ink-secondary">
                Choose a thread from the sidebar, start a direct message, or create a new group.
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setNewChatOpen(true)}
                  className="h-10 px-4 rounded-lg bg-brand hover:bg-brand-strong text-white text-sm font-medium transition-colors whitespace-nowrap"
                >
                  New chat
                </button>
                <button
                  type="button"
                  onClick={() => setMainMode('create-group')}
                  className="h-10 px-4 rounded-lg border border-hairline-strong bg-surface hover:bg-canvas text-ink text-sm font-medium transition-colors whitespace-nowrap"
                >
                  New group
                </button>
                <button
                  type="button"
                  onClick={() => setJoinGroupOpen(true)}
                  className="h-10 px-4 rounded-lg border border-hairline-strong bg-surface hover:bg-canvas text-ink text-sm font-medium transition-colors whitespace-nowrap"
                >
                  Join via link
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Responsive User Profile / Self Profile / Group Details Drawer */}
        {drawerTarget && (
          <InfoDrawer
            target={drawerTarget}
            token={token}
            currentUser={user}
            conversation={activeConversation}
            members={activeMembers}
            membersTotal={membersMeta.totalCount}
            membersOnline={membersMeta.onlineCount}
            membersHasMore={membersMeta.hasMore}
            membersLoading={membersLoading}
            memberSearch={memberSearch}
            onMemberSearchChange={setMemberSearch}
            onLoadMoreMembers={handleLoadMoreMembers}
            directory={directory}
            refreshKey={drawerRefreshKey}
            onClose={() => setDrawerTarget(null)}
            onInspectUser={openInspectUser}
            onStartDm={async (handle) => {
              await handleOpenDm(handle);
            }}
            onStartCall={handleStartCall}
            onCallUserDirect={handleCallFromDirectory}
            activeGroupCall={
              activeConversation && activeConversation.type !== 'dm'
                ? (activeGroupCallsByConv[activeConversation.id] ?? null)
                : null
            }
            onStartGroupCall={handleStartGroupCall}
            onJoinGroupCall={handleJoinGroupCall}
            onUpdateProfile={async (payload) => {
              const res = await api.updateProfile(token, payload);
              onUpdateUser(res.user);
              await loadDirectory();
            }}
            onUploadProfileWallpaper={async (file) => {
              const res = await api.uploadProfileWallpaper(token, file);
              onUpdateUser(res.user);
              await loadDirectory();
            }}
            onUploadProfileAvatar={async (file) => {
              const res = await api.uploadProfileAvatar(token, file);
              onUpdateUser(res.user);
              await Promise.all([loadDirectory(), loadConversations(), loadStatuses()]);
              setDrawerRefreshKey((k) => k + 1);
            }}
            onDeleteProfileAvatar={async () => {
              const res = await api.deleteProfileAvatar(token);
              onUpdateUser(res.user);
              await Promise.all([loadDirectory(), loadConversations(), loadStatuses()]);
              setDrawerRefreshKey((k) => k + 1);
            }}
            onUploadBotAvatar={
              user.isAdmin
                ? async (file) => {
                    await api.uploadAdminBotAvatar(token, file);
                    await Promise.all([loadDirectory(), loadConversations(), loadStatuses()]);
                    if (activeConvIdRef.current) {
                      await loadActiveMembers(activeConvIdRef.current, {
                        offset: 0,
                        append: false,
                      });
                    }
                    setDrawerRefreshKey((k) => k + 1);
                  }
                : undefined
            }
            onDeleteBotAvatar={
              user.isAdmin
                ? async () => {
                    await api.deleteAdminBotAvatar(token);
                    await Promise.all([loadDirectory(), loadConversations(), loadStatuses()]);
                    if (activeConvIdRef.current) {
                      await loadActiveMembers(activeConvIdRef.current, {
                        offset: 0,
                        append: false,
                      });
                    }
                    setDrawerRefreshKey((k) => k + 1);
                  }
                : undefined
            }
            onUpdateConversation={async (convId, payload) => {
              await api.updateConversation(token, convId, payload);
              await loadConversations();
              await loadActiveMembers(convId, { offset: 0, append: false });
              setDrawerRefreshKey((k) => k + 1);
            }}
            onUploadConversationWallpaper={async (convId, file) => {
              await api.uploadConversationWallpaper(token, convId, file);
              await loadConversations();
              setDrawerRefreshKey((k) => k + 1);
            }}
            onUploadConversationAvatar={async (convId, file) => {
              await api.uploadConversationAvatar(token, convId, file);
              await loadConversations();
              setDrawerRefreshKey((k) => k + 1);
            }}
            onRemoveConversationAvatar={async (convId) => {
              await api.removeConversationAvatar(token, convId);
              await loadConversations();
              setDrawerRefreshKey((k) => k + 1);
            }}
            onToggleBot={async (convId, enabled) => {
              await api.setConversationBot(token, convId, enabled);
              await loadConversations();
              await loadActiveMembers(convId, { offset: 0, append: false });
            }}
            onAddMember={async (convId, userId) => {
              await api.addConversationMember(token, convId, userId);
              await loadConversations();
              await loadActiveMembers(convId, { offset: 0, append: false });
            }}
            onBlockUser={async (uid) => {
              await api.blockUser(token, uid);
              await loadDirectory();
              await loadConversations();
              setDrawerRefreshKey((k) => k + 1);
            }}
            onUnblockUser={async (uid) => {
              await api.unblockUser(token, uid);
              await loadDirectory();
              await loadConversations();
              setDrawerRefreshKey((k) => k + 1);
            }}
            onReportUser={async (payload) => {
              await api.reportUser(token, payload);
              if (user.isAdmin) await loadAdminReports();
            }}
            userStatusGroup={
              drawerTarget.kind === 'user'
                ? (profileStoryByUid.get(drawerTarget.uid) ?? null)
                : drawerTarget.kind === 'self'
                  ? myStatusGroup
                  : null
            }
            conversationStatusGroup={
              activeConversation && activeConversation.type !== 'dm'
                ? (groupStoryByConvId.get(activeConversation.id) ?? null)
                : null
            }
            onViewStatusGroup={(grp) => {
              setStatusViewerState({
                pool: grp.scope === 'group' ? 'group' : 'profile',
                initialKey: grp.key,
              });
            }}
            onOpenStatusComposer={openStatusComposer}
          />
        )}
      </main>

      <NewChatModal
        open={newChatOpen}
        currentUid={user.uid}
        users={directory}
        token={token}
        onClose={() => setNewChatOpen(false)}
        onStartDm={async (handle) => {
          await handleOpenDm(handle);
        }}
        onOpenCreateGroup={() => {
          setMainMode('create-group');
          setDrawerTarget(null);
          setMobileShowDetail(true);
        }}
        onInspectUser={openInspectUser}
      />

      <JoinGroupModal
        open={joinGroupOpen}
        token={token}
        initialCode={pendingInviteCode}
        onClose={() => {
          setJoinGroupOpen(false);
          if (pendingInviteCode) onClearPendingInvite();
        }}
        onJoined={async (conversationId) => {
          if (pendingInviteCode) onClearPendingInvite();
          await loadConversations();
          setActiveConvId(conversationId);
          setMainMode('chat');
          setSidebarTab('groups');
          setMobileShowDetail(true);
        }}
      />

      <AutoReplyModal
        open={autoReplyOpen}
        initial={{
          enabled: user.autoReplyEnabled,
          message: user.autoReplyMessage,
          cooldownSec: user.autoReplyCooldownSec,
        }}
        onClose={() => setAutoReplyOpen(false)}
        onSave={handleSaveAutoReply}
      />

      <SecurityModal
        open={securityOpen}
        token={token}
        email={user.email}
        hasRecoveryKey={user.hasRecoveryKey}
        hasPassword={user.hasPassword}
        googleLinked={user.googleLinked}
        onClose={() => setSecurityOpen(false)}
        onRecoveryKeyUpdated={onUpdateHasRecoveryKey}
      />

      <VideoCallModal
        session={callSession}
        subscribeWs={subscribeWs}
        onSendWs={onSendWs}
        onAccept={(callId) => {
          onSendWs({ type: 'call:accept', callId });
        }}
        onDecline={(callId) => {
          onSendWs({ type: 'call:decline', callId });
          setCallSession(null);
        }}
        onCancel={(callId) => {
          if (callId !== 'pending') {
            onSendWs({ type: 'call:cancel', callId });
          }
          setCallSession(null);
        }}
        onEnd={(callId) => {
          if (callId !== 'pending') {
            onSendWs({ type: 'call:end', callId });
          }
          setCallSession(null);
        }}
        onDismiss={() => setCallSession(null)}
      />

      {joinedGroupCallConvId && activeGroupCallsByConv[joinedGroupCallConvId] && (
        <GroupCallModal
          call={activeGroupCallsByConv[joinedGroupCallConvId]}
          currentUser={user}
          canEndForAll={
            user.isAdmin ||
            activeGroupCallsByConv[joinedGroupCallConvId].startedByUid === user.uid ||
            conversations.find((c) => c.id === joinedGroupCallConvId)?.createdBy === user.uid
          }
          subscribeWs={subscribeWs}
          onSendWs={onSendWs}
          onLeave={(callId) => {
            onSendWs({
              type: 'group-call:leave',
              callId,
              conversationId: joinedGroupCallConvId,
            });
            setJoinedGroupCallConvId(null);
          }}
          onEndForAll={(callId) => {
            onSendWs({
              type: 'group-call:end',
              callId,
              conversationId: joinedGroupCallConvId,
            });
            setJoinedGroupCallConvId(null);
          }}
        />
      )}

      {incomingGroupCall && !joinedGroupCallConvId && (!callSession || callSession.status === 'ended') && (
        <IncomingGroupCallModal
          call={incomingGroupCall.call}
          caller={incomingGroupCall.caller}
          onJoin={(convId, video) => handleJoinGroupCall(convId, video)}
          onDismiss={() => setIncomingGroupCall(null)}
        />
      )}

      {groupCallError && (
        <div
          role="alert"
          className="fixed top-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-lg bg-surface border border-rose-300 dark:border-rose-800 shadow-lg text-xs font-medium text-rose-700 dark:text-rose-300"
        >
          {groupCallError}
        </div>
      )}

      <StatusComposerModal
        open={statusComposerOpen}
        groups={groupConversations}
        initialConversationId={statusComposerConvId}
        onClose={() => setStatusComposerOpen(false)}
        onPostStatus={handlePostStatus}
      />

      {statusViewerState && viewerGroups.length > 0 && (
        <StatusViewerModal
          token={token}
          groups={viewerGroups}
          initialGroupKey={statusViewerState.initialKey}
          initialItemId={statusViewerState.initialItemId ?? null}
          onClose={() => setStatusViewerState(null)}
          onMarkedViewed={handleMarkedStatusViewed}
          onDeleteStatus={handleDeleteStatus}
          onAddStatusForGroup={(convId) => openStatusComposer(convId)}
        />
      )}
    </div>
  );
}
