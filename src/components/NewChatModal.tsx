import { Info, Users, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { ApiError } from '../lib/api';
import { USER_ID_PATTERN } from '../lib/format';
import type { DirectoryUser } from '../types';
import { Avatar } from './Avatar';

interface NewChatModalProps {
  open: boolean;
  token?: string;
  currentUid: string;
  users: DirectoryUser[];
  onClose: () => void;
  onStartDm: (targetUserId: string) => Promise<void>;
  onOpenCreateGroup: () => void;
  onInspectUser: (uid: string) => void;
}

export function NewChatModal({
  open,
  token,
  currentUid,
  users,
  onClose,
  onStartDm,
  onOpenCreateGroup,
  onInspectUser,
}: NewChatModalProps) {
  const [handleInput, setHandleInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (open) {
      setError('');
      setHandleInput('');
    }
  }, [open]);

  const otherUsers = useMemo(
    () => users.filter((u) => u.uid !== currentUid),
    [users, currentUid],
  );

  const filteredDmUsers = useMemo(() => {
    const q = handleInput.trim().toLowerCase().replace(/^@+/, '');
    if (!q) return otherUsers;
    return otherUsers.filter(
      (u) => u.userId.includes(q) || u.displayName.toLowerCase().includes(q),
    );
  }, [otherUsers, handleInput]);

  if (!open) return null;

  async function handleDmSubmit(e: FormEvent) {
    e.preventDefault();
    const cleaned = handleInput.trim().toLowerCase().replace(/^@+/, '');
    if (!USER_ID_PATTERN.test(cleaned)) {
      setError('Enter a valid @user_id (3–20 lowercase letters, numbers, or _).');
      return;
    }
    await launchDm(cleaned);
  }

  async function launchDm(targetUserId: string) {
    setError('');
    setSubmitting(true);
    try {
      await onStartDm(targetUserId);
      onClose();
    } catch (err) {
      setError(
        err instanceof ApiError || err instanceof Error ? err.message : 'Unable to start chat.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-chat-title"
    >
      <div className="w-full max-w-md bg-surface border border-hairline rounded-xl overflow-hidden flex flex-col max-h-[85dvh]">
        <div className="px-5 py-4 border-b border-hairline flex items-center justify-between gap-4">
          <h2 id="new-chat-title" className="font-display text-lg font-bold text-ink">
            New direct message
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-secondary hover:bg-canvas hover:text-ink transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="mx-5 mt-3 px-3.5 py-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        <form onSubmit={(e) => void handleDmSubmit(e)} className="p-5 flex-1 min-h-0 flex flex-col gap-4">
          <div>
            <label htmlFor="dm-handle" className="block text-sm font-medium text-ink">
              Find by user ID
            </label>
            <div className="mt-1.5 flex gap-2">
              <div className="relative flex-1">
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 font-mono text-sm text-ink-muted"
                >
                  @
                </span>
                <input
                  id="dm-handle"
                  type="text"
                  autoFocus
                  maxLength={21}
                  value={handleInput}
                  onChange={(e) => setHandleInput(e.target.value)}
                  placeholder="user_id or name"
                  className="w-full h-10 pl-7 pr-3 rounded-lg bg-surface border border-hairline-strong text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
                />
              </div>
              <button
                type="submit"
                disabled={submitting || !handleInput.trim()}
                className="h-10 px-4 rounded-lg bg-brand hover:bg-brand-strong disabled:opacity-50 text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0"
              >
                Open
              </button>
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto scroll-quiet border-t border-hairline-subtle pt-3">
            {filteredDmUsers.length === 0 ? (
              <p className="py-8 text-center text-sm text-ink-muted">
                {otherUsers.length === 0
                  ? 'No other active members yet. Once another user signs up, they appear here.'
                  : 'No member matches that search.'}
              </p>
            ) : (
              <ul className="divide-y divide-hairline-subtle">
                {filteredDmUsers.map((member) => (
                  <li key={member.uid} className="flex items-center gap-1 py-1">
                    <button
                      type="button"
                      disabled={submitting || member.blockedByMe}
                      onClick={() => void launchDm(member.userId)}
                      className="flex-1 min-w-0 py-2 px-2 rounded-lg flex items-center gap-3 hover:bg-canvas disabled:opacity-55 transition-colors text-left"
                    >
                      <Avatar
                        seed={member.uid}
                        label={member.displayName}
                        size="sm"
                        kind={member.isBot ? 'bot' : 'user'}
                        avatarFile={member.avatarFile}
                        token={token}
                        online={member.online && !member.blockedByMe}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium text-ink truncate">
                          {member.displayName}
                        </div>
                        <div className="text-xs text-ink-muted font-mono truncate">
                          @{member.userId}
                          {member.isBot ? ' · AI Assistant' : ''}
                          {member.blockedByMe
                            ? ' · Blocked'
                            : member.online
                              ? ' · Online'
                              : ''}
                          {member.isAdmin ? ' · Admin' : ''}
                        </div>
                      </div>
                      <span className="text-xs font-medium text-brand-deep whitespace-nowrap">
                        {member.blockedByMe ? 'Blocked' : 'Message'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onInspectUser(member.uid);
                      }}
                      aria-label={`View ${member.displayName} profile`}
                      title="View profile"
                      className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-secondary hover:bg-canvas hover:text-ink shrink-0"
                    >
                      <Info className="w-4 h-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="pt-3 border-t border-hairline-subtle flex items-center justify-between gap-3">
            <span className="text-xs text-ink-muted">Starting a group instead?</span>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenCreateGroup();
              }}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-brand-deep hover:underline"
            >
              <Users className="w-3.5 h-3.5" />
              <span>Open group creator</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
