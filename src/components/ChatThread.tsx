import {
  ArrowLeft,
  Ban,
  Bot,
  Camera,
  ImagePlus,
  Info,
  Loader2,
  Mic,
  Pencil,
  Phone,
  Reply,
  Search,
  Send,
  Shield,
  ShieldAlert,
  Square,
  Trash2,
  Upload,
  Video,
  Volume2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, KeyboardEvent, ReactNode } from 'react';
import { api } from '../lib/api';
import {
  formatDayHeading,
  formatDurationMs,
  formatDurationSec,
  formatRelativeLastSeen,
  formatTime,
  isSameDay,
} from '../lib/format';
import {
  DEFAULT_USER_PREFERENCES,
  type ActiveGroupCallSummary,
  type CallPeerInfo,
  type ChatMessage,
  type ConversationMember,
  type ConversationSummary,
  type StatusGroup,
  type UserSelf,
} from '../types';
import { Avatar } from './Avatar';
import { formatFileSize, MediaBubble } from './MediaBubble';
import { VoicemailPlayer } from './VoicemailPlayer';
import { isWallpaperDark, WallpaperBackdrop } from './WallpaperBackdrop';

interface TypingMember {
  uid: string;
  userId: string;
  displayName: string;
}

interface PendingVoicemail {
  blob: Blob;
  mimeType: string;
  durationMs: number;
  previewUrl: string;
}

interface PendingMedia {
  file: File;
  kind: 'image' | 'video';
  previewUrl: string;
  caption: string;
  viewOnce: boolean;
}

interface ChatThreadProps {
  token: string;
  conversation: ConversationSummary;
  currentUser: UserSelf;
  messages: ChatMessage[];
  members: ConversationMember[];
  blockedUidSet: Set<string>;
  loading: boolean;
  hasMore: boolean;
  loadingOlder: boolean;
  typingMembers: TypingMember[];
  infoOpen: boolean;
  onToggleInfo: () => void;
  onInspectUser: (uid: string) => void;
  onBackMobile: () => void;
  onLoadOlder: () => Promise<void>;
  onSend: (body: string, replyToId: string | null) => Promise<void>;
  onSendVoicemail: (payload: {
    blob: Blob;
    mimeType: string;
    durationMs: number;
    replyToId: string | null;
  }) => Promise<void>;
  onSendMedia: (payload: {
    file: File;
    caption: string;
    viewOnce: boolean;
    replyToId: string | null;
  }) => Promise<void>;
  onViewOnceConsumed: (messageId: string) => void;
  onEdit: (messageId: string, body: string) => Promise<void>;
  onDelete: (messageId: string) => Promise<void>;
  onModerateMessage: (messageId: string) => Promise<void>;
  onUnblockPeer: (uid: string) => Promise<void>;
  onTyping: (isTyping: boolean) => void;
  onStartCall: (conversationId: string, peer: CallPeerInfo, video: boolean) => void;
  activeGroupCall?: ActiveGroupCallSummary | null;
  onStartGroupCall?: (conversationId: string, video: boolean) => void;
  onJoinGroupCall?: (conversationId: string, video: boolean) => void;
  onToggleDmBot?: (enabled: boolean) => Promise<void>;
  onRequestMembers: () => void;
  activeStatusGroup?: StatusGroup | null;
  onViewStatus?: () => void;
  onPostGroupStatus?: () => void;
  neonTheme?: boolean;
}

const MAX_MESSAGE_LEN = 2000;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_VIDEO_BYTES = 25 * 1024 * 1024;
const ACCEPTED_GALLERY_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/ogg',
]);
const MAX_VOICEMAIL_BYTES = 5 * 1024 * 1024;
const PREFERRED_AUDIO_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus',
  'audio/ogg',
];

function pickRecordingMime(): string {
  if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) {
    return 'audio/webm';
  }
  for (const mime of PREFERRED_AUDIO_TYPES) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return 'audio/webm';
}

function readAudioFileDuration(file: File): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    const finish = (ms: number) => {
      URL.revokeObjectURL(url);
      resolve(ms);
    };
    audio.onloadedmetadata = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        finish(Math.round(audio.duration * 1000));
      } else {
        finish(2000);
      }
    };
    audio.onerror = () => finish(2000);
    audio.src = url;
  });
}

