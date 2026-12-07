import {
  ChevronLeft,
  ChevronRight,
  Eye,
  ImageOff,
  Loader2,
  Pause,
  Play,
  Plus,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';
import { formatConversationTime } from '../lib/format';
import type { StatusGroup, StatusViewerRecord } from '../types';
import { Avatar } from './Avatar';

// Bounded authenticated blob URL cache so switching slides feels instantaneous
const statusBlobCache = new Map<string, string>();
const statusBlobPending = new Map<string, Promise<string>>();

function getCachedStatusMediaUrl(statusId: string, token: string): Promise<string> {
  const existing = statusBlobCache.get(statusId);
  if (existing) return Promise.resolve(existing);
  const inflight = statusBlobPending.get(statusId);
  if (inflight) return inflight;

  const promise = api
    .fetchStatusMediaBlob(token, statusId)
    .then((blob) => {
      const url = URL.createObjectURL(blob);
      if (statusBlobCache.size >= 40) {
        const oldestKey = statusBlobCache.keys().next().value;
        if (oldestKey) {
          const oldUrl = statusBlobCache.get(oldestKey);
          if (oldUrl) URL.revokeObjectURL(oldUrl);
          statusBlobCache.delete(oldestKey);
        }
      }
      statusBlobCache.set(statusId, url);
      return url;
    })
    .finally(() => {
      statusBlobPending.delete(statusId);
    });

  statusBlobPending.set(statusId, promise);
  return promise;
}

export function evictCachedStatusMedia(statusId: string): void {
  const url = statusBlobCache.get(statusId);
  if (url) {
    URL.revokeObjectURL(url);
    statusBlobCache.delete(statusId);
  }
}

interface StatusViewerModalProps {
  token: string;
  groups: StatusGroup[];
  initialGroupKey: string;
  initialItemId?: string | null;
  onClose: () => void;
  onMarkedViewed: (statusId: string) => void;
  onDeleteStatus: (statusId: string) => Promise<void>;
  onAddStatusForGroup?: (conversationId: string | null) => void;
}

export function StatusViewerModal({
  token,
  groups,
  initialGroupKey,
  initialItemId = null,
  onClose,
  onMarkedViewed,
  onDeleteStatus,
  onAddStatusForGroup,
}: StatusViewerModalProps) {
  const [groupIndex, setGroupIndex] = useState<number>(() => {
    const idx = groups.findIndex((g) => g.key === initialGroupKey);
    return idx >= 0 ? idx : 0;
  });

  const [itemIndex, setItemIndex] = useState<number>(() => {
    const idx = groups.findIndex((g) => g.key === initialGroupKey);
    const grp = groups[idx >= 0 ? idx : 0];
    if (!grp) return 0;
    if (initialItemId) {
      const i = grp.items.findIndex((it) => it.id === initialItemId);
      if (i >= 0) return i;
    }
    const firstUnseen = grp.items.findIndex((it) => !it.viewedByMe);
    return firstUnseen >= 0 ? firstUnseen : 0;
  });

  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [mediaLoading, setMediaLoading] = useState(true);
  const [mediaError, setMediaError] = useState<string | null>(null);

  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [progress, setProgress] = useState(0); // 0..1

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [viewersOpen, setViewersOpen] = useState(false);
  const [viewers, setViewers] = useState<StatusViewerRecord[]>([]);
  const [viewersLoading, setViewersLoading] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const viewedSentRef = useRef<Set<string>>(new Set());
  const elapsedRef = useRef<number>(0);

  // Clamp indexes safely if groups update via WS (e.g. a slide was deleted or expired)
  const activeGroup = groups[groupIndex] ?? groups[groups.length - 1] ?? null;
  const safeItemIndex = activeGroup
    ? Math.min(itemIndex, Math.max(0, activeGroup.items.length - 1))
    : 0;
  const activeItem = activeGroup?.items[safeItemIndex] ?? null;

  useEffect(() => {
    if (!activeGroup || !activeItem) {
      onClose();
    }
  }, [activeGroup, activeItem, onClose]);

  const effectivePaused = paused || viewersOpen || confirmDelete || deleting || mediaLoading || Boolean(mediaError);

  const goNext = useCallback(() => {
    setConfirmDelete(false);
    setViewersOpen(false);
    elapsedRef.current = 0;
    setProgress(0);
    if (!activeGroup) {
      onClose();
      return;
    }
    if (safeItemIndex + 1 < activeGroup.items.length) {
      setItemIndex(safeItemIndex + 1);
    } else if (groupIndex + 1 < groups.length) {
      const nextGroup = groups[groupIndex + 1];
      const nextUnseen = nextGroup.items.findIndex((it) => !it.viewedByMe);
      setGroupIndex(groupIndex + 1);
      setItemIndex(nextUnseen >= 0 ? nextUnseen : 0);
    } else {
      onClose();
    }
  }, [activeGroup, safeItemIndex, groupIndex, groups, onClose]);

  const goPrev = useCallback(() => {
    setConfirmDelete(false);
    setViewersOpen(false);
    elapsedRef.current = 0;
    setProgress(0);
    if (safeItemIndex > 0) {
      setItemIndex(safeItemIndex - 1);
    } else if (groupIndex > 0) {
      const prevGroup = groups[groupIndex - 1];
      setGroupIndex(groupIndex - 1);
      setItemIndex(Math.max(0, prevGroup.items.length - 1));
    } else {
      // Restart first slide
      if (videoRef.current) {
        videoRef.current.currentTime = 0;
      }
      setProgress(0);
    }
  }, [safeItemIndex, groupIndex, groups]);

  // Load media blob for active slide + prefetch next slide
  const nextItemId = useMemo(() => {
    if (!activeGroup) return null;
    if (safeItemIndex + 1 < activeGroup.items.length) {
      return activeGroup.items[safeItemIndex + 1].id;
    }
    if (groupIndex + 1 < groups.length) {
      return groups[groupIndex + 1].items[0]?.id ?? null;
    }
    return null;
  }, [activeGroup, safeItemIndex, groupIndex, groups]);

  useEffect(() => {
    if (!activeItem) return;
    let cancelled = false;
    elapsedRef.current = 0;
    setProgress(0);
    setMediaError(null);
    setConfirmDelete(false);
    setViewersOpen(false);

    const cached = statusBlobCache.get(activeItem.id);
    if (cached) {
      setMediaUrl(cached);
      setMediaLoading(false);
    } else {
      setMediaUrl(null);
      setMediaLoading(true);
      getCachedStatusMediaUrl(activeItem.id, token)
        .then((url) => {
          if (!cancelled) {
            setMediaUrl(url);
            setMediaLoading(false);
          }
        })
        .catch((err) => {
          if (!cancelled) {
            setMediaError(err instanceof Error ? err.message : 'Unable to load status.');
            setMediaLoading(false);
          }
        });
    }

    // Mark as viewed once
    if (!activeItem.viewedByMe && !viewedSentRef.current.has(activeItem.id)) {
      viewedSentRef.current.add(activeItem.id);
      api
        .markStatusViewed(token, activeItem.id)
        .then(() => {
          onMarkedViewed(activeItem.id);
        })
        .catch(() => {
          viewedSentRef.current.delete(activeItem.id);
        });
    }

    // Quietly prefetch next image/video
    if (nextItemId && !statusBlobCache.has(nextItemId)) {
      void getCachedStatusMediaUrl(nextItemId, token).catch(() => {});
    }

    return () => {
      cancelled = true;
    };
  }, [activeItem?.id, token, nextItemId, onMarkedViewed]);

  // Auto-advance timer for photo stories
  useEffect(() => {
    if (!activeItem || activeItem.mediaType !== 'image' || effectivePaused) return;
    const totalMs = Math.max(activeItem.durationMs || 5000, 3000);
    let lastTs = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const dt = now - lastTs;
      lastTs = now;
      elapsedRef.current += dt;
      const ratio = Math.min(1, elapsedRef.current / totalMs);
      setProgress(ratio);
      if (ratio >= 1) {
        goNext();
        return;
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [activeItem?.id, activeItem?.mediaType, activeItem?.durationMs, effectivePaused, goNext]);

  // Sync video playback with pause/mute state
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !activeItem || activeItem.mediaType !== 'video') return;
    vid.muted = muted;
    if (effectivePaused) {
      vid.pause();
    } else {
      void vid.play().catch(() => {
        // Fallback: if autoplay with sound blocked by browser policy, mute & play
        vid.muted = true;
        setMuted(true);
        void vid.play().catch(() => {});
      });
    }
  }, [effectivePaused, muted, mediaUrl, activeItem?.id, activeItem?.mediaType]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (viewersOpen) setViewersOpen(false);
        else if (confirmDelete) setConfirmDelete(false);
        else onClose();
      } else if (e.key === 'ArrowRight' && !viewersOpen) {
        goNext();
      } else if (e.key === 'ArrowLeft' && !viewersOpen) {
        goPrev();
      } else if (e.key === ' ' && !viewersOpen && !confirmDelete) {
        e.preventDefault();
        setPaused((p) => !p);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, goNext, goPrev, viewersOpen, confirmDelete]);

  async function handleOpenViewers() {
    if (!activeItem || !activeItem.canViewViewers) return;
    setViewersOpen(true);
    setViewersLoading(true);
    try {
      const res = await api.getStatusViewers(token, activeItem.id);
      setViewers(res.viewers);
    } catch {
      setViewers([]);
    } finally {
      setViewersLoading(false);
    }
  }

  async function handleConfirmDelete() {
    if (!activeItem || deleting) return;
    setDeleting(true);
    const idToDelete = activeItem.id;
    try {
      await onDeleteStatus(idToDelete);
      evictCachedStatusMedia(idToDelete);
      setConfirmDelete(false);
      // If that was the last item in this group, close or advance cleanly
      if (activeGroup && activeGroup.items.length <= 1) {
        if (groups.length <= 1) {
          onClose();
        } else if (groupIndex >= groups.length - 1) {
          setGroupIndex(Math.max(0, groupIndex - 1));
          setItemIndex(0);
        } else {
          setItemIndex(0);
        }
      } else if (safeItemIndex >= (activeGroup?.items.length ?? 1) - 1) {
        setItemIndex(Math.max(0, safeItemIndex - 1));
      }
    } finally {
      setDeleting(false);
    }
  }

  if (!activeGroup || !activeItem) return null;

  const canGoPrev = safeItemIndex > 0 || groupIndex > 0;
  const canGoNext = safeItemIndex + 1 < activeGroup.items.length || groupIndex + 1 < groups.length;
  const isGroupStory = activeGroup.scope === 'group';

  return (
    <div
      className="fixed inset-0 z-50 bg-[#050908]/95 backdrop-blur-md flex items-center justify-center select-none"
      role="dialog"
      aria-modal="true"
      aria-label={`Status updates from ${activeGroup.label}`}
    >
      {/* Desktop previous group/slide button */}
      {canGoPrev && (
        <button
          type="button"
          onClick={goPrev}
          aria-label="Previous status"
          className="hidden md:flex fixed left-5 top-1/2 -translate-y-1/2 z-20 w-11 h-11 rounded-full bg-white/10 hover:bg-white/20 text-white items-center justify-center transition-colors"
        >
          <ChevronLeft className="w-6 h-6" />
        </button>
      )}

      {/* Story stage container */}
      <div className="relative w-full h-full md:h-[90dvh] md:max-w-[440px] md:rounded-2xl overflow-hidden bg-[#0c1312] md:border md:border-white/10 flex flex-col">
        {/* Top gradient scrim for progress bars & header */}
        <div className="absolute inset-x-0 top-0 z-20 bg-gradient-to-b from-black/80 via-black/40 to-transparent px-3.5 pt-3 pb-8 pointer-events-none" />

        {/* Segmented progress bars */}
        <div className="relative z-30 px-3 pt-3 flex items-center gap-1">
          {activeGroup.items.map((slide, idx) => {
            const fill =
              idx < safeItemIndex ? 1 : idx === safeItemIndex ? progress : 0;
            return (
              <div
                key={slide.id}
                className="flex-1 h-[3px] rounded-full bg-white/25 overflow-hidden"
              >
                <div
                  className="h-full bg-white origin-left will-change-transform"
                  style={{ transform: `scaleX(${fill})` }}
                />
              </div>
            );
          })}
        </div>

        {/* Header controls */}
        <div className="relative z-30 px-3.5 pt-2.5 pb-2 flex items-center justify-between gap-2 text-white">
          <div className="flex items-center gap-2.5 min-w-0">
            <Avatar
              seed={
                isGroupStory
                  ? (activeGroup.conversationId ?? activeGroup.key)
                  : activeItem.authorUid
              }
              label={activeGroup.label}
              size="sm"
              kind={
                isGroupStory
                  ? (activeGroup.conversationType ?? 'group')
                  : activeItem.authorIsBot
                    ? 'bot'
                    : 'user'
              }
              avatarFile={isGroupStory ? activeGroup.avatarFile : (activeItem.authorAvatarFile ?? activeGroup.avatarFile ?? null)}
              token={token}
            />
            <div className="min-w-0">
              <div className="text-sm font-semibold leading-tight truncate">
                {activeGroup.isSelf ? 'My status' : activeGroup.label}
              </div>
              <div className="text-[11px] text-white/75 truncate tabular-nums">
                {isGroupStory ? `${activeItem.authorDisplayName} · ` : ''}
                {formatConversationTime(activeItem.createdAt)}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {onAddStatusForGroup && (activeGroup.isSelf || isGroupStory) && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onAddStatusForGroup(isGroupStory ? activeGroup.conversationId : null);
                }}
                aria-label={isGroupStory ? 'Add status to this group' : 'Add another status'}
                title={isGroupStory ? 'Add status to this group' : 'Add another status'}
                className="w-8 h-8 rounded-full flex items-center justify-center text-white/85 hover:text-white hover:bg-white/15 transition-colors"
              >
                <Plus className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setPaused((p) => !p)}
              aria-label={paused ? 'Resume status' : 'Pause status'}
              className="w-8 h-8 rounded-full flex items-center justify-center text-white/85 hover:text-white hover:bg-white/15 transition-colors"
            >
              {paused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
            </button>
            {activeItem.mediaType === 'video' && (
              <button
                type="button"
                onClick={() => setMuted((m) => !m)}
                aria-label={muted ? 'Unmute video' : 'Mute video'}
                className="w-8 h-8 rounded-full flex items-center justify-center text-white/85 hover:text-white hover:bg-white/15 transition-colors"
              >
                {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
            )}
            {activeItem.canDelete && (
              <button
                type="button"
                onClick={() => setConfirmDelete((c) => !c)}
                aria-label="Delete status update"
                title="Delete status"
                className="w-8 h-8 rounded-full flex items-center justify-center text-white/85 hover:text-rose-300 hover:bg-white/15 transition-colors"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close status viewer"
              className="w-8 h-8 rounded-full flex items-center justify-center text-white/85 hover:text-white hover:bg-white/15 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Inline delete confirmation bar */}
        {confirmDelete && (
          <div className="relative z-30 mx-3.5 mt-1 px-3 py-2 rounded-lg bg-[#1c1012]/95 border border-rose-500/40 text-white flex items-center justify-between gap-2 text-xs">
            <span>Delete this status update?</span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDelete(false)}
                className="px-2.5 py-1 rounded-md bg-white/10 hover:bg-white/20 text-white font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="px-2.5 py-1 rounded-md bg-rose-600 hover:bg-rose-500 text-white font-medium inline-flex items-center gap-1"
              >
                {deleting && <Loader2 className="w-3 h-3 animate-spin" />}
                <span>Delete</span>
              </button>
            </div>
          </div>
        )}

        {/* Media canvas */}
        <div className="absolute inset-0 flex items-center justify-center bg-[#0c1312]">
          {mediaLoading ? (
            <div className="flex flex-col items-center gap-2 text-white/70 text-xs">
              <Loader2 className="w-7 h-7 animate-spin text-brand" />
              <span>Loading status...</span>
            </div>
          ) : mediaError || !mediaUrl ? (
            <div className="px-6 text-center text-white/75 space-y-2">
              <ImageOff className="w-8 h-8 mx-auto text-white/40" />
              <p className="text-sm font-medium">{mediaError || 'Status unavailable'}</p>
            </div>
          ) : activeItem.mediaType === 'image' ? (
            <img
              key={activeItem.id}
              src={mediaUrl}
              alt={activeItem.caption || `Status update by ${activeItem.authorDisplayName}`}
              referrerPolicy="no-referrer"
              onError={() => setMediaError('Could not display this image.')}
              className="w-full h-full object-contain"
            />
          ) : (
            <video
              key={activeItem.id}
              ref={videoRef}
              src={mediaUrl}
              playsInline
              muted={muted}
              autoPlay
              onTimeUpdate={(e) => {
                const v = e.currentTarget;
                if (Number.isFinite(v.duration) && v.duration > 0) {
                  setProgress(Math.min(1, v.currentTime / v.duration));
                }
              }}
              onEnded={goNext}
              onError={() => setMediaError('Could not play this video.')}
              className="w-full h-full object-contain"
            />
          )}
        </div>

        {/* Left / Right tap navigation zones */}
        <div className="relative z-10 flex-1 flex">
          <button
            type="button"
            onClick={goPrev}
            aria-label="Previous status slide"
            className="w-1/3 h-full cursor-pointer bg-transparent focus:outline-none"
          />
          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            aria-label={paused ? 'Resume' : 'Pause'}
            className="w-1/3 h-full cursor-pointer bg-transparent focus:outline-none"
          />
          <button
            type="button"
            onClick={goNext}
            aria-label="Next status slide"
            className="w-1/3 h-full cursor-pointer bg-transparent focus:outline-none"
          />
        </div>

        {/* Bottom caption & viewer count scrim */}
        <div className="relative z-20 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-4 pt-10 pb-4 text-white space-y-3">
          {activeItem.caption && (
            <p className="text-sm leading-relaxed text-center text-white drop-shadow-xs break-words">
              {activeItem.caption}
            </p>
          )}
          <div className="flex items-center justify-between gap-2 text-xs text-white/75">
            <span className="font-mono tabular-nums text-[11px]">
              {safeItemIndex + 1} / {activeGroup.items.length}
            </span>
            {activeItem.canViewViewers ? (
              <button
                type="button"
                onClick={() => void handleOpenViewers()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/12 hover:bg-white/22 text-white text-xs font-medium transition-colors tabular-nums"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>
                  {activeItem.viewCount} {activeItem.viewCount === 1 ? 'view' : 'views'}
                </span>
              </button>
            ) : (
              <span className="text-[11px] text-white/60">
                {isGroupStory ? `@${activeItem.authorUserId}` : 'Disappears after 24h'}
              </span>
            )}
          </div>
        </div>

        {/* Slide-up Viewers Sheet */}
        {viewersOpen && (
          <div
            className="absolute inset-0 z-40 bg-black/50 flex items-end"
            onClick={() => setViewersOpen(false)}
          >
            <div
              className="w-full max-h-[62%] bg-surface text-ink rounded-t-2xl border-t border-hairline flex flex-col overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="w-9 h-1 rounded-full bg-hairline-strong mx-auto mt-2.5" />
              <div className="px-4 py-3 border-b border-hairline flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-semibold text-ink tabular-nums">
                  <Eye className="w-4 h-4 text-brand" />
                  <span>
                    Viewed by {viewersLoading ? activeItem.viewCount : viewers.length}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setViewersOpen(false)}
                  aria-label="Close viewers list"
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-secondary hover:bg-canvas"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto scroll-quiet py-1.5">
                {viewersLoading ? (
                  <div className="py-8 flex items-center justify-center gap-2 text-xs text-ink-muted">
                    <Loader2 className="w-4 h-4 animate-spin text-brand" />
                    <span>Loading viewers...</span>
                  </div>
                ) : viewers.length === 0 ? (
                  <p className="py-8 px-4 text-center text-xs text-ink-muted">
                    No one else has viewed this status yet.
                  </p>
                ) : (
                  <ul>
                    {viewers.map((v) => (
                      <li
                        key={v.uid}
                        className="px-4 py-2.5 flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Avatar
                            seed={v.uid}
                            label={v.displayName}
                            size="sm"
                            kind={v.isBot ? 'bot' : 'user'}
                          />
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-ink truncate">
                              {v.displayName}
                            </div>
                            <div className="text-xs font-mono text-ink-muted truncate">
                              @{v.userId}
                            </div>
                          </div>
                        </div>
                        <span className="text-[11px] font-mono tabular-nums text-ink-muted shrink-0">
                          {formatConversationTime(v.viewedAt)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Desktop next group/slide button */}
      {canGoNext && (
        <button
          type="button"
          onClick={goNext}
          aria-label="Next status"
          className="hidden md:flex fixed right-5 top-1/2 -translate-y-1/2 z-20 w-11 h-11 rounded-full bg-white/10 hover:bg-white/20 text-white items-center justify-center transition-colors"
        >
          <ChevronRight className="w-6 h-6" />
        </button>
      )}
    </div>
  );
}
