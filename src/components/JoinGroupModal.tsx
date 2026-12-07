import { Link2, Loader2, Users, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { api, ApiError } from '../lib/api';
import type { GroupInvitePreview } from '../types';
import { Avatar } from './Avatar';
import { WallpaperBackdrop } from './WallpaperBackdrop';

interface JoinGroupModalProps {
  open: boolean;
  token: string;
  initialCode?: string | null;
  onClose: () => void;
  onJoined: (conversationId: string) => Promise<void>;
}

const INVITE_CODE_RE = /^[A-Za-z0-9_-]{16,48}$/;

export function extractInviteCode(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (INVITE_CODE_RE.test(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    const param = (parsed.searchParams.get('invite') || '').trim();
    if (INVITE_CODE_RE.test(param)) return param;
    const match = /\/invite\/([A-Za-z0-9_-]{16,48})/.exec(parsed.pathname);
    if (match) return match[1];
  } catch {
    const paramMatch = /[?&]invite=([A-Za-z0-9_-]{16,48})/.exec(trimmed);
    if (paramMatch) return paramMatch[1];
  }
  return null;
}

export function JoinGroupModal({
  open,
  token,
  initialCode,
  onClose,
  onJoined,
}: JoinGroupModalProps) {
  const [input, setInput] = useState('');
  const [activeCode, setActiveCode] = useState<string | null>(null);
  const [preview, setPreview] = useState<GroupInvitePreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) {
      setInput('');
      setActiveCode(null);
      setPreview(null);
      setError('');
      setLoading(false);
      setJoining(false);
      return;
    }
    if (initialCode) {
      setInput(initialCode);
      void lookupCode(initialCode);
    }
  }, [open, initialCode]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  async function lookupCode(raw: string) {
    const code = extractInviteCode(raw);
    if (!code) {
      setPreview(null);
      setActiveCode(null);
      setError('Paste a valid CyberKing group invite link or code.');
      return;
    }
    setLoading(true);
    setError('');
    setPreview(null);
    setActiveCode(code);
    try {
      const res = await api.previewGroupInvite(token, code);
      setPreview(res.preview);
    } catch (err) {
      setError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'This invite link is invalid or has been reset.',
      );
    } finally {
      setLoading(false);
    }
  }

  function handleLookupSubmit(e: FormEvent) {
    e.preventDefault();
    void lookupCode(input);
  }

  async function handleJoin() {
    if (!activeCode || !preview) return;
    setJoining(true);
    setError('');
    try {
      const res = await api.joinGroupByInvite(token, activeCode);
      await onJoined(res.conversationId);
      onClose();
    } catch (err) {
      setError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Unable to join this group.',
      );
    } finally {
      setJoining(false);
    }
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="join-group-title"
        className="w-full max-w-md rounded-xl bg-surface border border-hairline shadow-xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-hairline flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Link2 className="w-4 h-4 text-brand shrink-0" />
            <h2 id="join-group-title" className="font-display text-base font-bold text-ink truncate">
              Join group via invite link
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-muted hover:bg-canvas hover:text-ink transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <form onSubmit={handleLookupSubmit} className="flex items-center gap-2">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Paste invite link or code..."
              aria-label="Group invite link or code"
              autoFocus={!initialCode}
              className="flex-1 min-w-0 h-10 px-3 rounded-lg bg-surface-muted border border-hairline-strong text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:bg-surface focus:border-brand"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="h-10 px-4 rounded-lg border border-hairline-strong bg-surface hover:bg-canvas disabled:opacity-45 text-xs font-medium text-ink whitespace-nowrap shrink-0 transition-colors"
            >
              {loading ? 'Checking...' : 'Preview'}
            </button>
          </form>

          {error && (
            <div
              role="alert"
              className="px-3.5 py-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300"
            >
              {error}
            </div>
          )}

          {loading && !preview && (
            <div className="py-10 flex flex-col items-center justify-center gap-2 text-xs text-ink-muted">
              <Loader2 className="w-5 h-5 animate-spin text-brand" />
              <span>Looking up invite link...</span>
            </div>
          )}

          {preview && (
            <div className="rounded-xl border border-hairline overflow-hidden bg-surface-muted">
              <div className="relative h-24 overflow-hidden border-b border-hairline">
                <WallpaperBackdrop wallpaper={preview.wallpaper} token={token} variant="banner" />
              </div>
              <div className="px-5 pb-5 -mt-8 relative z-10 flex flex-col items-center text-center">
                <div className="p-1 rounded-full bg-surface-muted shadow-xs">
                  <Avatar
                    seed={preview.id}
                    label={preview.name}
                    size="xl"
                    kind={preview.type}
                    avatarFile={preview.avatarFile}
                    token={token}
                  />
                </div>
                <h3 className="mt-2.5 font-display text-lg font-bold text-ink">
                  {preview.name}
                </h3>
                <div className="mt-1 flex items-center gap-1.5 text-xs text-ink-muted tabular-nums">
                  <Users className="w-3.5 h-3.5" />
                  <span>
                    {preview.memberCount.toLocaleString()} / {preview.maxMembers.toLocaleString()}{' '}
                    members
                  </span>
                </div>
                {preview.topic && (
                  <p className="mt-2 text-xs text-ink-secondary leading-relaxed max-w-xs">
                    {preview.topic}
                  </p>
                )}

                <div className="mt-5 flex items-center justify-center gap-2 w-full">
                  <button
                    type="button"
                    onClick={onClose}
                    className="h-10 px-4 rounded-lg border border-hairline-strong bg-surface hover:bg-canvas text-xs font-medium text-ink transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={joining || preview.isFull}
                    onClick={() => void handleJoin()}
                    className="h-10 px-5 rounded-lg bg-brand hover:bg-brand-strong disabled:opacity-45 text-white text-xs font-medium transition-colors"
                  >
                    {preview.isFull
                      ? 'Group is full'
                      : preview.alreadyMember
                        ? 'Open group'
                        : joining
                          ? 'Joining...'
                          : 'Join group'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {!loading && !preview && !error && (
            <p className="text-xs text-ink-muted text-center py-4">
              Shareable group links let up to 20,000 members join directly. Ask a group creator or
              admin for a link.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