export function ChatThread({
  token,
  conversation,
  currentUser,
  messages,
  members,
  blockedUidSet,
  loading,
  hasMore,
  loadingOlder,
  typingMembers,
  infoOpen,
  onToggleInfo,
  onInspectUser,
  onBackMobile,
  onLoadOlder,
  onSend,
  onSendVoicemail,
  onSendMedia,
  onViewOnceConsumed,
  onEdit,
  onDelete,
  onModerateMessage,
  onUnblockPeer,
  onTyping,
  onStartCall,
  activeGroupCall,
  onStartGroupCall,
  onJoinGroupCall,
  onToggleDmBot,
  onRequestMembers,
  activeStatusGroup,
  onViewStatus,
  onPostGroupStatus,
  neonTheme = false,
}: ChatThreadProps) {
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [editingMsg, setEditingMsg] = useState<ChatMessage | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmModerateId, setConfirmModerateId] = useState<string | null>(null);
  const [revealedBlockedIds, setRevealedBlockedIds] = useState<Set<string>>(() => new Set());
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const [mentionQuery, setMentionQuery] = useState<{
    query: string;
    start: number;
    end: number;
  } | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [togglingBot, setTogglingBot] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [sending, setSending] = useState(false);
  const [unblocking, setUnblocking] = useState(false);
  const [error, setError] = useState('');
  const [showAudioUploadHint, setShowAudioUploadHint] = useState(false);

  // Voice message recorder state
  const [recording, setRecording] = useState(false);
  const [recordSec, setRecordSec] = useState(0);
  const [levels, setLevels] = useState<number[]>(() => Array(18).fill(18));
  const [pendingVm, setPendingVm] = useState<PendingVoicemail | null>(null);
  const [pendingMedia, setPendingMedia] = useState<PendingMedia | null>(null);

  // Per-message Echo Bot TTS playback
  const [ttsLoadingId, setTtsLoadingId] = useState<string | null>(null);
  const [ttsPlayingId, setTtsPlayingId] = useState<string | null>(null);
  const ttsAudioRef = useRef<HTMLAudioElement | null>(null);
  const ttsUrlCacheRef = useRef<Map<string, string>>(new Map());

  const userPrefs = currentUser.preferences ?? DEFAULT_USER_PREFERENCES;
  const bubbleFontClass =
    userPrefs.fontSize === 'small'
      ? 'text-[13px]'
      : userPrefs.fontSize === 'large'
        ? 'text-[16px]'
        : 'text-[14.5px]';

  const listRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevLastMsgIdRef = useRef<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordStreamRef = useRef<MediaStream | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordStartRef = useRef<number>(0);
  const recordTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const levelRafRef = useRef<number | null>(null);
  const sendOnStopRef = useRef(false);
  const cancelOnStopRef = useRef(false);

  function cleanupRecordingResources() {
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (levelRafRef.current !== null) {
      cancelAnimationFrame(levelRafRef.current);
      levelRafRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (recordStreamRef.current) {
      for (const track of recordStreamRef.current.getTracks()) {
        track.stop();
      }
      recordStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
    setRecording(false);
    setRecordSec(0);
  }

  function discardPendingVm() {
    setPendingVm((prev) => {
      if (prev) URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
  }

  function discardPendingMedia() {
    setPendingMedia((prev) => {
      if (prev) URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
  }

  // Reset transient state when switching conversations
  useEffect(() => {
    setDraft('');
    setReplyTo(null);
    setEditingMsg(null);
    setConfirmDeleteId(null);
    setConfirmModerateId(null);
    setRevealedBlockedIds(new Set());
    setHighlightedMsgId(null);
    setMentionQuery(null);
    setMentionIndex(0);
    setSearchOpen(false);
    setSearchQuery('');
    setError('');
    setShowAudioUploadHint(false);
    prevLastMsgIdRef.current = null;
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = null;
    }
    if (highlightTimerRef.current) {
      clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      cancelOnStopRef.current = true;
      mediaRecorderRef.current.stop();
    }
    cleanupRecordingResources();
    discardPendingVm();
    discardPendingMedia();
  }, [conversation.id]);

  const onRequestMembersRef = useRef(onRequestMembers);
  onRequestMembersRef.current = onRequestMembers;

  // Preload group members so @mention autocomplete and highlighting work immediately
  useEffect(() => {
    if (conversation.type !== 'dm') {
      onRequestMembersRef.current();
    }
  }, [conversation.id, conversation.type]);

  function stopTtsPlayback() {
    if (ttsAudioRef.current) {
      ttsAudioRef.current.pause();
      ttsAudioRef.current.currentTime = 0;
    }
    setTtsPlayingId(null);
  }

  async function handleToggleMessageTts(msgId: string) {
    if (ttsPlayingId === msgId) {
      stopTtsPlayback();
      return;
    }
    stopTtsPlayback();
    const cached = ttsUrlCacheRef.current.get(msgId);
    if (cached) {
      const audio = new Audio(cached);
      ttsAudioRef.current = audio;
      setTtsPlayingId(msgId);
      audio.onended = () => setTtsPlayingId((curr) => (curr === msgId ? null : curr));
      audio.onerror = () => setTtsPlayingId((curr) => (curr === msgId ? null : curr));
      void audio.play().catch(() => setTtsPlayingId(null));
      return;
    }
    setTtsLoadingId(msgId);
    setError('');
    try {
      const blob = await api.fetchBotMessageTts(token, msgId, conversation.botVoiceName);
      const url = URL.createObjectURL(blob);
      ttsUrlCacheRef.current.set(msgId, url);
      const audio = new Audio(url);
      ttsAudioRef.current = audio;
      setTtsPlayingId(msgId);
      audio.onended = () => setTtsPlayingId((curr) => (curr === msgId ? null : curr));
      audio.onerror = () => setTtsPlayingId((curr) => (curr === msgId ? null : curr));
      void audio.play().catch(() => setTtsPlayingId(null));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to play message aloud.');
    } finally {
      setTtsLoadingId((curr) => (curr === msgId ? null : curr));
    }
  }

  // Cleanup recorder & object URLs on unmount
  useEffect(() => {
    const cache = ttsUrlCacheRef.current;
    return () => {
      stopTtsPlayback();
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = null;
      }
      for (const url of cache.values()) {
        URL.revokeObjectURL(url);
      }
      cache.clear();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        cancelOnStopRef.current = true;
        mediaRecorderRef.current.stop();
      }
      cleanupRecordingResources();
    };
  }, []);

  // Auto-resize composer textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 148)}px`;
  }, [draft]);

  // Auto-scroll to bottom on initial load or new tail message
  useEffect(() => {
    const lastId = messages.length > 0 ? messages[messages.length - 1].id : null;
    if (lastId && lastId !== prevLastMsgIdRef.current) {
      const container = listRef.current;
      const isInitial = prevLastMsgIdRef.current === null;
      const nearBottom =
        !container ||
        container.scrollHeight - container.scrollTop - container.clientHeight < 180;
      const isOwnLatest = messages[messages.length - 1].senderUid === currentUser.uid;
      if (isInitial || nearBottom || isOwnLatest) {
        bottomRef.current?.scrollIntoView({ behavior: isInitial ? 'auto' : 'smooth' });
      }
      prevLastMsgIdRef.current = lastId;
    }
  }, [messages, currentUser.uid]);

  const visibleMessages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!searchOpen || !q) return messages;
    return messages.filter(
      (m) =>
        m.body.toLowerCase().includes(q) ||
        m.senderUserId.includes(q) ||
        m.senderDisplayName.toLowerCase().includes(q),
    );
  }, [messages, searchOpen, searchQuery]);

  // members & onRequestMembers are used by group @mention autocomplete and preloading above

  function notifyTyping() {
    if (editingMsg) return;
    onTyping(true);
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = setTimeout(() => {
      onTyping(false);
      typingTimeoutRef.current = null;
    }, 2400);
  }

  function stopTypingNow() {
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = null;
    }
    onTyping(false);
  }

  async function uploadVoicemail(blob: Blob, mimeType: string, durationMs: number) {
    if (blob.size < 64) {
      setError('Recording was too short. Hold and speak for at least a second.');
      return;
    }
    if (blob.size > MAX_VOICEMAIL_BYTES) {
      setError('Voice message exceeds the 5 MB size limit.');
      return;
    }
    setError('');
    setShowAudioUploadHint(false);
    setSending(true);
    try {
      await onSendVoicemail({
        blob,
        mimeType,
        durationMs,
        replyToId: replyTo?.id ?? null,
      });
      setReplyTo(null);
      discardPendingVm();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send voice message.');
    } finally {
      setSending(false);
    }
  }

  async function startRecording() {
    if (recording || sending) return;
    setError('');
    setShowAudioUploadHint(false);
    setEditingMsg(null);
    discardPendingVm();

    if (
      typeof MediaRecorder === 'undefined' ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {
      setError('Live microphone recording is unavailable here. You can upload an audio clip instead.');
      setShowAudioUploadHint(true);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = pickRecordingMime();
      const recorder = new MediaRecorder(stream, { mimeType });
      recordStreamRef.current = stream;
      mediaRecorderRef.current = recorder;
      recordChunksRef.current = [];
      recordStartRef.current = Date.now();
      sendOnStopRef.current = false;
      cancelOnStopRef.current = false;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recordChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const elapsedMs = Math.max(1000, Date.now() - recordStartRef.current);
        const chunks = recordChunksRef.current.slice();
        const shouldSend = sendOnStopRef.current;
        const wasCancelled = cancelOnStopRef.current;
        const resolvedMime = recorder.mimeType || mimeType || 'audio/webm';
        cleanupRecordingResources();

        if (wasCancelled || chunks.length === 0) return;
        const blob = new Blob(chunks, { type: resolvedMime });
        if (shouldSend) {
          void uploadVoicemail(blob, resolvedMime, elapsedMs);
        } else {
          setPendingVm({
            blob,
            mimeType: resolvedMime,
            durationMs: elapsedMs,
            previewUrl: URL.createObjectURL(blob),
          });
        }
      };

      // Live Web Audio API microphone waveform monitor
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          audioCtxRef.current = ctx;
          const src = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 64;
          src.connect(analyser);
          const data = new Uint8Array(analyser.frequencyBinCount);
          const tick = () => {
            analyser.getByteFrequencyData(data);
            const next: number[] = [];
            for (let i = 0; i < 18; i += 1) {
              const v = data[i % data.length] ?? 0;
              next.push(Math.max(16, Math.min(100, Math.round((v / 255) * 100))));
            }
            setLevels(next);
            levelRafRef.current = requestAnimationFrame(tick);
          };
          levelRafRef.current = requestAnimationFrame(tick);
        }
      } catch {
        // Fallback static subtle bar heights if AudioContext blocked
      }

      recorder.start(250);
      setRecording(true);
      setRecordSec(0);
      recordTimerRef.current = setInterval(() => {
        const elapsed = Math.floor((Date.now() - recordStartRef.current) / 1000);
        setRecordSec(elapsed);
        if (elapsed >= 180) {
          stopRecording(false);
        }
      }, 250);
    } catch {
      cleanupRecordingResources();
      setError('Microphone permission was denied or no microphone was found. You can upload an audio clip instead.');
      setShowAudioUploadHint(true);
    }
  }

  function stopRecording(sendImmediately: boolean) {
    const rec = mediaRecorderRef.current;
    if (!rec || rec.state === 'inactive') return;
    sendOnStopRef.current = sendImmediately;
    cancelOnStopRef.current = false;
    rec.stop();
  }

  function cancelRecording() {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      cancelOnStopRef.current = true;
      rec.stop();
    } else {
      cleanupRecordingResources();
    }
  }

  async function handleAudioFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_VOICEMAIL_BYTES) {
      setError('Audio file exceeds the 5 MB limit.');
      return;
    }
    const durationMs = await readAudioFileDuration(file);
    const previewUrl = URL.createObjectURL(file);
    discardPendingVm();
    setError('');
    setShowAudioUploadHint(false);
    setPendingVm({
      blob: file,
      mimeType: file.type || 'audio/webm',
      durationMs,
      previewUrl,
    });
  }

  function handleGalleryFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const baseMime = (file.type || '').split(';')[0].trim().toLowerCase();
    if (!ACCEPTED_GALLERY_TYPES.has(baseMime)) {
      setError('Unsupported format. Choose a JPEG, PNG, WebP, GIF photo or MP4, WebM, MOV, OGG video.');
      return;
    }
    const isImage = baseMime.startsWith('image/');
    const maxBytes = isImage ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES;
    if (file.size > maxBytes) {
      setError(isImage ? 'Photos must be under 10 MB.' : 'Videos must be under 25 MB.');
      return;
    }
    discardPendingVm();
    discardPendingMedia();
    setEditingMsg(null);
    setError('');
    setShowAudioUploadHint(false);
    setPendingMedia({
      file,
      kind: isImage ? 'image' : 'video',
      previewUrl: URL.createObjectURL(file),
      caption: draft.trim().slice(0, 500),
      viewOnce: false,
    });
    if (draft.trim()) setDraft('');
  }

  async function handleSendPendingMedia() {
    if (!pendingMedia || sending) return;
    setError('');
    setSending(true);
    try {
      await onSendMedia({
        file: pendingMedia.file,
        caption: pendingMedia.caption.trim(),
        viewOnce: pendingMedia.viewOnce,
        replyToId: replyTo?.id ?? null,
      });
      setReplyTo(null);
      discardPendingMedia();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send media.');
    } finally {
      setSending(false);
    }
  }

  async function handleModerate(msgId: string) {
    setError('');
    try {
      await onModerateMessage(msgId);
      setConfirmModerateId(null);
      if (replyTo?.id === msgId) setReplyTo(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove message.');
    }
  }

  async function handleUnblockDmPeer() {
    if (!conversation.peer || unblocking) return;
    setUnblocking(true);
    setError('');
    try {
      await onUnblockPeer(conversation.peer.uid);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to unblock user.');
    } finally {
      setUnblocking(false);
    }
  }

  async function handleSubmit() {
    const text = draft.trim();
    if (!text || sending) return;
    if (text.length > MAX_MESSAGE_LEN) {
      setError(`Messages cannot exceed ${MAX_MESSAGE_LEN.toLocaleString()} characters.`);
      return;
    }
    setError('');
    setShowAudioUploadHint(false);
    setSending(true);
    stopTypingNow();
    try {
      if (editingMsg) {
        if (text !== editingMsg.body) {
          await onEdit(editingMsg.id, text);
        }
        setEditingMsg(null);
        setDraft('');
      } else {
        await onSend(text, replyTo?.id ?? null);
        setReplyTo(null);
        setDraft('');
      }
      textareaRef.current?.focus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send message.');
    } finally {
      setSending(false);
    }
  }

  const mentionPool = useMemo(() => {
    type Candidate = {
      uid: string;
      userId: string;
      displayName: string;
      avatarFile?: string | null;
      isBot: boolean;
      isGroupAdmin?: boolean;
      online: boolean;
    };
    const seen = new Set<string>();
    const list: Candidate[] = [];
    const push = (c: Candidate) => {
      const key = c.userId.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      list.push(c);
    };

    if (conversation.type !== 'dm') {
      if (conversation.hasBot) {
        const botMember = members.find((m) => m.isBot);
        push(
          botMember
            ? {
                uid: botMember.uid,
                userId: botMember.userId,
                displayName: botMember.displayName,
                avatarFile: botMember.avatarFile ?? null,
                isBot: true,
                isGroupAdmin: true,
                online: true,
              }
            : {
                uid: 'bot_echo',
                userId: 'mia',
                displayName: 'Mia',
                avatarFile: null,
                isBot: true,
                isGroupAdmin: true,
                online: true,
              },
        );
      }
      for (const m of members) {
        if (m.uid === currentUser.uid) continue;
        push({
          uid: m.uid,
          userId: m.userId,
          displayName: m.displayName,
          avatarFile: m.avatarFile ?? null,
          isBot: m.isBot,
          isGroupAdmin: m.isGroupAdmin || m.role === 'admin',
          online: m.online,
        });
      }
    } else {
      const peerIsBot = conversation.peer?.isBot === true;
      if (peerIsBot && conversation.peer) {
        push({
          uid: conversation.peer.uid,
          userId: conversation.peer.userId,
          displayName: conversation.peer.displayName,
          avatarFile: conversation.peer.avatarFile ?? null,
          isBot: true,
          online: true,
        });
      } else {
        if (conversation.botChatEnabled) {
          push({
            uid: 'bot_echo',
            userId: 'mia',
            displayName: 'Mia',
            avatarFile: null,
            isBot: true,
            online: true,
          });
        }
        if (conversation.peer) {
          push({
            uid: conversation.peer.uid,
            userId: conversation.peer.userId,
            displayName: conversation.peer.displayName,
            avatarFile: conversation.peer.avatarFile ?? null,
            isBot: false,
            online: conversation.peer.online,
          });
        }
      }
    }
    return list;
  }, [conversation.type, conversation.hasBot, conversation.peer, conversation.botChatEnabled, members, currentUser.uid]);

  const mentionCandidates = useMemo(() => {
    if (!mentionQuery) return [];
    const q = mentionQuery.query.toLowerCase();
    if (!q) return mentionPool.slice(0, 6);
    return mentionPool
      .filter(
        (c) => c.userId.toLowerCase().includes(q) || c.displayName.toLowerCase().includes(q),
      )
      .slice(0, 6);
  }, [mentionQuery, mentionPool]);

  const handleUidMap = useMemo(() => {
    const map = new Map<string, string>();
    map.set(currentUser.userId.toLowerCase(), currentUser.uid);
    map.set('mia', 'bot_echo');
    map.set('echobot', 'bot_echo');
    if (conversation.peer) {
      map.set(conversation.peer.userId.toLowerCase(), conversation.peer.uid);
    }
    for (const m of members) {
      map.set(m.userId.toLowerCase(), m.uid);
    }
    return map;
  }, [members, conversation.peer, currentUser.uid, currentUser.userId]);

  function detectMention(text: string, cursorPos: number | null) {
    const pos = cursorPos ?? text.length;
    const before = text.slice(0, pos);
    const match = /(?:^|[\s([{"'])@([a-z0-9_]{0,32})$/i.exec(before);
    if (!match) {
      setMentionQuery(null);
      return;
    }
    const query = match[1] ?? '';
    const start = pos - query.length - 1;
    setMentionQuery({ query, start, end: pos });
    setMentionIndex(0);
  }

  function insertMention(userId: string) {
    if (!mentionQuery) return;
    const inserted = `@${userId} `;
    const next =
      draft.slice(0, mentionQuery.start) + inserted + draft.slice(mentionQuery.end);
    const nextCursor = mentionQuery.start + inserted.length;
    setDraft(next);
    setMentionQuery(null);
    setMentionIndex(0);
    setTimeout(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(nextCursor, nextCursor);
      }
    }, 0);
  }

  function jumpToMessage(targetId: string) {
    const el = document.getElementById(`msg-${targetId}`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedMsgId(targetId);
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedMsgId((curr) => (curr === targetId ? null : curr));
    }, 1800);
  }

  function renderTextWithMentions(text: string): ReactNode {
    if (!text.includes('@')) return text;
    const parts = text.split(/(@[a-z0-9_]{2,32})/gi);
    if (parts.length === 1) return text;
    const selfHandle = currentUser.userId.toLowerCase();
    return parts.map((part, idx) => {
      if (idx % 2 === 1 && part.startsWith('@')) {
        const rawHandle = part.slice(1).toLowerCase();
        const uid = handleUidMap.get(rawHandle);
        const isSelfMention = rawHandle === selfHandle;
        if (uid) {
          return (
            <button
              key={idx}
              type="button"
              onClick={() => onInspectUser(uid)}
              className={`font-mono text-[0.92em] font-medium hover:underline inline ${
                isSelfMention
                  ? 'px-1 -mx-0.5 rounded bg-brand/20 text-brand-deep'
                  : 'text-brand-deep'
              }`}
            >
              {part}
            </button>
          );
        }
        return (
          <span
            key={idx}
            className="font-mono text-[0.92em] font-medium text-brand-deep"
          >
            {part}
          </span>
        );
      }
      return part;
    });
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (mentionQuery && mentionCandidates.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setMentionIndex((i) => (i + 1) % mentionCandidates.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setMentionIndex((i) => (i - 1 + mentionCandidates.length) % mentionCandidates.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const picked = mentionCandidates[mentionIndex] ?? mentionCandidates[0];
        if (picked) insertMention(picked.userId);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setMentionQuery(null);
        return;
      }
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void handleSubmit();
    } else if (e.key === 'Enter' && !e.shiftKey && userPrefs.enterToSend) {
      e.preventDefault();
      void handleSubmit();
    } else if (e.key === 'Escape' && (editingMsg || replyTo)) {
      setEditingMsg(null);
      setReplyTo(null);
      setDraft('');
    }
  }

  function startEdit(msg: ChatMessage) {
    if (msg.messageType !== 'text') return;
    setReplyTo(null);
    setEditingMsg(msg);
    setDraft(msg.body);
    setConfirmDeleteId(null);
    setTimeout(() => textareaRef.current?.focus(), 0);
  }

  function startReply(msg: ChatMessage) {
    setEditingMsg(null);
    setReplyTo(msg);
    setConfirmDeleteId(null);
    setTimeout(() => textareaRef.current?.focus(), 0);
  }

  async function handleDelete(msgId: string) {
    setError('');
    try {
      await onDelete(msgId);
      setConfirmDeleteId(null);
      if (editingMsg?.id === msgId) {
        setEditingMsg(null);
        setDraft('');
      }
      if (replyTo?.id === msgId) {
        setReplyTo(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete message.');
    }
  }

  async function handleToggleBotInDm() {
    if (!onToggleDmBot || togglingBot) return;
    setTogglingBot(true);
    setError('');
    try {
      await onToggleDmBot(!conversation.botChatEnabled);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update bot setting.');
    } finally {
      setTogglingBot(false);
    }
  }

  function handleDirectVoiceCall() {
    if (conversation.type === 'dm' && conversation.peer) {
      if (conversation.peer.isBot) return;
      onStartCall(
        conversation.id,
        {
          uid: conversation.peer.uid,
          userId: conversation.peer.userId,
          displayName: conversation.peer.displayName,
          isBot: false,
        },
        false,
      );
      return;
    }
    if (activeGroupCall && onJoinGroupCall) {
      onJoinGroupCall(conversation.id, false);
    } else if (onStartGroupCall) {
      onStartGroupCall(conversation.id, false);
    }
  }

  function handleDirectVideoCall() {
    if (conversation.type === 'dm' && conversation.peer) {
      if (conversation.peer.isBot) return;
      onStartCall(
        conversation.id,
        {
          uid: conversation.peer.uid,
          userId: conversation.peer.userId,
          displayName: conversation.peer.displayName,
          isBot: false,
        },
        true,
      );
      return;
    }
    if (activeGroupCall && onJoinGroupCall) {
      onJoinGroupCall(conversation.id, true);
    } else if (onStartGroupCall) {
      onStartGroupCall(conversation.id, true);
    }
  }

  const isBotDm = conversation.type === 'dm' && conversation.peer?.isBot === true;
  const isDmBlocked = conversation.type === 'dm' && (conversation.blockedByMe || conversation.blockedMe);
  const isGroupCreator = conversation.type === 'group' && conversation.createdBy === currentUser.uid;
  const isGroupAdminMember = useMemo(
    () => members.some((m) => m.uid === currentUser.uid && (m.isGroupAdmin || m.role === 'admin')),
    [members, currentUser.uid],
  );
  const canModerateRoom =
    conversation.type !== 'dm' && (currentUser.isAdmin || isGroupCreator || isGroupAdminMember);
  const darkWallpaper = isWallpaperDark(conversation.wallpaper, neonTheme);
  const isPeerOfflineDm =
    conversation.type === 'dm' &&
    conversation.peer !== null &&
    !conversation.peer.isBot &&
    !conversation.peer.online &&
    !isDmBlocked;

  const subtitle = isBotDm
    ? `@${conversation.peer?.userId} · AI Assistant · ${
        conversation.botChatEnabled
          ? conversation.botVoiceEnabled
            ? 'Inline text & audio'
            : 'Inline text'
          : 'Bot paused'
      }`
    : conversation.type === 'dm' && conversation.peer
      ? `@${conversation.peer.userId} · ${
          conversation.blockedByMe
            ? 'Blocked'
            : conversation.peer.online
              ? 'Online'
              : formatRelativeLastSeen(conversation.peer.lastSeenAt)
        }${conversation.botChatEnabled ? ' · AI bot on' : ''}`
      : `${conversation.memberCount.toLocaleString()} ${conversation.memberCount === 1 ? 'member' : 'members'}${
          conversation.botModerationEnabled && conversation.hasBot ? ' · AI admin mod on' : ''
        }${conversation.topic ? ` · ${conversation.topic}` : ''}`;

  const headerTitle = conversation.name;

  const typingText =
    typingMembers.length === 0
      ? ''
      : typingMembers.length === 1
        ? `@${typingMembers[0].userId} is typing...`
        : typingMembers.length === 2
          ? `@${typingMembers[0].userId} and @${typingMembers[1].userId} are typing...`
          : 'Several members are typing...';

  function formatReplySnippet(r: {
    messageType: ChatMessage['messageType'];
    body: string;
    audioDurationMs: number | null;
    viewOnce?: boolean;
  }): string {
    if (r.messageType === 'voicemail') {
      const trimmed = (r.body || '').trim();
      const isGeneric = /^(?:voicemail|voice message)(?:\s*\([^)]*\))?$/i.test(trimmed);
      if (trimmed && !isGeneric) {
        return `Audio: ${trimmed}`;
      }
      return `Voice message (${formatDurationMs(r.audioDurationMs)})`;
    }
    if (r.messageType === 'image') {
      const prefix = r.viewOnce ? 'View once photo' : 'Photo';
      return r.body ? `${prefix}: ${r.body}` : prefix;
    }
    if (r.messageType === 'video') {
      const prefix = r.viewOnce ? 'View once video' : 'Video';
      return r.body ? `${prefix}: ${r.body}` : prefix;
    }
    return r.body;
  }

  return (
    <section className="flex-1 flex flex-col min-w-0 h-full bg-linen">
      {/* Hidden audio file picker for uploading voice clips */}
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/webm,audio/ogg,audio/mp4,audio/mpeg,audio/wav,.webm,.ogg,.m4a,.mp3,.wav"
        onChange={(e) => void handleAudioFileChange(e)}
        className="hidden"
      />
      {/* Hidden gallery picker for photos & videos */}
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime,video/ogg,.jpg,.jpeg,.png,.webp,.gif,.mp4,.webm,.mov,.ogv"
        onChange={handleGalleryFileChange}
        className="hidden"
      />

      {/* Thread Header */}
      <header className="h-16 px-4 sm:px-6 bg-surface border-b border-hairline flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBackMobile}
            aria-label="Back to conversations"
            className="md:hidden w-9 h-9 -ml-1 rounded-lg flex items-center justify-center text-ink-secondary hover:bg-canvas"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="flex items-center gap-3 min-w-0">
            {activeStatusGroup && onViewStatus ? (
              <button
                type="button"
                onClick={onViewStatus}
                title={`View ${conversation.type === 'dm' ? 'profile' : 'group'} status (${activeStatusGroup.totalCount})`}
                aria-label={`View status updates (${activeStatusGroup.totalCount})`}
                className="rounded-full shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                <Avatar
                  seed={conversation.peer?.uid ?? conversation.id}
                  label={conversation.name}
                  kind={
                    conversation.type === 'dm'
                      ? conversation.peer?.isBot
                        ? 'bot'
                        : 'user'
                      : conversation.type
                  }
                  avatarFile={
                    conversation.type === 'dm'
                      ? (conversation.peer?.avatarFile ?? conversation.avatarFile ?? null)
                      : (conversation.avatarFile ?? null)
                  }
                  token={token}
                  online={conversation.peer?.online && !isDmBlocked}
                  storyRing={activeStatusGroup.hasUnseen ? 'unseen' : 'seen'}
                />
              </button>
            ) : (
              <button
                type="button"
                onClick={onToggleInfo}
                title={conversation.type === 'dm' ? 'View profile details' : 'View group details'}
                className="rounded-full shrink-0"
              >
                <Avatar
                  seed={conversation.peer?.uid ?? conversation.id}
                  label={conversation.name}
                  kind={
                    conversation.type === 'dm'
                      ? conversation.peer?.isBot
                        ? 'bot'
                        : 'user'
                      : conversation.type
                  }
                  avatarFile={
                    conversation.type === 'dm'
                      ? (conversation.peer?.avatarFile ?? conversation.avatarFile ?? null)
                      : (conversation.avatarFile ?? null)
                  }
                  token={token}
                  online={conversation.peer?.online && !isDmBlocked}
                />
              </button>
            )}
            <button
              type="button"
              onClick={onToggleInfo}
              className="min-w-0 text-left rounded-lg px-1 -mx-1 py-1 hover:bg-surface-muted transition-colors"
              title={conversation.type === 'dm' ? 'View profile details' : 'View group details'}
            >
              <h1 className="font-display text-[17px] font-bold text-ink leading-tight truncate">
                {headerTitle}
              </h1>
              <p className="text-xs text-ink-muted truncate mt-0.5">{subtitle}</p>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {conversation.type !== 'dm' && onPostGroupStatus && (
            <button
              type="button"
              onClick={onPostGroupStatus}
              aria-label="Post a status update to this group"
              title="Post group status"
              className="h-9 px-2.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-medium text-ink-secondary hover:bg-canvas hover:text-ink transition-colors whitespace-nowrap shrink-0"
            >
              <Camera className="w-4 h-4 text-brand" />
              <span className="hidden lg:inline">Status</span>
            </button>
          )}
          {/* Quick bot interaction toggle in personal chats */}
          {conversation.type === 'dm' && onToggleDmBot && !isDmBlocked && (
            <button
              type="button"
              disabled={togglingBot}
              onClick={() => void handleToggleBotInDm()}
              aria-pressed={conversation.botChatEnabled}
              aria-label={
                conversation.botChatEnabled
                  ? 'Disable AI bot in this chat'
                  : 'Enable AI bot in this chat'
              }
              title={
                conversation.botChatEnabled
                  ? isBotDm
                    ? 'Mia active (click to pause)'
                    : 'Mia active — joins text & voice messages (click to pause)'
                  : isBotDm
                    ? 'Mia paused (click to resume)'
                    : 'Enable Mia (@mia) in this chat'
              }
              className={`h-9 px-2.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                conversation.botChatEnabled
                  ? 'bg-brand-tint text-brand-deep hover:bg-brand-tint-hover'
                  : 'text-ink-secondary hover:bg-canvas hover:text-ink'
              }`}
            >
              <Bot className="w-4 h-4" />
              <span className="hidden lg:inline">
                {conversation.botChatEnabled ? 'Bot on' : 'Bot off'}
              </span>
            </button>
          )}

          {/* Direct Voice & Video Call buttons (human DMs & groups only; bot interactions stay inline) */}
          {!isBotDm && (
            <>
              <button
                type="button"
                disabled={isDmBlocked}
                onClick={handleDirectVoiceCall}
                aria-label={
                  conversation.type === 'dm'
                    ? 'Start voice call'
                    : activeGroupCall
                      ? 'Join group voice call'
                      : 'Start group voice call'
                }
                title={
                  isDmBlocked
                    ? 'Unavailable while blocked'
                    : conversation.type === 'dm'
                      ? 'Voice call'
                      : activeGroupCall
                        ? 'Join group call (voice)'
                        : 'Group voice call'
                }
                className="w-9 h-9 rounded-lg inline-flex items-center justify-center text-brand-deep hover:bg-brand-tint/70 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Phone className="w-4 h-4" />
              </button>

              <button
                type="button"
                disabled={isDmBlocked}
                onClick={handleDirectVideoCall}
                aria-label={
                  conversation.type === 'dm'
                    ? 'Start video call'
                    : activeGroupCall
                      ? 'Join group video call'
                      : 'Start group video call'
                }
                title={
                  isDmBlocked
                    ? 'Unavailable while blocked'
                    : conversation.type === 'dm'
                      ? 'Video call'
                      : activeGroupCall
                        ? 'Join group call (video)'
                        : 'Group video call'
                }
                className="w-9 h-9 rounded-lg inline-flex items-center justify-center text-brand-deep hover:bg-brand-tint/70 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Video className="w-4 h-4" />
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => {
              setSearchOpen((prev) => !prev);
              setSearchQuery('');
            }}
            aria-label="Search messages in conversation"
            aria-pressed={searchOpen}
            className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors ${
              searchOpen
                ? 'bg-brand-tint text-brand-deep'
                : 'text-ink-secondary hover:bg-canvas hover:text-ink'
            }`}
          >
            <Search className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onToggleInfo}
            aria-label="Toggle conversation details"
            aria-pressed={infoOpen}
            className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors ${
              infoOpen
                ? 'bg-brand-tint text-brand-deep'
                : 'text-ink-secondary hover:bg-canvas hover:text-ink'
            }`}
          >
            <Info className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Active live group call join bar */}
      {conversation.type !== 'dm' && activeGroupCall && onJoinGroupCall && (
        <div className="px-4 sm:px-6 py-2 bg-brand-tint/85 border-b border-hairline flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0 text-xs text-brand-deep">
            {activeGroupCall.video ? (
              <Video className="w-4 h-4 shrink-0" />
            ) : (
              <Phone className="w-4 h-4 shrink-0" />
            )}
            <span className="font-semibold truncate">
              Live {activeGroupCall.video ? 'video' : 'voice'} call
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums whitespace-nowrap">
              {activeGroupCall.participants.length} in call
            </span>
          </div>
          <button
            type="button"
            onClick={() => onJoinGroupCall(conversation.id, activeGroupCall.video)}
            className="h-7 px-3 rounded-md bg-brand hover:bg-brand-strong text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0"
          >
            Join call
          </button>
        </div>
      )}

      {/* Optional in-thread search strip */}
      {searchOpen && (
        <div className="px-4 sm:px-6 py-2.5 bg-surface-muted border-b border-hairline flex items-center gap-3 shrink-0">
          <Search className="w-4 h-4 text-ink-muted shrink-0" />
          <input
            type="search"
            autoFocus
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter messages in this thread..."
            className="flex-1 bg-transparent text-sm text-ink placeholder:text-ink-muted focus:outline-none"
          />
          {searchQuery && (
            <span className="text-xs text-ink-muted tabular-nums whitespace-nowrap">
              {visibleMessages.length} {visibleMessages.length === 1 ? 'match' : 'matches'}
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              setSearchOpen(false);
              setSearchQuery('');
            }}
            aria-label="Close search"
            className="w-7 h-7 rounded-md flex items-center justify-center text-ink-secondary hover:bg-linen"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Messages Canvas with customizable background wallpaper */}
      <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
        <WallpaperBackdrop
          wallpaper={conversation.wallpaper}
          token={token}
          variant="chat"
          neonTheme={neonTheme}
        />
        <div
          ref={listRef}
          className="relative z-10 flex-1 overflow-y-auto scroll-quiet px-4 sm:px-8 py-6"
        >
          <div className="max-w-3xl mx-auto">
            {hasMore && !searchOpen && (
              <div className="mb-5 text-center">
                <button
                  type="button"
                  disabled={loadingOlder}
                  onClick={onLoadOlder}
                  className="px-3.5 py-1.5 rounded-lg bg-surface/92 hover:bg-surface border border-hairline text-xs font-medium text-ink-secondary transition-colors"
                >
                  {loadingOlder ? 'Loading earlier messages...' : 'Load earlier messages'}
                </button>
              </div>
            )}

            {loading ? (
              <div className="space-y-4 py-6">
                {[0, 1, 2].map((i) => (
                  <div key={i} className={`flex ${i === 1 ? 'justify-end' : 'justify-start'}`}>
                    <div className="w-60 h-14 rounded-xl bg-surface/60 animate-pulse" />
                  </div>
                ))}
              </div>
            ) : visibleMessages.length === 0 ? (
              <div className="my-16 max-w-sm mx-auto text-center bg-surface/92 border border-hairline rounded-xl px-6 py-8">
                <p className="font-display text-base font-bold text-ink">
                  {searchOpen && searchQuery
                    ? 'No matching messages'
                    : conversation.type === 'dm'
                      ? `Start a conversation with ${conversation.name}`
                      : `Welcome to ${headerTitle}`}
                </p>
                <p className="mt-1.5 text-sm text-ink-secondary leading-relaxed">
                  {searchOpen && searchQuery
                    ? 'Try another word or clear the filter.'
                    : isBotDm
                      ? 'Message Mia in English or Malayalam, record a voice note, or share a photo.'
                      : conversation.type !== 'dm'
                        ? 'Share messages, gallery photos, videos, view-once media, or mention @mia.'
                        : 'Send a text, share photos or videos, record a voice message, or start a live video call.'}
                </p>
              </div>
            ) : (
              <div className="space-y-1">
                {visibleMessages.map((msg, idx) => {
                  const prev = idx > 0 ? visibleMessages[idx - 1] : null;
                  const showDay = !prev || !isSameDay(prev.createdAt, msg.createdAt);
                  const dayDivider = showDay ? (
                    <div className="my-5 flex items-center gap-3">
                      <div
                        className={`flex-1 h-px ${darkWallpaper ? 'bg-white/20' : 'bg-hairline-strong'}`}
                      />
                      <span
                        className={`text-[11px] font-medium tabular-nums whitespace-nowrap px-2 py-0.5 rounded ${
                          darkWallpaper
                            ? 'text-white/90 bg-black/35'
                            : 'text-ink-secondary bg-surface/75'
                        }`}
                      >
                        {formatDayHeading(msg.createdAt)}
                      </span>
                      <div
                        className={`flex-1 h-px ${darkWallpaper ? 'bg-white/20' : 'bg-hairline-strong'}`}
                      />
                    </div>
                  ) : null;

                  if (msg.messageType === 'call') {
                    return (
                      <div key={msg.id}>
                        {dayDivider}
                        <div className="my-3 flex items-center justify-center">
                          <div
                            className={`inline-flex items-center gap-2 text-xs px-3 py-1 rounded-lg ${
                              darkWallpaper
                                ? 'bg-black/35 text-white/90'
                                : 'bg-surface/80 text-ink-secondary'
                            }`}
                          >
                            {/voice/i.test(msg.body) ? (
                              <Phone
                                className={`w-3.5 h-3.5 ${
                                  darkWallpaper ? 'text-[#73dfd0]' : 'text-brand-deep'
                                }`}
                              />
                            ) : (
                              <Video
                                className={`w-3.5 h-3.5 ${
                                  darkWallpaper ? 'text-[#73dfd0]' : 'text-brand-deep'
                                }`}
                              />
                            )}
                            <span>{msg.body}</span>
                            <span aria-hidden="true">·</span>
                            <time
                              className={`font-mono text-[11px] tabular-nums ${
                                darkWallpaper ? 'text-white/70' : 'text-ink-muted'
                              }`}
                              dateTime={new Date(msg.createdAt).toISOString()}
                            >
                              {formatTime(msg.createdAt)}
                            </time>
                          </div>
                        </div>
                      </div>
                    );
                  }

                  if (msg.messageType === 'moderation') {
                    return (
                      <div key={msg.id}>
                        {dayDivider}
                        <div className="my-3 flex items-center justify-center">
                          <div
                            className={`inline-flex items-center gap-2 text-xs px-3 py-1.5 rounded-lg max-w-[90%] text-center ${
                              darkWallpaper
                                ? 'bg-black/45 text-white/90'
                                : 'bg-surface-muted/92 border border-hairline text-ink-secondary'
                            }`}
                          >
                            <Shield
                              className={`w-3.5 h-3.5 shrink-0 ${
                                darkWallpaper ? 'text-[#73dfd0]' : 'text-brand-deep'
                              }`}
                            />
                            <span>{msg.body}</span>
                            <span aria-hidden="true">·</span>
                            <time
                              className={`font-mono text-[11px] tabular-nums shrink-0 ${
                                darkWallpaper ? 'text-white/70' : 'text-ink-muted'
                              }`}
                              dateTime={new Date(msg.createdAt).toISOString()}
                            >
                              {formatTime(msg.createdAt)}
                            </time>
                          </div>
                        </div>
                      </div>
                    );
                  }

                  const isOwn = msg.senderUid === currentUser.uid;
                  const isHiddenBlocked =
                    !isOwn &&
                    conversation.type !== 'dm' &&
                    blockedUidSet.has(msg.senderUid) &&
                    !revealedBlockedIds.has(msg.id);

                  if (isHiddenBlocked) {
                    return (
                      <div key={msg.id}>
                        {dayDivider}
                        <div className="my-2 flex items-center gap-2 text-xs">
                          <button
                            type="button"
                            onClick={() =>
                              setRevealedBlockedIds((prevSet) => {
                                const next = new Set(prevSet);
                                next.add(msg.id);
                                return next;
                              })
                            }
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg transition-colors ${
                              darkWallpaper
                                ? 'bg-black/35 text-white/75 hover:text-white'
                                : 'bg-surface/80 border border-hairline text-ink-muted hover:text-ink'
                            }`}
                          >
                            <Ban className="w-3 h-3" />
                            <span>Message from blocked user · Show</span>
                          </button>
                        </div>
                      </div>
                    );
                  }

                  const groupedWithPrev =
                    !showDay &&
                    prev !== null &&
                    prev.messageType !== 'call' &&
                    prev.messageType !== 'moderation' &&
                    prev.senderUid === msg.senderUid &&
                    msg.createdAt - prev.createdAt < 4 * 60 * 1000 &&
                    !msg.replyTo &&
                    !msg.isAutoReply;
                  const canDelete = isOwn || currentUser.isAdmin || isGroupCreator;
                  const canModerateThis = !isOwn && canModerateRoom && !msg.senderIsBot;
                  const canEdit = isOwn && msg.messageType === 'text' && !msg.isAutoReply;
                  const isConfirmingDelete = confirmDeleteId === msg.id;
                  const isConfirmingModerate = confirmModerateId === msg.id;

                  const showSenderChrome =
                    !isOwn && (conversation.type !== 'dm' || (msg.senderIsBot && !isBotDm));
                  const isHighlighted = highlightedMsgId === msg.id;

                  return (
                    <div key={msg.id} id={`msg-${msg.id}`}>
                      {dayDivider}

                      <div
                        className={`group flex items-end gap-2.5 ${
                          isOwn ? 'justify-end' : 'justify-start'
                        } ${groupedWithPrev ? 'mt-0.5' : 'mt-3'}`}
                      >
                        {showSenderChrome && (
                          <div className="w-8 shrink-0">
                            {!groupedWithPrev && (
                              <button
                                type="button"
                                onClick={() => onInspectUser(msg.senderUid)}
                                title={`View @${msg.senderUserId}'s profile`}
                                className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                              >
                                <Avatar
                                  seed={msg.senderUid}
                                  label={msg.senderDisplayName}
                                  size="sm"
                                  kind={msg.senderIsBot ? 'bot' : 'user'}
                                  avatarFile={msg.senderAvatarFile}
                                  token={token}
                                />
                              </button>
                            )}
                          </div>
                        )}

                        <div
                          className={`relative max-w-[85%] sm:max-w-[72%] flex flex-col ${
                            isOwn ? 'items-end' : 'items-start'
                          }`}
                        >
                          {showSenderChrome && !groupedWithPrev && (
                            <div className="mb-1 px-1 flex items-baseline gap-1.5 text-xs">
                              <button
                                type="button"
                                onClick={() => onInspectUser(msg.senderUid)}
                                className={`font-semibold hover:underline ${
                                  darkWallpaper ? 'text-[#8ce7d9]' : 'text-brand-deep'
                                }`}
                              >
                                {msg.senderDisplayName}
                              </button>
                              <span
                                className={`font-mono text-[11px] ${
                                  darkWallpaper ? 'text-white/75' : 'text-ink-muted'
                                }`}
                              >
                                @{msg.senderUserId}
                                {msg.senderIsBot ? ' · AI Bot' : ''}
                              </span>
                            </div>
                          )}

                        <div className="flex items-center gap-1.5">
                          {/* Actions on left for own messages */}
                          {isOwn && (
                            <div
                              className={`flex items-center gap-0.5 transition-opacity duration-150 ${
                                isConfirmingDelete
                                  ? 'opacity-100'
                                  : 'opacity-70 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100'
                              }`}
                            >
                              {isConfirmingDelete ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => void handleDelete(msg.id)}
                                    className="px-2 py-1 rounded bg-[#b91c1c] text-white text-[11px] font-medium"
                                  >
                                    Delete
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="px-1.5 py-1 rounded bg-surface border border-hairline-strong text-[11px] text-ink-secondary"
                                  >
                                    Cancel
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => startReply(msg)}
                                    aria-label="Reply"
                                    className="w-7 h-7 rounded-md bg-surface/85 hover:bg-surface border border-hairline flex items-center justify-center text-ink-secondary hover:text-ink"
                                  >
                                    <Reply className="w-3.5 h-3.5" />
                                  </button>
                                  {canEdit && (
                                    <button
                                      type="button"
                                      onClick={() => startEdit(msg)}
                                      aria-label="Edit message"
                                      className="w-7 h-7 rounded-md bg-surface/85 hover:bg-surface border border-hairline flex items-center justify-center text-ink-secondary hover:text-ink"
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(msg.id)}
                                    aria-label="Delete message"
                                    className="w-7 h-7 rounded-md bg-surface/85 hover:bg-rose-50 dark:hover:bg-rose-950/40 border border-hairline flex items-center justify-center text-ink-secondary hover:text-rose-700 dark:hover:text-rose-300"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          )}

                          <div
                            className={`rounded-xl px-3.5 py-2 border transition-shadow ${bubbleFontClass} leading-[1.45] break-words ${
                              isHighlighted ? 'ring-2 ring-brand ring-offset-1 ring-offset-transparent' : ''
                            } ${
                              msg.isAutoReply
                                ? 'bg-[#f8f5ef] dark:bg-[#232018] border-[#dbd2c5] dark:border-[#3e3727] text-[#283330] dark:text-[#ece5d5]'
                                : isOwn
                                  ? 'bg-brand-tint dark:bg-[#12453e] neon-bubble-out border-[#bfdfd9] dark:border-[#1e645b] text-[#112926] dark:text-[#e9f7f4]'
                                  : 'bg-surface neon-bubble-in border-hairline text-ink'
                            }`}
                          >
                            {msg.replyTo && (
                              <button
                                type="button"
                                onClick={() => jumpToMessage(msg.replyTo!.id)}
                                title="Jump to original message"
                                className={`w-full text-left mb-1.5 px-2.5 py-1.5 rounded-lg border text-xs transition-colors hover:border-brand/60 ${
                                  isOwn
                                    ? 'bg-[#cde6e1]/70 dark:bg-[#0d3530]/80 border-[#b2d6cf] dark:border-[#245f57] text-[#23433e] dark:text-[#c5ebe4]'
                                    : 'bg-canvas border-hairline text-ink-secondary'
                                }`}
                              >
                                <div className="font-mono font-medium text-[11px] text-brand-deep">
                                  @{msg.replyTo.senderUserId}
                                </div>
                                <div className="truncate max-w-[260px] mt-0.5">
                                  {formatReplySnippet(msg.replyTo)}
                                </div>
                              </button>
                            )}

                            {msg.messageType === 'voicemail' ? (
                              <VoicemailPlayer
                                token={token}
                                messageId={msg.id}
                                durationMs={msg.audioDurationMs}
                                label={msg.body}
                                transcriptNode={renderTextWithMentions(msg.body)}
                                isOwn={isOwn}
                                isBot={msg.senderIsBot}
                              />
                            ) : msg.messageType === 'image' || msg.messageType === 'video' ? (
                              <MediaBubble
                                token={token}
                                message={msg}
                                isOwn={isOwn}
                                onViewOnceConsumed={onViewOnceConsumed}
                              />
                            ) : (
                              <p className="whitespace-pre-wrap">
                                {renderTextWithMentions(msg.body)}
                              </p>
                            )}

                            <div
                              className={`mt-1 flex items-center gap-1.5 text-[11px] font-mono tabular-nums ${
                                isOwn
                                  ? 'justify-end text-[#3c645e] dark:text-[#9dd8ce]'
                                  : 'justify-end text-ink-muted'
                              }`}
                            >
                              {msg.senderIsBot && msg.messageType === 'text' && (
                                <button
                                  type="button"
                                  disabled={ttsLoadingId === msg.id}
                                  onClick={() => void handleToggleMessageTts(msg.id)}
                                  aria-label={
                                    ttsPlayingId === msg.id
                                      ? 'Stop voice playback'
                                      : 'Listen to bot message'
                                  }
                                  title={
                                    ttsPlayingId === msg.id ? 'Stop playback' : 'Listen aloud'
                                  }
                                  className="mr-auto font-sans inline-flex items-center gap-1 text-[11px] font-medium text-brand-deep hover:underline disabled:opacity-50"
                                >
                                  {ttsLoadingId === msg.id ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : ttsPlayingId === msg.id ? (
                                    <Square className="w-2.5 h-2.5 fill-current" />
                                  ) : (
                                    <Volume2 className="w-3 h-3" />
                                  )}
                                  <span>{ttsPlayingId === msg.id ? 'Stop' : 'Listen'}</span>
                                </button>
                              )}
                              {msg.isAutoReply && (
                                <span className="font-sans text-[#6f5a38] dark:text-amber-300">
                                  Auto-reply ·
                                </span>
                              )}
                              {msg.senderIsBot && conversation.type === 'dm' && (
                                <span className="font-sans text-brand-deep">AI Bot ·</span>
                              )}
                              {msg.editedAt && <span className="font-sans">Edited ·</span>}
                              <time dateTime={new Date(msg.createdAt).toISOString()}>
                                {formatTime(msg.createdAt)}
                              </time>
                            </div>
                          </div>

                          {/* Actions on right for incoming messages */}
                          {!isOwn && (
                            <div
                              className={`flex items-center gap-0.5 transition-opacity duration-150 ${
                                isConfirmingDelete || isConfirmingModerate
                                  ? 'opacity-100'
                                  : 'opacity-70 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100'
                              }`}
                            >
                              {isConfirmingDelete ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => void handleDelete(msg.id)}
                                    className="px-2 py-1 rounded bg-[#b91c1c] text-white text-[11px] font-medium"
                                  >
                                    Delete
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="px-1.5 py-1 rounded bg-surface border border-hairline-strong text-[11px] text-ink-secondary"
                                  >
                                    Cancel
                                  </button>
                                </>
                              ) : isConfirmingModerate ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => void handleModerate(msg.id)}
                                    className="px-2 py-1 rounded bg-brand-strong text-white text-[11px] font-medium whitespace-nowrap"
                                  >
                                    Log & remove
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmModerateId(null)}
                                    className="px-1.5 py-1 rounded bg-surface border border-hairline-strong text-[11px] text-ink-secondary"
                                  >
                                    Cancel
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => startReply(msg)}
                                    aria-label="Reply"
                                    className="w-7 h-7 rounded-md bg-surface/90 hover:bg-surface border border-hairline flex items-center justify-center text-ink-secondary hover:text-ink"
                                  >
                                    <Reply className="w-3.5 h-3.5" />
                                  </button>
                                  {canModerateThis && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setConfirmDeleteId(null);
                                        setConfirmModerateId(msg.id);
                                      }}
                                      aria-label="Remove with moderation notice"
                                      title="Remove with moderation notice"
                                      className="w-7 h-7 rounded-md bg-surface/90 hover:bg-brand-tint border border-hairline flex items-center justify-center text-ink-secondary hover:text-brand-deep"
                                    >
                                      <ShieldAlert className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  {canDelete && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setConfirmModerateId(null);
                                        setConfirmDeleteId(msg.id);
                                      }}
                                      aria-label="Delete message"
                                      className="w-7 h-7 rounded-md bg-surface/90 hover:bg-rose-50 dark:hover:bg-rose-950/40 border border-hairline flex items-center justify-center text-ink-secondary hover:text-rose-700 dark:hover:text-rose-300"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <div ref={bottomRef} />
        </div>
        </div>
      </div>

      {/* Composer Footer */}
      <footer
        className={`px-4 sm:px-6 shrink-0 ${
          neonTheme
            ? 'bg-[#05080a]/92 backdrop-blur-md border-t border-[#00ffcc]/20 py-3.5 sm:py-4'
            : 'bg-surface border-t border-hairline py-3'
        }`}
      >
        <div className="max-w-3xl mx-auto">
          {typingText && (
            <div className="mb-2 text-xs text-brand-deep font-medium" aria-live="polite">
              {typingText}
            </div>
          )}

          {isPeerOfflineDm && !typingText && !recording && !pendingVm && (
            <div className="mb-2 text-xs text-ink-muted">
              {conversation.peer?.displayName} is offline — direct messages will trigger their
              away auto-reply if enabled, or you can send a voice message.
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mb-2 px-3 py-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300 flex flex-wrap items-center justify-between gap-2"
            >
              <span>{error}</span>
              {showAudioUploadHint && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-surface border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200 font-medium hover:bg-rose-100 dark:hover:bg-rose-900/50"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Upload audio
                </button>
              )}
            </div>
          )}

          {(replyTo || editingMsg) && (
            <div className="mb-2 px-3 py-2 rounded-lg bg-canvas border border-hairline flex items-center justify-between gap-3 text-xs">
              <div className="min-w-0">
                <span className="font-medium text-brand-deep">
                  {editingMsg
                    ? 'Editing message'
                    : `Replying to @${replyTo?.senderUserId}`}
                </span>
                <p className="text-ink-secondary truncate mt-0.5">
                  {editingMsg
                    ? editingMsg.body
                    : replyTo
                      ? formatReplySnippet(replyTo)
                      : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setReplyTo(null);
                  setEditingMsg(null);
                  if (editingMsg) setDraft('');
                }}
                aria-label="Cancel reply or edit"
                className="w-7 h-7 rounded-md flex items-center justify-center text-ink-secondary hover:bg-hairline shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Mode 0: Blocked DM notice */}
          {isDmBlocked ? (
            <div className="px-4 py-3 rounded-lg bg-surface-muted border border-hairline flex flex-wrap items-center justify-between gap-3 text-sm text-ink-secondary">
              <div className="flex items-center gap-2 min-w-0">
                <Ban className="w-4 h-4 text-rose-700 dark:text-rose-400 shrink-0" />
                <span>
                  {conversation.blockedByMe
                    ? `You blocked @${conversation.peer?.userId}. Unblock to resume messaging or video calls.`
                    : 'You cannot send messages or start calls in this conversation.'}
                </span>
              </div>
              {conversation.blockedByMe && conversation.peer && (
                <button
                  type="button"
                  disabled={unblocking}
                  onClick={() => void handleUnblockDmPeer()}
                  className="h-8 px-3 rounded-md border border-hairline-strong bg-surface hover:bg-canvas text-xs font-medium text-ink whitespace-nowrap"
                >
                  {unblocking ? 'Unblocking...' : 'Unblock'}
                </button>
              )}
            </div>
          ) : pendingMedia ? (
            /* Mode M: Selected Gallery Photo / Video Preview + View-Once toggle */
            <div className="p-3 rounded-xl bg-surface-muted border border-hairline-strong space-y-2.5">
              <div className="flex items-start gap-3">
                <div className="w-20 h-20 rounded-lg overflow-hidden border border-hairline bg-black shrink-0">
                  {pendingMedia.kind === 'image' ? (
                    <img
                      src={pendingMedia.previewUrl}
                      alt="Selected preview"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <video
                      src={pendingMedia.previewUrl}
                      muted
                      playsInline
                      className="w-full h-full object-cover"
                    />
                  )}
                </div>
                <div className="flex-1 min-w-0 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-ink truncate">
                        {pendingMedia.file.name}
                      </div>
                      <div className="text-[11px] text-ink-muted">
                        {pendingMedia.kind === 'image' ? 'Photo' : 'Video'} ·{' '}
                        {formatFileSize(pendingMedia.file.size)}
                        {pendingMedia.viewOnce ? ' · Disappears after viewing' : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={sending}
                      onClick={discardPendingMedia}
                      aria-label="Discard selected media"
                      className="w-7 h-7 rounded-md flex items-center justify-center text-ink-secondary hover:bg-linen shrink-0"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <input
                    type="text"
                    maxLength={500}
                    value={pendingMedia.caption}
                    onChange={(e) =>
                      setPendingMedia((prev) =>
                        prev ? { ...prev, caption: e.target.value } : null,
                      )
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void handleSendPendingMedia();
                      }
                    }}
                    placeholder="Add an optional caption..."
                    className="w-full h-9 px-3 rounded-lg bg-surface border border-hairline-strong text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:border-brand"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-hairline-subtle">
                <button
                  type="button"
                  disabled={sending}
                  aria-pressed={pendingMedia.viewOnce}
                  onClick={() =>
                    setPendingMedia((prev) =>
                      prev ? { ...prev, viewOnce: !prev.viewOnce } : null,
                    )
                  }
                  className={`h-8 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                    pendingMedia.viewOnce
                      ? 'bg-brand-tint border-brand text-brand-deep'
                      : 'bg-surface border-hairline-strong text-ink-secondary hover:bg-canvas'
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded-full text-[10px] font-mono font-bold inline-flex items-center justify-center ${
                      pendingMedia.viewOnce
                        ? 'bg-brand-strong text-white'
                        : 'border border-dashed border-[#6f7c78] text-ink-secondary'
                    }`}
                  >
                    1
                  </span>
                  <span>{pendingMedia.viewOnce ? 'View once enabled' : 'View once'}</span>
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={sending}
                    onClick={discardPendingMedia}
                    className="h-8 px-3 rounded-lg border border-hairline-strong bg-surface hover:bg-canvas text-xs font-medium text-ink-secondary"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={sending}
                    onClick={() => void handleSendPendingMedia()}
                    className="h-8 px-3.5 rounded-lg bg-brand hover:bg-brand-strong disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>
                      {sending
                        ? 'Uploading...'
                        : pendingMedia.viewOnce
                          ? 'Send view once'
                          : `Send ${pendingMedia.kind}`}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          ) : recording ? (
            <div className="min-h-[44px] px-3 py-2 rounded-lg bg-surface-muted border border-brand flex items-center gap-3">
              <span className="text-xs font-medium text-rose-700 dark:text-rose-400 whitespace-nowrap shrink-0">
                Recording
              </span>
              <span className="text-xs font-mono tabular-nums text-ink w-10 shrink-0">
                {formatDurationSec(recordSec)}
              </span>

              <div
                aria-hidden="true"
                className="flex-1 h-7 flex items-center gap-[3px] min-w-[60px]"
              >
                {levels.map((lvl, idx) => (
                  <span
                    key={idx}
                    style={{ height: `${lvl}%` }}
                    className="flex-1 rounded-[1px] bg-brand/75 transition-[height] duration-75"
                  />
                ))}
              </div>

              <button
                type="button"
                onClick={cancelRecording}
                className="h-8 px-2.5 rounded-md border border-hairline-strong bg-surface hover:bg-rose-50 dark:hover:bg-rose-950/40 hover:text-rose-700 dark:hover:text-rose-300 text-xs font-medium text-ink-secondary whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => stopRecording(false)}
                aria-label="Stop and preview voice message"
                className="h-8 px-2.5 rounded-md border border-hairline-strong bg-surface hover:bg-canvas text-xs font-medium text-ink inline-flex items-center gap-1 whitespace-nowrap"
              >
                <Square className="w-3 h-3 fill-current" />
                Preview
              </button>
              <button
                type="button"
                onClick={() => stopRecording(true)}
                className="h-8 px-3 rounded-md bg-brand hover:bg-brand-strong text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Send className="w-3.5 h-3.5" />
                Send
              </button>
            </div>
          ) : pendingVm ? (
            /* Mode B: Recorded/Uploaded Voice Message Pre-send Preview */
            <div className="px-3.5 py-2.5 rounded-lg bg-surface-muted border border-hairline-strong flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex-1 min-w-0">
                <VoicemailPlayer
                  token={token}
                  messageId={`preview_${pendingVm.durationMs}`}
                  durationMs={pendingVm.durationMs}
                  isOwn={false}
                  previewUrl={pendingVm.previewUrl}
                />
              </div>
              <div className="flex items-center gap-2 shrink-0 justify-end">
                <button
                  type="button"
                  disabled={sending}
                  onClick={discardPendingVm}
                  className="h-9 px-3 rounded-lg border border-hairline-strong bg-surface hover:bg-rose-50 dark:hover:bg-rose-950/40 hover:text-rose-700 dark:hover:text-rose-300 text-xs font-medium text-ink-secondary"
                >
                  Discard
                </button>
                <button
                  type="button"
                  disabled={sending}
                  onClick={() =>
                    void uploadVoicemail(
                      pendingVm.blob,
                      pendingVm.mimeType,
                      pendingVm.durationMs,
                    )
                  }
                  className="h-9 px-4 rounded-lg bg-brand hover:bg-brand-strong disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5" />
                  {sending ? 'Sending...' : 'Send voice message'}
                </button>
              </div>
            </div>
          ) : (
            /* Mode C: Standard Text + Inline Voice Controls with @mention autocomplete */
            <div className="relative">
              {mentionQuery && mentionCandidates.length > 0 && (
                <div
                  role="listbox"
                  aria-label="Mention a member"
                  className="absolute left-0 right-0 bottom-full mb-2 z-30 bg-surface border border-hairline-strong rounded-xl shadow-lg overflow-hidden py-1"
                >
                  {mentionCandidates.map((cand, idx) => {
                    const active = idx === mentionIndex;
                    return (
                      <button
                        key={cand.uid}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onMouseDown={(ev) => {
                          ev.preventDefault();
                          insertMention(cand.userId);
                        }}
                        onMouseEnter={() => setMentionIndex(idx)}
                        className={`w-full px-3 py-2 flex items-center gap-2.5 text-left transition-colors ${
                          active ? 'bg-brand-tint/80 text-ink' : 'hover:bg-surface-muted text-ink'
                        }`}
                      >
                        <Avatar
                          seed={cand.uid}
                          label={cand.displayName}
                          size="sm"
                          kind={cand.isBot ? 'bot' : 'user'}
                          avatarFile={cand.avatarFile}
                          token={token}
                          online={cand.online}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-medium truncate">
                            {cand.displayName}
                          </div>
                          <div className="text-xs font-mono text-ink-muted truncate">
                            @{cand.userId}
                            {cand.isBot
                              ? conversation.type !== 'dm'
                                ? ' · Bot · Group Admin'
                                : ' · AI Bot'
                              : cand.isGroupAdmin
                                ? ' · Group Admin'
                                : ''}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              <div
                className={
                  neonTheme
                    ? 'neon-chat-bar flex items-end gap-1.5 px-2.5 py-1.5'
                    : 'flex items-end gap-2'
                }
              >
                {!editingMsg && neonTheme && (
                  <button
                    type="button"
                    disabled={sending}
                    onClick={() => galleryInputRef.current?.click()}
                    aria-label="Send photo or video from gallery"
                    title="Send photo or video"
                    className="h-10 w-10 rounded-full text-[#00ffcc]/80 hover:text-[#00ffcc] hover:bg-[#00ffcc]/12 disabled:opacity-45 inline-flex items-center justify-center transition-colors shrink-0"
                  >
                    <ImagePlus className="w-[18px] h-[18px]" />
                  </button>
                )}

                <div className="flex-1 relative min-w-0">
                  <textarea
                    ref={textareaRef}
                    rows={1}
                    value={draft}
                    maxLength={MAX_MESSAGE_LEN}
                    onChange={(e) => {
                      const nextVal = e.target.value;
                      setDraft(nextVal);
                      detectMention(nextVal, e.target.selectionStart);
                      if (nextVal.trim()) {
                        notifyTyping();
                      } else {
                        stopTypingNow();
                      }
                    }}
                    onClick={(e) =>
                      detectMention(e.currentTarget.value, e.currentTarget.selectionStart)
                    }
                    onKeyUp={(e) => {
                      if (
                        e.key === 'ArrowLeft' ||
                        e.key === 'ArrowRight' ||
                        e.key === 'Home' ||
                        e.key === 'End'
                      ) {
                        detectMention(e.currentTarget.value, e.currentTarget.selectionStart);
                      }
                    }}
                    onBlur={() => {
                      setTimeout(() => setMentionQuery(null), 120);
                    }}
                    onKeyDown={handleKeyDown}
                    placeholder={
                      isBotDm
                        ? conversation.botChatEnabled
                          ? 'Message Mia in English or Malayalam...'
                          : 'Mia is paused — toggle Bot on above to resume...'
                        : conversation.type === 'dm'
                          ? conversation.botChatEnabled
                            ? `Message ${headerTitle} — Mia active (EN / മലയാളം)...`
                            : `Message ${headerTitle}...`
                          : conversation.hasBot && conversation.botChatEnabled
                            ? `Message ${headerTitle} — Mia active, @ to mention...`
                            : `Message ${headerTitle} — type @ to mention...`
                    }
                    aria-label={`Message ${headerTitle}`}
                    className={
                      neonTheme
                        ? 'neon-chat-input w-full min-h-[40px] max-h-[140px] py-2 px-2.5 bg-transparent border-0 font-mono text-[14.5px] resize-none focus:outline-none leading-relaxed'
                        : 'w-full min-h-[44px] max-h-[148px] py-2.5 px-3.5 rounded-lg bg-surface-muted border border-hairline-strong text-[15px] text-ink placeholder:text-ink-muted resize-none focus:outline-none focus:bg-surface focus:border-brand focus:ring-2 focus:ring-brand/20 transition-colors leading-relaxed'
                    }
                  />
                  {draft.length > 1600 && (
                    <span className="absolute right-2.5 bottom-1.5 text-[10px] font-mono tabular-nums text-ink-muted">
                      {draft.length}/{MAX_MESSAGE_LEN}
                    </span>
                  )}
                </div>

                {!editingMsg && !neonTheme && (
                  <button
                    type="button"
                    disabled={sending}
                    onClick={() => galleryInputRef.current?.click()}
                    aria-label="Send photo or video from gallery"
                    title="Send photo or video"
                    className="h-11 w-11 rounded-lg border border-hairline-strong bg-surface-muted hover:bg-brand-tint hover:border-brand-border text-ink-secondary hover:text-brand-deep disabled:opacity-45 inline-flex items-center justify-center transition-colors shrink-0"
                  >
                    <ImagePlus className="w-4 h-4" />
                  </button>
                )}

                {!editingMsg && (
                  <button
                    type="button"
                    disabled={sending}
                    onClick={() => void startRecording()}
                    aria-label="Record voice message"
                    title="Record voice message"
                    className={
                      neonTheme
                        ? 'h-10 w-10 rounded-full text-[#00ffcc]/80 hover:text-[#00ffcc] hover:bg-[#00ffcc]/12 disabled:opacity-45 inline-flex items-center justify-center transition-colors shrink-0'
                        : 'h-11 w-11 rounded-lg border border-hairline-strong bg-surface-muted hover:bg-brand-tint hover:border-brand-border text-ink-secondary hover:text-brand-deep disabled:opacity-45 inline-flex items-center justify-center transition-colors shrink-0'
                    }
                  >
                    <Mic className={neonTheme ? 'w-[18px] h-[18px]' : 'w-4 h-4'} />
                  </button>
                )}

                <button
                  type="button"
                  disabled={sending || !draft.trim()}
                  onClick={() => void handleSubmit()}
                  className={
                    neonTheme
                      ? 'neon-send-btn h-10 px-4 rounded-full disabled:cursor-not-allowed text-sm font-semibold font-mono inline-flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0'
                      : 'h-11 px-4 rounded-lg bg-brand hover:bg-brand-strong disabled:opacity-45 disabled:cursor-not-allowed text-white text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0'
                  }
                >
                  <Send className="w-4 h-4" />
                  <span className="hidden sm:inline">{editingMsg ? 'Save' : 'Send'}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </footer>
    </section>
  );
}
