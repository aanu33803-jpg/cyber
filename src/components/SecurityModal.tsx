import { Check, Copy, Eye, EyeOff, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { api, ApiError } from '../lib/api';

interface SecurityModalProps {
  open: boolean;
  token: string;
  email: string;
  hasRecoveryKey: boolean;
  hasPassword: boolean;
  googleLinked: boolean;
  onClose: () => void;
  onRecoveryKeyUpdated: (hasKey: boolean) => void;
}

export function SecurityModal({
  open,
  token,
  email,
  hasRecoveryKey,
  hasPassword,
  googleLinked,
  onClose,
  onRecoveryKeyUpdated,
}: SecurityModalProps) {
  const [tab, setTab] = useState<'password' | 'recovery'>('password');

  // Password change state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [passwordSaved, setPasswordSaved] = useState(false);

  // Recovery key state
  const [keyPassword, setKeyPassword] = useState('');
  const [generatingKey, setGeneratingKey] = useState(false);
  const [keyError, setKeyError] = useState('');
  const [freshKey, setFreshKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (open) {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowPasswords(false);
      setPasswordError('');
      setPasswordSaved(false);
      setKeyPassword('');
      setKeyError('');
      setFreshKey(null);
      setCopied(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  async function handleChangePassword(e: FormEvent) {
    e.preventDefault();
    setPasswordError('');
    setPasswordSaved(false);

    if (!currentPassword) {
      setPasswordError('Enter your current password.');
      return;
    }
    if (newPassword.length < 6 || newPassword.length > 128) {
      setPasswordError('New password must be between 6 and 128 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('New passwords do not match.');
      return;
    }
    if (newPassword === currentPassword) {
      setPasswordError('Choose a new password different from your current password.');
      return;
    }

    setSavingPassword(true);
    try {
      await api.changePassword(token, { currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordSaved(true);
    } catch (err) {
      setPasswordError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Unable to update password.',
      );
    } finally {
      setSavingPassword(false);
    }
  }

  async function handleGenerateRecoveryKey(e: FormEvent) {
    e.preventDefault();
    setKeyError('');
    setCopied(false);

    if (!keyPassword) {
      setKeyError('Enter your current password to verify it is you.');
      return;
    }

    setGeneratingKey(true);
    try {
      const res = await api.generateRecoveryKey(token, keyPassword);
      setFreshKey(res.recoveryKey);
      setKeyPassword('');
      onRecoveryKeyUpdated(true);
    } catch (err) {
      setKeyError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Unable to generate recovery key.',
      );
    } finally {
      setGeneratingKey(false);
    }
  }

  async function handleCopyKey() {
    if (!freshKey) return;
    try {
      await navigator.clipboard.writeText(freshKey);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setKeyError('Copy failed. Highlight and copy the key manually.');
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
      aria-labelledby="security-modal-title"
    >
      <div className="w-full max-w-md bg-surface border border-hairline rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-hairline flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 id="security-modal-title" className="font-display text-lg font-bold text-ink">
              Password & recovery
            </h2>
            <p className="text-xs text-ink-muted truncate mt-0.5">
              {email}
              {googleLinked ? ' · Google linked' : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-secondary hover:bg-canvas hover:text-ink shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pt-4">
          <div
            role="tablist"
            aria-label="Security sections"
            className="grid grid-cols-2 p-1 rounded-lg bg-canvas border border-hairline"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'password'}
              onClick={() => {
                setTab('password');
                setPasswordError('');
              }}
              className={`py-1.5 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === 'password'
                  ? 'bg-surface text-ink shadow-xs'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              Change password
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'recovery'}
              onClick={() => {
                setTab('recovery');
                setKeyError('');
              }}
              className={`py-1.5 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === 'recovery'
                  ? 'bg-surface text-ink shadow-xs'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              Recovery key
            </button>
          </div>
        </div>

        {tab === 'password' ? (
          !hasPassword ? (
            <div className="p-5 space-y-4">
              <div className="p-4 rounded-lg bg-surface-muted border border-hairline space-y-1.5">
                <div className="text-sm font-medium text-ink">Signed in with Google</div>
                <p className="text-xs text-ink-secondary leading-relaxed">
                  This account uses Google Sign-In and does not have a local password yet. If you
                  also want to log in with a password, log out and use{' '}
                  <span className="font-medium text-ink">Forgot password?</span> with a
                  verification code from an administrator or email.
                </p>
              </div>
              <div className="flex justify-end pt-2 border-t border-hairline-subtle">
                <button
                  type="button"
                  onClick={onClose}
                  className="h-10 px-4 rounded-lg border border-hairline-strong bg-surface hover:bg-surface-muted text-sm font-medium text-ink"
                >
                  Close
                </button>
              </div>
            </div>
          ) : (
          <form onSubmit={handleChangePassword} className="p-5 space-y-4">
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <label
                  htmlFor="sec-current-pw"
                  className="block text-sm font-medium text-ink"
                >
                  Current password
                </label>
                <button
                  type="button"
                  onClick={() => setShowPasswords((prev) => !prev)}
                  className="inline-flex items-center gap-1 text-xs text-ink-muted hover:text-ink"
                >
                  {showPasswords ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  {showPasswords ? 'Hide' : 'Show'}
                </button>
              </div>
              <input
                id="sec-current-pw"
                type={showPasswords ? 'text' : 'password'}
                autoComplete="current-password"
                maxLength={128}
                value={currentPassword}
                onChange={(e) => {
                  setCurrentPassword(e.target.value);
                  setPasswordSaved(false);
                }}
                placeholder="Enter current password"
                className="mt-1.5 w-full h-10 px-3 rounded-lg bg-surface border border-hairline-strong text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
              />
            </div>

            <div>
              <div className="flex items-baseline justify-between gap-2">
                <label htmlFor="sec-new-pw" className="block text-sm font-medium text-ink">
                  New password
                </label>
                <span className="text-xs text-ink-muted">Min 6 characters</span>
              </div>
              <input
                id="sec-new-pw"
                type={showPasswords ? 'text' : 'password'}
                autoComplete="new-password"
                minLength={6}
                maxLength={128}
                value={newPassword}
                onChange={(e) => {
                  setNewPassword(e.target.value);
                  setPasswordSaved(false);
                }}
                placeholder="Choose a new password"
                className="mt-1.5 w-full h-10 px-3 rounded-lg bg-surface border border-hairline-strong text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
              />
            </div>

            <div>
              <label htmlFor="sec-confirm-pw" className="block text-sm font-medium text-ink">
                Confirm new password
              </label>
              <input
                id="sec-confirm-pw"
                type={showPasswords ? 'text' : 'password'}
                autoComplete="new-password"
                minLength={6}
                maxLength={128}
                value={confirmPassword}
                onChange={(e) => {
                  setConfirmPassword(e.target.value);
                  setPasswordSaved(false);
                }}
                placeholder="Re-enter new password"
                className="mt-1.5 w-full h-10 px-3 rounded-lg bg-surface border border-hairline-strong text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
              />
              <p className="mt-1.5 text-xs text-ink-muted">
                Other active sessions on your account will be signed out automatically.
              </p>
            </div>

            {passwordError && (
              <div
                role="alert"
                className="px-3.5 py-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300"
              >
                {passwordError}
              </div>
            )}

            {passwordSaved && (
              <div
                role="status"
                className="px-3.5 py-2.5 rounded-lg bg-brand-tint border border-brand-border text-xs text-brand-deep"
              >
                Password updated. Your other sessions have been signed out.
              </div>
            )}

            <div className="flex justify-end gap-2 pt-3 border-t border-hairline-subtle">
              <button
                type="button"
                onClick={onClose}
                className="h-10 px-4 rounded-lg border border-hairline-strong bg-surface hover:bg-surface-muted text-sm font-medium text-ink"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={savingPassword}
                className="h-10 px-4 rounded-lg bg-brand hover:bg-brand-strong disabled:opacity-50 text-white text-sm font-medium"
              >
                {savingPassword ? 'Updating...' : 'Update password'}
              </button>
            </div>
          </form>
          )
        ) : (
          <form onSubmit={handleGenerateRecoveryKey} className="p-5 space-y-4">
            <div className="pb-4 border-b border-hairline-subtle">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-sm font-medium text-ink">Personal recovery key</span>
                <span
                  className={`text-xs font-medium ${
                    hasRecoveryKey ? 'text-emerald-700 dark:text-emerald-400' : 'text-ink-muted'
                  }`}
                >
                  {hasRecoveryKey ? 'Active' : 'Not set'}
                </span>
              </div>
              <p className="mt-1.5 text-xs text-ink-muted leading-relaxed">
                Use a saved recovery key on the login screen to reset a forgotten password without
                waiting for an email or admin code. Each key works once and replaces any previous
                key.
              </p>
            </div>

            {freshKey && (
              <div className="p-4 rounded-lg bg-surface-muted border border-brand-border space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-brand-deep">
                    Save this key now — shown once
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyKey()}
                    className="inline-flex items-center gap-1 text-xs font-medium text-brand-deep hover:text-brand-deep"
                  >
                    {copied ? (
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
                <div className="px-3 py-2.5 rounded-md bg-surface border border-hairline-strong font-mono text-sm font-semibold tracking-wider text-center text-ink select-all">
                  {freshKey}
                </div>
                <p className="text-[11px] text-ink-secondary leading-relaxed">
                  Store it in a password manager or offline note. Only a one-way cryptographic hash
                  is stored on the server.
                </p>
              </div>
            )}

            {!hasPassword ? (
              <p className="text-xs text-ink-secondary leading-relaxed">
                Recovery keys require a local password. Because this account uses Google Sign-In,
                you can always sign back in directly with Google.
              </p>
            ) : (
              <div>
                <label htmlFor="sec-key-pw" className="block text-sm font-medium text-ink">
                  Confirm current password
                </label>
                <input
                  id="sec-key-pw"
                  type="password"
                  autoComplete="current-password"
                  maxLength={128}
                  value={keyPassword}
                  onChange={(e) => setKeyPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="mt-1.5 w-full h-10 px-3 rounded-lg bg-surface border border-hairline-strong text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
                />
              </div>
            )}

            {keyError && (
              <div
                role="alert"
                className="px-3.5 py-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300"
              >
                {keyError}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-3 border-t border-hairline-subtle">
              <button
                type="button"
                onClick={onClose}
                className="h-10 px-4 rounded-lg border border-hairline-strong bg-surface hover:bg-surface-muted text-sm font-medium text-ink"
              >
                Close
              </button>
              {hasPassword && (
                <button
                  type="submit"
                  disabled={generatingKey}
                  className="h-10 px-4 rounded-lg bg-brand hover:bg-brand-strong disabled:opacity-50 text-white text-sm font-medium"
                >
                  {generatingKey
                    ? 'Generating...'
                    : hasRecoveryKey
                      ? 'Rotate recovery key'
                      : 'Generate recovery key'}
                </button>
              )}
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
