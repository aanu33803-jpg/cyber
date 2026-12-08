import { Clock, LogOut, Moon, RefreshCw, Sun, Terminal } from 'lucide-react';
import { useState } from 'react';
import { formatFullDate } from '../lib/format';
import type { UserSelf } from '../types';

interface PendingViewProps {
  user: UserSelf;
  wsConnected: boolean;
  theme: 'light' | 'dark' | 'neon';
  onToggleTheme: () => void;
  onRefresh: () => Promise<void>;
  onLogout: () => Promise<void>;
}

export function PendingView({
  user,
  wsConnected,
  theme,
  onToggleTheme,
  onRefresh,
  onLogout,
}: PendingViewProps) {
  const [checking, setChecking] = useState(false);

  async function handleRefresh() {
    setChecking(true);
    try {
      await onRefresh();
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="min-h-dvh flex flex-col bg-canvas">
      <header className="h-16 px-6 sm:px-10 bg-surface border-b border-hairline flex items-center justify-between gap-4 sm:gap-8">
        <div className="flex items-center gap-2.5 text-ink whitespace-nowrap shrink-0">
          <img
            src="/assets/aistudio/IMG_0239_83a4d31c.jpeg"
            alt="CyberKing"
            className="w-8 h-8 rounded-lg object-cover ring-1 ring-hairline shrink-0"
          />
          <span className="font-display text-lg font-bold tracking-tight">CyberKing</span>
        </div>

        <span className="hidden sm:inline text-sm text-ink-secondary font-mono truncate">
          @{user.userId}
        </span>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={
              theme === 'neon'
                ? 'Switch to dark mode'
                : theme === 'dark'
                  ? 'Switch to light mode'
                  : 'Switch to Neon Matrix mode'
            }
            title={
              theme === 'neon'
                ? 'Neon Matrix · Click for Dark'
                : theme === 'dark'
                  ? 'Dark · Click for Light'
                  : 'Light · Click for Neon Matrix'
            }
            className={`w-9 h-9 rounded-lg border inline-flex items-center justify-center transition-colors shrink-0 ${
              theme === 'neon'
                ? 'border-[#00ffcc]/45 bg-[#121212] text-[#00ffcc] hover:bg-[#00ffcc]/10'
                : 'border-hairline-strong bg-surface hover:bg-surface-muted text-ink-secondary hover:text-ink'
            }`}
          >
            {theme === 'neon' ? (
              <Terminal className="w-4 h-4" />
            ) : theme === 'dark' ? (
              <Sun className="w-4 h-4" />
            ) : (
              <Moon className="w-4 h-4" />
            )}
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-hairline-strong bg-surface hover:bg-surface-muted text-sm font-medium text-ink transition-colors whitespace-nowrap shrink-0"
          >
            <LogOut className="w-4 h-4 text-ink-secondary" />
            Log out
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-lg bg-surface border border-hairline rounded-xl p-8 sm:p-10">
          <div className="w-11 h-11 rounded-lg bg-brand-tint text-brand-deep flex items-center justify-center">
            <Clock className="w-5 h-5" strokeWidth={2} />
          </div>

          <h1 className="mt-6 font-display text-2xl sm:text-3xl font-bold tracking-tight text-ink text-balance">
            Account access paused
          </h1>
          <p className="mt-2.5 text-[15px] leading-relaxed text-ink-secondary">
            An administrator must activate or restore your account before you can enter CyberKing.
            Keep this tab open — access unlocks automatically once updated.
          </p>

          <dl className="mt-7 divide-y divide-hairline-subtle border-y border-hairline-subtle text-sm">
            <div className="py-3 flex items-center justify-between gap-4">
              <dt className="text-ink-muted">User ID</dt>
              <dd className="font-mono font-medium text-ink">@{user.userId}</dd>
            </div>
            <div className="py-3 flex items-center justify-between gap-4">
              <dt className="text-ink-muted">Email</dt>
              <dd className="text-ink truncate">{user.email}</dd>
            </div>
            <div className="py-3 flex items-center justify-between gap-4">
              <dt className="text-ink-muted">Requested</dt>
              <dd className="text-ink tabular-nums">{formatFullDate(user.createdAt)}</dd>
            </div>
            <div className="py-3 flex items-center justify-between gap-4">
              <dt className="text-ink-muted">Status</dt>
              <dd className="text-amber-700 dark:text-amber-400 font-medium">
                Pending review{wsConnected ? ' · Listening live' : ''}
              </dd>
            </div>
          </dl>

          <div className="mt-7 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={checking}
              className="flex-1 inline-flex items-center justify-center gap-2 h-11 px-4 rounded-lg bg-brand hover:bg-brand-strong disabled:opacity-60 text-white text-sm font-medium transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`w-4 h-4 ${checking ? 'animate-spin' : ''}`} />
              {checking ? 'Checking...' : 'Check status'}
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center justify-center gap-2 h-11 px-5 rounded-lg border border-hairline-strong bg-surface hover:bg-surface-muted text-sm font-medium text-ink transition-colors whitespace-nowrap"
            >
              Log out
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}
