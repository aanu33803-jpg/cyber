import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ApiError } from '../lib/api';
import type { AutoReplySettings } from '../types';

interface AutoReplyModalProps {
  open: boolean;
  initial: AutoReplySettings;
  onClose: () => void;
  onSave: (settings: AutoReplySettings) => Promise<void>;
}

const PRESETS = [
  {
    label: 'Away for now',
    text: 'I am currently offline and will reply as soon as I am back.',
  },
  {
    label: 'In focus mode',
    text: 'I am stepped away focusing on deep work. Leave a text or voice message and I will check it later.',
  },
  {
    label: 'Out of office',
    text: 'Thanks for reaching out — I am out of office today and offline. I will follow up tomorrow.',
  },
];

const COOLDOWN_OPTIONS = [
  { value: 0, label: 'Every message' },
  { value: 60, label: 'Once per minute' },
  { value: 300, label: 'Once per 5 min' },
  { value: 1800, label: 'Once per 30 min' },
  { value: 3600, label: 'Once per hour' },
];

export function AutoReplyModal({ open, initial, onClose, onSave }: AutoReplyModalProps) {
  const [enabled, setEnabled] = useState(initial.enabled);
  const [message, setMessage] = useState(initial.message);
  const [cooldownSec, setCooldownSec] = useState(initial.cooldownSec);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setEnabled(initial.enabled);
      setMessage(initial.message);
      setCooldownSec(initial.cooldownSec);
      setError('');
    }
  }, [open, initial]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = message.trim();
    if (enabled && trimmed.length === 0) {
      setError('Enter a message before enabling offline auto-reply.');
      return;
    }
    setError('');
    setSaving(true);
    try {
      await onSave({
        enabled,
        message: trimmed || initial.message,
        cooldownSec,
      });
      onClose();
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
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
      aria-labelledby="autoreply-title"
    >
      <div className="w-full max-w-md bg-surface border border-hairline rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-hairline flex items-center justify-between gap-4">
          <h2 id="autoreply-title" className="font-display text-lg font-bold text-ink">
            Offline auto-reply
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-secondary hover:bg-canvas hover:text-ink"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-5">
          <div className="flex items-start justify-between gap-4 pb-4 border-b border-hairline-subtle">
            <div>
              <div className="text-sm font-medium text-ink">
                Reply automatically when offline
              </div>
              <p className="mt-1 text-xs text-ink-muted leading-relaxed">
                When someone sends you a direct message or voice message while you have no active
                CyberKing session, your away note is sent automatically without clearing your unread
                badge.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              aria-label="Enable offline auto-reply"
              onClick={() => setEnabled((prev) => !prev)}
              className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-surface ${
                enabled
                  ? 'bg-brand border-brand'
                  : 'bg-hairline border-hairline-strong'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow-xs transform transition-transform duration-150 ${
                  enabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <div>
            <div className="flex items-baseline justify-between gap-2">
              <label htmlFor="autoreply-msg" className="text-sm font-medium text-ink">
                Away message
              </label>
              <span className="text-xs font-mono tabular-nums text-ink-muted">
                {message.length}/500
              </span>
            </div>
            <textarea
              id="autoreply-msg"
              rows={3}
              maxLength={500}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Write the direct message sent while you are offline..."
              className="mt-1.5 w-full px-3 py-2.5 rounded-lg bg-surface border border-hairline-strong text-sm text-ink placeholder:text-ink-muted resize-none focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
            />
            <div className="mt-2 flex flex-wrap gap-2">
              {PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => setMessage(preset.text)}
                  className="px-2.5 py-1 rounded-md border border-hairline bg-surface-muted hover:bg-canvas text-xs text-ink-secondary hover:text-ink transition-colors whitespace-nowrap"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="autoreply-cooldown" className="block text-sm font-medium text-ink">
              Repeat limit per conversation
            </label>
            <select
              id="autoreply-cooldown"
              value={cooldownSec}
              onChange={(e) => setCooldownSec(Number(e.target.value))}
              className="mt-1.5 w-full h-10 px-3 rounded-lg bg-surface border border-hairline-strong text-sm text-ink focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
            >
              {COOLDOWN_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <p className="mt-1 text-xs text-ink-muted">
              Resets automatically each time you come back online.
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="px-3.5 py-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300"
            >
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-hairline-subtle">
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-4 rounded-lg border border-hairline-strong bg-surface hover:bg-surface-muted text-sm font-medium text-ink"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-10 px-4 rounded-lg bg-brand hover:bg-brand-strong disabled:opacity-50 text-white text-sm font-medium"
            >
              {saving ? 'Saving...' : 'Save settings'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
