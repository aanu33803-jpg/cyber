import { Eye, EyeOff, Film, Image as ImageIcon, Loader2, Maximize2, Timer, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import type { ChatMessage } from '../types';

const mediaUrlCache = new Map<string, string>();
const mediaInFlight = new Map<string, Promise<string>>();

function loadAuthenticatedMedia(token: string, messageId: string): Promise<string> {
  const cached = mediaUrlCache.get(messageId);
  if (cached) return Promise.resolve(cached);
  const inflight = mediaInFlight.get(messageId);
  if (inflight) return inflight;
  const promise = api
    .fetchMediaBlob(token, messageId)
    .then((blob) => {
      const url = URL.createObjectURL(blob);
      mediaUrlCache.set(messageId, url);
      return url;
    })
    .finally(() => {
      mediaInFlight.delete(messageId);
    });
  mediaInFlight.set(messageId, promise);
  return promise;
}

export function formatFileSize(bytes: number | null | undefined): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface MediaBubbleProps {
  token: string;
  message: ChatMessage;
  isOwn: boolean;
  onViewOnceConsumed: (messageId: string) => void;
}

export function MediaBubble({ token, message, isOwn, onViewOnceConsumed }: MediaBubbleProps) {
  const isImage = message.messageType === 'image';
  const [objectUrl, setObjectUrl] = useState<string | null>(() =>
    !message.viewOnce && !message.mediaExpired ? (mediaUrlCache.get(message.id) ?? null) : null,
  );
  const [loading, setLoading] = useState(
    !message.viewOnce && !message.mediaExpired && !mediaUrlCache.has(message.id),
  );
  const [error, setError] = useState('');
  const [lightboxOpen, setLightboxOpen] = useState(false);

  // Ephemeral view-once modal state (revoked immediately on close)
  const [openingViewOnce, setOpeningViewOnce] = useState(false);
  const [ephemeralUrl, setEphemeralUrl] = useState<string | null>(null);

  useEffect(() => {
    if (message.viewOnce || message.mediaExpired) {
      setLoading(false);
      return;
    }
    const cached = mediaUrlCache.get(message.id);
    if (cached) {
      setObjectUrl(cached);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setError('');
    void loadAuthenticatedMedia(token, message.id)
      .then((url) => {
        if (active) {
          setObjectUrl(url);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : 'Unable to load media.');
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [token, message.id, message.viewOnce, message.mediaExpired]);

  // Revoke ephemeral blob URL if component unmounts while modal is open
  useEffect(() => {
    return () => {
      if (ephemeralUrl) {
        URL.revokeObjectURL(ephemeralUrl);
      }
    };
  }, [ephemeralUrl]);

  // Close modals on Escape
  useEffect(() => {
    if (!lightboxOpen && !ephemeralUrl) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (ephemeralUrl) {
          closeEphemeral();
        } else {
          setLightboxOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  function closeEphemeral() {
    if (ephemeralUrl) {
      URL.revokeObjectURL(ephemeralUrl);
      setEphemeralUrl(null);
    }
    onViewOnceConsumed(message.id);
  }

  async function handleOpenViewOnce() {
    if (openingViewOnce) return;
    setOpeningViewOnce(true);
    setError('');
    try {
      const blob = await api.openViewOnceMedia(token, message.id);
      const url = URL.createObjectURL(blob);
      setEphemeralUrl(url);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to open disappearing media.';
      setError(msg);
      if (msg.toLowerCase().includes('disappeared') || msg.toLowerCase().includes('already')) {
        onViewOnceConsumed(message.id);
      }
    } finally {
      setOpeningViewOnce(false);
    }
  }

  // ---------- View Once disappearing tile ----------
  if (message.viewOnce) {
    const expiredForViewer = isOwn
      ? message.mediaExpired
      : message.viewedByMe || message.mediaExpired;

    const kindLabel = isImage ? 'Photo' : 'Video';
    const sizeText = formatFileSize(message.mediaSizeBytes);

    return (
      <div className="min-w-[210px] max-w-[300px]">
        {expiredForViewer ? (
          <div
            className={`flex items-center gap-2.5 px-3 py-2 rounded-lg border text-sm ${
              isOwn
                ? 'bg-[#cde6e1]/55 dark:bg-[#0d332d]/70 border-[#b2d6cf] dark:border-[#245c53] text-[#355953] dark:text-[#9bd5cb]'
                : 'bg-canvas border-hairline text-ink-muted'
            }`}
          >
            <EyeOff className="w-4 h-4 shrink-0" />
            <div className="min-w-0">
              <div className="font-medium text-[13px]">Opened · Disappeared</div>
              <div className="text-[11px] opacity-80">
                {kindLabel} · View once
                {isOwn && message.viewedCount > 0 ? ` · Viewed by ${message.viewedCount}` : ''}
              </div>
            </div>
          </div>
        ) : isOwn ? (
          <div className="flex items-center gap-2.5 px-3 py-2 rounded-lg border border-[#b2d6cf] dark:border-[#255f55] bg-[#cde6e1]/65 dark:bg-[#0d362f]/80 text-[#173a35] dark:text-[#d9f3ee]">
            <span className="w-7 h-7 rounded-full border border-brand/40 bg-surface/80 flex items-center justify-center shrink-0 text-[11px] font-bold font-mono text-brand-deep">
              1
            </span>
            <div className="min-w-0">
              <div className="font-medium text-[13px] flex items-center gap-1.5">
                {isImage ? <ImageIcon className="w-3.5 h-3.5" /> : <Film className="w-3.5 h-3.5" />}
                <span>{kindLabel} · View once</span>
              </div>
              <div className="text-[11px] text-[#355953] dark:text-[#9cd6cc]">
                {message.viewedCount > 0
                  ? `Opened by ${message.viewedCount}`
                  : 'Waiting to be opened'}
                {sizeText ? ` · ${sizeText}` : ''}
              </div>
            </div>
          </div>
        ) : (
          <button
            type="button"
            disabled={openingViewOnce}
            onClick={() => void handleOpenViewOnce()}
            className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg border border-brand-border bg-brand-tint/70 hover:bg-brand-tint text-left text-ink transition-colors disabled:opacity-60"
          >
            <span className="w-7 h-7 rounded-full bg-brand text-white flex items-center justify-center shrink-0 text-[11px] font-bold font-mono">
              {openingViewOnce ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : '1'}
            </span>
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-[13px] text-brand-deep flex items-center gap-1.5">
                <Eye className="w-3.5 h-3.5 shrink-0" />
                <span>View once {kindLabel.toLowerCase()}</span>
              </div>
              <div className="text-[11px] text-ink-secondary">
                {openingViewOnce ? 'Opening...' : 'Tap to open · Disappears after viewing'}
              </div>
            </div>
          </button>
        )}

        {message.body && (
          <p className="mt-2 whitespace-pre-wrap text-[14px] leading-snug">{message.body}</p>
        )}
        {error && <p className="mt-1.5 text-xs text-rose-700 dark:text-rose-300">{error}</p>}

        {/* Ephemeral Fullscreen View-Once Viewer */}
        {ephemeralUrl && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="View once media"
            onContextMenu={(e) => e.preventDefault()}
            className="fixed inset-0 z-50 bg-[#0b1413]/95 flex flex-col select-none"
          >
            <div className="h-14 px-4 sm:px-6 flex items-center justify-between text-white border-b border-white/10 shrink-0">
              <div className="flex items-center gap-2 text-xs sm:text-sm min-w-0">
                <Timer className="w-4 h-4 text-[#5fd3c2] shrink-0" />
                <span className="font-medium truncate">
                  From @{message.senderUserId} · Disappears when closed
                </span>
              </div>
              <button
                type="button"
                onClick={closeEphemeral}
                className="h-9 px-3 rounded-lg bg-white/12 hover:bg-white/22 text-white text-xs font-medium inline-flex items-center gap-1.5"
              >
                <X className="w-4 h-4" />
                <span>Close</span>
              </button>
            </div>
            <div className="flex-1 min-h-0 flex items-center justify-center p-4 sm:p-8">
              {isImage ? (
                <img
                  src={ephemeralUrl}
                  alt={message.body || 'Disappearing photo'}
                  draggable={false}
                  className="max-w-full max-h-full rounded-lg object-contain pointer-events-none"
                />
              ) : (
                <video
                  src={ephemeralUrl}
                  controls
                  autoPlay
                  playsInline
                  controlsList="nodownload noplaybackrate"
                  disablePictureInPicture
                  className="max-w-full max-h-full rounded-lg"
                />
              )}
            </div>
            {message.body && (
              <div className="px-6 py-4 text-center text-sm text-white/90 border-t border-white/10 shrink-0">
                {message.body}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // ---------- Standard persistent photo / video ----------
  return (
    <div className="max-w-[340px]">
      {message.mediaExpired ? (
        <div className="px-3 py-4 rounded-lg bg-canvas border border-hairline text-xs text-ink-muted flex items-center gap-2">
          <EyeOff className="w-4 h-4 shrink-0" />
          <span>Media is no longer available.</span>
        </div>
      ) : loading ? (
        <div className="w-[240px] h-[160px] rounded-lg bg-black/5 dark:bg-white/5 flex items-center justify-center text-xs text-ink-muted gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-brand" />
          <span>Loading {isImage ? 'photo' : 'video'}...</span>
        </div>
      ) : error ? (
        <div className="px-3 py-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      ) : objectUrl && isImage ? (
        <button
          type="button"
          onClick={() => setLightboxOpen(true)}
          className="group relative block overflow-hidden rounded-lg border border-black/10 dark:border-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          <img
            src={objectUrl}
            alt={message.body || message.mediaName || 'Shared photo'}
            className="max-h-[320px] w-full object-cover block"
          />
          <span className="absolute top-2 right-2 w-7 h-7 rounded-md bg-black/50 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
            <Maximize2 className="w-3.5 h-3.5" />
          </span>
        </button>
      ) : objectUrl ? (
        <div className="overflow-hidden rounded-lg border border-black/10 bg-black">
          <video
            src={objectUrl}
            controls
            playsInline
            preload="metadata"
            className="max-h-[320px] w-full block"
          />
        </div>
      ) : null}

      {message.body && (
        <p className="mt-2 whitespace-pre-wrap text-[14px] leading-[1.45]">{message.body}</p>
      )}

      {/* Standard image lightbox */}
      {lightboxOpen && objectUrl && isImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Photo preview"
          onClick={() => setLightboxOpen(false)}
          className="fixed inset-0 z-50 bg-[#0b1413]/92 flex flex-col"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="h-14 px-4 sm:px-6 flex items-center justify-between text-white border-b border-white/10 shrink-0"
          >
            <div className="text-xs sm:text-sm truncate">
              <span className="font-medium">{message.senderDisplayName}</span>
              <span className="text-white/60 font-mono ml-2">@{message.senderUserId}</span>
              {message.mediaName && (
                <span className="text-white/60 ml-2 hidden sm:inline">· {message.mediaName}</span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setLightboxOpen(false)}
              aria-label="Close photo preview"
              className="w-9 h-9 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex-1 min-h-0 flex items-center justify-center p-4 sm:p-8">
            <img
              src={objectUrl}
              alt={message.body || message.mediaName || 'Shared photo'}
              onClick={(e) => e.stopPropagation()}
              className="max-w-full max-h-full rounded-lg object-contain"
            />
          </div>
          {message.body && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="px-6 py-4 text-center text-sm text-white/90 border-t border-white/10 shrink-0"
            >
              {message.body}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
