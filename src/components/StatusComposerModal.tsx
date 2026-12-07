import {
  Camera,
  Clock,
  Film,
  Image as ImageIcon,
  Loader2,
  Send,
  Upload,
  User,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent, FormEvent } from 'react';
import type { ConversationSummary, StatusUpdateItem } from '../types';
import { formatFileSize } from './MediaBubble';

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_VIDEO_BYTES = 25 * 1024 * 1024;
const ACCEPTED_TYPES = new Set([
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

interface StatusComposerModalProps {
  open: boolean;
  groups: ConversationSummary[];
  initialConversationId?: string | null;
  onClose: () => void;
  onPostStatus: (payload: {
    file: File;
    conversationId: string | null;
    caption: string;
    durationMs: number;
  }) => Promise<StatusUpdateItem>;
}

export function StatusComposerModal({
  open,
  groups,
  initialConversationId = null,
  onClose,
  onPostStatus,
}: StatusComposerModalProps) {
  const [targetScope, setTargetScope] = useState<'profile' | 'group'>(
    initialConversationId ? 'group' : 'profile',
  );
  const [selectedGroupId, setSelectedGroupId] = useState<string>(
    initialConversationId ?? groups[0]?.id ?? '',
  );
  const [file, setFile] = useState<File | null>(null);
  const [mediaKind, setMediaKind] = useState<'image' | 'video' | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [durationMs, setDurationMs] = useState<number>(5000);
  const [caption, setCaption] = useState('');
  const [dragging, setDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const selectableGroups = useMemo(
    () => groups.filter((c) => c.type === 'group' || c.type === 'channel'),
    [groups],
  );

  // Sync defaults whenever the modal opens
  useEffect(() => {
    if (!open) return;
    if (initialConversationId && selectableGroups.some((g) => g.id === initialConversationId)) {
      setTargetScope('group');
      setSelectedGroupId(initialConversationId);
    } else {
      setTargetScope('profile');
      setSelectedGroupId(selectableGroups[0]?.id ?? '');
    }
    setError(null);
  }, [open, initialConversationId, selectableGroups]);

  // Revoke preview URL when changed or unmounted
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  // Reset form when closed
  useEffect(() => {
    if (!open) {
      setFile(null);
      setMediaKind(null);
      setPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      setDurationMs(5000);
      setCaption('');
      setError(null);
      setDragging(false);
      setSubmitting(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, submitting, onClose]);

  if (!open) return null;

  function applySelectedFile(nextFile: File | null | undefined) {
    if (!nextFile) return;
    setError(null);
    const mime = (nextFile.type || '').split(';')[0].trim().toLowerCase();
    if (!ACCEPTED_TYPES.has(mime)) {
      setError('Please choose a JPEG, PNG, WebP, GIF photo or MP4, WebM, MOV, OGG video.');
      return;
    }
    const isImage = mime.startsWith('image/');
    const maxBytes = isImage ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES;
    if (nextFile.size > maxBytes) {
      setError(isImage ? 'Status photos must be under 10 MB.' : 'Status videos must be under 25 MB.');
      return;
    }
    if (nextFile.size < 12) {
      setError('This file appears to be empty.');
      return;
    }

    const url = URL.createObjectURL(nextFile);
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return url;
    });
    setFile(nextFile);
    setMediaKind(isImage ? 'image' : 'video');
    setDurationMs(isImage ? 5000 : 15000);
  }

  function handleFileInput(e: ChangeEvent<HTMLInputElement>) {
    applySelectedFile(e.target.files?.[0]);
    e.target.value = '';
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    applySelectedFile(e.dataTransfer.files?.[0]);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!file || submitting) return;
    if (targetScope === 'group' && !selectedGroupId) {
      setError('Select a group to post your status update.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onPostStatus({
        file,
        conversationId: targetScope === 'group' ? selectedGroupId : null,
        caption: caption.trim(),
        durationMs,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to post status update.');
    } finally {
      setSubmitting(false);
    }
  }

  const chosenGroup = selectableGroups.find((g) => g.id === selectedGroupId) ?? null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="status-composer-title"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        className="w-full sm:max-w-lg bg-surface border border-hairline rounded-t-2xl sm:rounded-2xl overflow-hidden flex flex-col max-h-[92dvh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-hairline flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-brand-tint text-brand-deep flex items-center justify-center shrink-0">
              <Camera className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="status-composer-title"
                className="font-display text-base font-bold text-ink truncate"
              >
                New status update
              </h2>
              <p className="text-xs text-ink-muted flex items-center gap-1">
                <Clock className="w-3 h-3 shrink-0" />
                <span>Visible for 24 hours</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close status composer"
            className="w-9 h-9 rounded-lg flex items-center justify-center text-ink-secondary hover:bg-canvas hover:text-ink transition-colors disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto scroll-quiet p-5 space-y-4">
          {/* Audience selector */}
          <div className="space-y-2">
            <label className="block text-xs font-medium text-ink-secondary">Share to</label>
            <div
              role="radiogroup"
              aria-label="Status audience"
              className="grid grid-cols-2 p-0.5 rounded-lg bg-canvas border border-hairline gap-0.5"
            >
              <button
                type="button"
                role="radio"
                aria-checked={targetScope === 'profile'}
                onClick={() => setTargetScope('profile')}
                className={`h-9 px-3 rounded-md text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                  targetScope === 'profile'
                    ? 'bg-surface text-ink shadow-xs'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                <User className="w-3.5 h-3.5 shrink-0" />
                <span>My profile</span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={targetScope === 'group'}
                disabled={selectableGroups.length === 0}
                onClick={() => {
                  setTargetScope('group');
                  if (!selectedGroupId && selectableGroups[0]) {
                    setSelectedGroupId(selectableGroups[0].id);
                  }
                }}
                className={`h-9 px-3 rounded-md text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed ${
                  targetScope === 'group'
                    ? 'bg-surface text-ink shadow-xs'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                <Users className="w-3.5 h-3.5 shrink-0" />
                <span>A group</span>
              </button>
            </div>

            {targetScope === 'group' && selectableGroups.length > 0 && (
              <div className="pt-1">
                <label htmlFor="status-group-select" className="sr-only">
                  Select group
                </label>
                <select
                  id="status-group-select"
                  value={selectedGroupId}
                  onChange={(e) => setSelectedGroupId(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg bg-canvas border border-hairline-strong text-sm text-ink focus:outline-none focus:bg-surface focus:border-brand transition-colors"
                >
                  {selectableGroups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name} ({g.memberCount.toLocaleString()}{' '}
                      {g.memberCount === 1 ? 'member' : 'members'})
                    </option>
                  ))}
                </select>
                {chosenGroup && (
                  <p className="mt-1 text-[11px] text-ink-muted flex items-center gap-1">
                    <Users className="w-3 h-3 shrink-0" />
                    <span>Only members of this group can view this status update.</span>
                  </p>
                )}
              </div>
            )}
          </div>

          {/* File picker / preview stage */}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime,video/ogg"
            onChange={handleFileInput}
            className="hidden"
          />

          {!file || !previewUrl ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={handleDrop}
              className={`rounded-xl border border-dashed p-8 text-center transition-colors ${
                dragging
                  ? 'border-brand bg-brand-tint/40'
                  : 'border-hairline-strong bg-canvas hover:border-brand/70'
              }`}
            >
              <div className="w-12 h-12 rounded-full bg-surface border border-hairline mx-auto flex items-center justify-center text-brand">
                <Upload className="w-5 h-5" />
              </div>
              <p className="mt-3 text-sm font-medium text-ink">
                Choose a photo or video from your gallery
              </p>
              <p className="mt-1 text-xs text-ink-muted">
                Photos up to 10 MB · Videos up to 25 MB
              </p>
              <div className="mt-4 flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="h-9 px-4 rounded-lg bg-brand hover:bg-brand-strong text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  <span>Select photo or video</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-xl overflow-hidden bg-[#0a100f] border border-hairline">
              <div className="relative flex items-center justify-center max-h-72 min-h-48">
                {mediaKind === 'image' ? (
                  <img
                    src={previewUrl}
                    alt="Status preview"
                    referrerPolicy="no-referrer"
                    className="max-h-72 w-full object-contain"
                  />
                ) : (
                  <video
                    src={previewUrl}
                    controls
                    playsInline
                    onLoadedMetadata={(e) => {
                      const d = e.currentTarget.duration;
                      if (Number.isFinite(d) && d > 0) {
                        setDurationMs(Math.min(Math.max(Math.round(d * 1000), 2000), 60000));
                      }
                    }}
                    className="max-h-72 w-full object-contain"
                  />
                )}
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => fileInputRef.current?.click()}
                  className="absolute top-2.5 right-2.5 h-8 px-2.5 rounded-lg bg-black/70 hover:bg-black/85 text-white text-xs font-medium backdrop-blur-xs transition-colors"
                >
                  Replace
                </button>
              </div>
              <div className="px-3.5 py-2 bg-surface-muted border-t border-hairline flex items-center justify-between gap-2 text-xs text-ink-muted">
                <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                  {mediaKind === 'video' ? (
                    <Film className="w-3.5 h-3.5 shrink-0 text-brand" />
                  ) : (
                    <ImageIcon className="w-3.5 h-3.5 shrink-0 text-brand" />
                  )}
                  <span className="truncate text-ink">{file.name}</span>
                </span>
                <span className="font-mono tabular-nums shrink-0">
                  {formatFileSize(file.size)}
                  {mediaKind === 'video' ? ` · ${Math.round(durationMs / 1000)}s` : ''}
                </span>
              </div>
            </div>
          )}

          {/* Optional caption */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label htmlFor="status-caption-input" className="text-xs font-medium text-ink-secondary">
                Caption (optional)
              </label>
              <span className="text-[11px] font-mono tabular-nums text-ink-muted">
                {caption.length}/300
              </span>
            </div>
            <textarea
              id="status-caption-input"
              rows={2}
              maxLength={300}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Add a caption to your status..."
              className="w-full px-3 py-2 rounded-lg bg-canvas border border-hairline-strong text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:bg-surface focus:border-brand transition-colors resize-none"
            />
          </div>

          {error && (
            <p
              role="alert"
              className="text-xs text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 rounded-lg px-3 py-2"
            >
              {error}
            </p>
          )}

          {/* Actions */}
          <div className="pt-1 flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="h-10 px-4 rounded-lg border border-hairline-strong bg-surface hover:bg-canvas text-ink text-sm font-medium transition-colors whitespace-nowrap disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!file || submitting}
              className="h-10 px-4 rounded-lg bg-brand hover:bg-brand-strong text-white text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Posting...</span>
                </>
              ) : (
                <>
                  <Send className="w-4 h-4" />
                  <span>Post status</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
