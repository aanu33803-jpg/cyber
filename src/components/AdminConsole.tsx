import { ArrowLeft, Camera, Check, Copy, Loader2, RotateCcw, Search, Shield, X } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { ApiError } from '../lib/api';
import { formatConversationTime, formatRelativeLastSeen } from '../lib/format';
import type { AdminUserRecord, UserReportRecord } from '../types';
import { Avatar } from './Avatar';

const REPORT_REASON_LABELS: Record<string, string> = {
  spam: 'Spam',
  harassment: 'Harassment',
  inappropriate_media: 'Inappropriate media',
  impersonation: 'Impersonation',
  scam: 'Scam or phishing',
  other: 'Other',
};

interface IssuedResetCode {
  code: string;
  expiresAt: number;
  userId: string;
  email: string;
}

interface AdminConsoleProps {
  token?: string;
  currentUid: string;
  users: AdminUserRecord[];
  reports: UserReportRecord[];
  loading: boolean;
  botAvatarFile?: string | null;
  onUploadBotAvatar?: (file: File) => Promise<void>;
  onDeleteBotAvatar?: () => Promise<void>;
  onBackMobile: () => void;
  onApprove: (uid: string) => Promise<void>;
  onRevoke: (uid: string) => Promise<void>;
  onToggleRole: (uid: string, nextIsAdmin: boolean) => Promise<void>;
  onDelete: (uid: string) => Promise<void>;
  onStartDm: (userId: string) => Promise<void>;
  onIssueResetCode: (uid: string) => Promise<IssuedResetCode>;
  onDismissResetRequest: (uid: string) => Promise<void>;
  onUpdateReportStatus: (reportId: string, status: 'reviewed' | 'dismissed') => Promise<void>;
}

export function AdminConsole({
  token,
  currentUid,
  users,
  reports,
  loading,
  botAvatarFile,
  onUploadBotAvatar,
  onDeleteBotAvatar,
  onBackMobile,
  onApprove,
  onRevoke,
  onToggleRole,
  onDelete,
  onStartDm,
  onIssueResetCode,
  onDismissResetRequest,
  onUpdateReportStatus,
}: AdminConsoleProps) {
  const [filter, setFilter] = useState<'pending' | 'resets' | 'approved' | 'all' | 'reports'>('all');
  const [query, setQuery] = useState('');
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [confirmDeleteUid, setConfirmDeleteUid] = useState<string | null>(null);
  const [issuedReset, setIssuedReset] = useState<IssuedResetCode | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [uploadingBotAvatar, setUploadingBotAvatar] = useState(false);
  const [botAvatarSaved, setBotAvatarSaved] = useState(false);
  const botAvatarInputRef = useRef<HTMLInputElement | null>(null);
  const [error, setError] = useState('');

  const counts = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let online = 0;
    let resets = 0;
    for (const u of users) {
      if (u.pendingResetRequestedAt) resets += 1;
      if (u.approved) {
        approved += 1;
        if (u.online) online += 1;
      } else {
        pending += 1;
      }
    }
    const openReports = reports.filter((r) => r.status === 'open').length;
    return {
      pending,
      resets,
      approved,
      all: users.length,
      online,
      openReports,
      totalReports: reports.length,
    };
  }, [users, reports]);

  const effectiveFilter = filter === 'resets' && counts.resets === 0 ? 'all' : filter;

  const userApprovedByUid = useMemo(() => {
    const map = new Map<string, boolean>();
    for (const u of users) map.set(u.uid, u.approved);
    return map;
  }, [users]);

  const filteredReports = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/^@+/, '');
    if (!q) return reports;
    return reports.filter(
      (r) =>
        r.reportedUserId.includes(q) ||
        r.reportedDisplayName.toLowerCase().includes(q) ||
        r.reporterUserId.includes(q) ||
        r.reason.includes(q) ||
        r.details.toLowerCase().includes(q),
    );
  }, [reports, query]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/^@+/, '');
    return users.filter((u) => {
      if (effectiveFilter === 'pending' && u.approved) return false;
      if (effectiveFilter === 'resets' && !u.pendingResetRequestedAt) return false;
      if (effectiveFilter === 'approved' && !u.approved) return false;
      if (!q) return true;
      return (
        u.userId.includes(q) ||
        u.displayName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q)
      );
    });
  }, [users, effectiveFilter, query]);

  async function runAction(uid: string, fn: () => Promise<void>) {
    setError('');
    setBusyUid(uid);
    try {
      await fn();
      setConfirmDeleteUid(null);
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusyUid(null);
    }
  }

  async function handleCopyIssuedCode() {
    if (!issuedReset) return;
    try {
      await navigator.clipboard.writeText(issuedReset.code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      setError('Copy failed. Highlight and copy the code manually.');
    }
  }

  async function handlePickBotAvatar(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onUploadBotAvatar) return;
    const baseMime = (file.type || '').split(';')[0].trim().toLowerCase();
    const lowerName = (file.name || '').toLowerCase();
    const validType =
      baseMime === 'image/jpeg' ||
      baseMime === 'image/jpg' ||
      baseMime === 'image/png' ||
      baseMime === 'image/webp' ||
      lowerName.endsWith('.jpg') ||
      lowerName.endsWith('.jpeg') ||
      lowerName.endsWith('.png') ||
      lowerName.endsWith('.webp');
    if (!validType) {
      setError("Mia's profile picture must be JPEG, PNG, or WebP.");
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setError("Mia's profile picture must be 4 MB or smaller.");
      return;
    }
    setError('');
    setUploadingBotAvatar(true);
    try {
      await onUploadBotAvatar(file);
      setBotAvatarSaved(true);
      setTimeout(() => setBotAvatarSaved(false), 2000);
    } catch (err) {
      setError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : "Unable to update Mia's profile picture.",
      );
    } finally {
      setUploadingBotAvatar(false);
    }
  }

  async function handleResetBotAvatar() {
    if (!onDeleteBotAvatar) return;
    setError('');
    setUploadingBotAvatar(true);
    try {
      await onDeleteBotAvatar();
      setBotAvatarSaved(true);
      setTimeout(() => setBotAvatarSaved(false), 2000);
    } catch (err) {
      setError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : "Unable to reset Mia's profile picture.",
      );
    } finally {
      setUploadingBotAvatar(false);
    }
  }

  return (
    <section className="flex-1 flex flex-col min-w-0 bg-surface-muted h-full">
      <header className="h-16 px-4 sm:px-8 bg-surface border-b border-hairline flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBackMobile}
            aria-label="Back to sidebar"
            className="md:hidden w-9 h-9 -ml-1 rounded-lg flex items-center justify-center text-ink-secondary hover:bg-canvas"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <h1 className="font-display text-lg font-bold text-ink truncate">
              Members & access
            </h1>
            <p className="text-xs text-ink-muted tabular-nums truncate">
              {counts.approved} active · {counts.online} online
              {counts.pending > 0 ? ` · ${counts.pending} inactive` : ''}
              {counts.resets > 0 ? ` · ${counts.resets} reset requested` : ''}
              {counts.openReports > 0 ? ` · ${counts.openReports} open reports` : ''}
            </p>
          </div>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto scroll-quiet px-4 py-6 sm:px-8">
        <div className="max-w-5xl mx-auto">
          {onUploadBotAvatar && (
            <div className="mb-5 p-4 rounded-xl bg-surface border border-hairline flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <input
                ref={botAvatarInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                onChange={(e) => void handlePickBotAvatar(e)}
                className="hidden"
              />
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="relative shrink-0">
                  <Avatar
                    seed="bot_echo"
                    label="Mia"
                    size="lg"
                    kind="bot"
                    avatarFile={botAvatarFile}
                    token={token}
                    online
                  />
                  <button
                    type="button"
                    disabled={uploadingBotAvatar}
                    onClick={() => botAvatarInputRef.current?.click()}
                    aria-label="Upload Mia profile picture"
                    className="absolute -bottom-0.5 -right-0.5 w-6 h-6 rounded-full bg-brand hover:bg-brand-strong text-white ring-2 ring-surface flex items-center justify-center transition-colors disabled:opacity-60"
                  >
                    {uploadingBotAvatar ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Camera className="w-3 h-3" />
                    )}
                  </button>
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="font-display text-sm font-bold text-ink">Mia</h2>
                    <span className="text-xs font-mono text-ink-muted">@mia</span>
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-brand-deep">
                      <Shield className="w-3 h-3" />
                      Admin-only photo
                    </span>
                  </div>
                  <p className="text-xs text-ink-muted mt-0.5">
                    AI bot · Communicates exclusively in English &amp; Malayalam (മലയാളം). Only
                    admins can change Mia&apos;s profile picture.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                {botAvatarSaved && (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                    <Check className="w-3.5 h-3.5" />
                    Updated
                  </span>
                )}
                <button
                  type="button"
                  disabled={uploadingBotAvatar}
                  onClick={() => botAvatarInputRef.current?.click()}
                  className="h-9 px-3 rounded-lg bg-brand hover:bg-brand-strong disabled:opacity-55 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  {uploadingBotAvatar ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Camera className="w-3.5 h-3.5" />
                  )}
                  <span>{uploadingBotAvatar ? 'Uploading...' : 'Change photo'}</span>
                </button>
                {botAvatarFile && onDeleteBotAvatar && (
                  <button
                    type="button"
                    disabled={uploadingBotAvatar}
                    onClick={() => void handleResetBotAvatar()}
                    className="h-9 px-3 rounded-lg border border-hairline-strong bg-surface hover:bg-surface-muted disabled:opacity-55 text-ink-secondary hover:text-ink text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset default</span>
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div
              role="tablist"
              aria-label="Filter members and reports"
              className="inline-flex items-center p-1 rounded-lg bg-linen border border-hairline self-start overflow-x-auto max-w-full"
            >
              {(
                [
                  { id: 'all', label: `All (${counts.all})` },
                  { id: 'approved', label: `Active (${counts.approved})` },
                  ...(counts.pending > 0 || effectiveFilter === 'pending'
                    ? [{ id: 'pending' as const, label: `Inactive (${counts.pending})` }]
                    : []),
                  ...(counts.resets > 0
                    ? [{ id: 'resets' as const, label: `Resets (${counts.resets})` }]
                    : []),
                  {
                    id: 'reports',
                    label:
                      counts.openReports > 0
                        ? `Reports (${counts.openReports} open)`
                        : `Reports (${counts.totalReports})`,
                  },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={effectiveFilter === tab.id}
                  onClick={() => setFilter(tab.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap tabular-nums ${
                    effectiveFilter === tab.id
                      ? 'bg-surface text-ink shadow-xs'
                      : tab.id === 'resets'
                        ? 'text-amber-700 dark:text-amber-400 hover:text-amber-800 dark:hover:text-amber-300'
                        : tab.id === 'reports' && counts.openReports > 0
                          ? 'text-rose-700 dark:text-rose-400 hover:text-rose-800 dark:hover:text-rose-300'
                          : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search @id, name, or email"
                className="w-full h-9 pl-9 pr-3 rounded-lg bg-surface border border-hairline-strong text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
              />
            </div>
          </div>

          {issuedReset && (
            <div
              role="status"
              className="mt-4 p-4 rounded-xl bg-brand-tint border border-brand-border flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div className="min-w-0">
                <div className="text-xs font-medium text-brand-deep">
                  One-time password reset code for{' '}
                  <span className="font-mono">@{issuedReset.userId}</span> ({issuedReset.email})
                </div>
                <p className="mt-0.5 text-xs text-brand-deep/80">
                  Share this code privately. Valid for 15 minutes (single use, shown once).
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="px-3 py-1.5 rounded-lg bg-surface border border-brand-border font-mono text-sm font-semibold tracking-wider text-ink select-all tabular-nums">
                  {issuedReset.code}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyIssuedCode()}
                  className="h-9 px-3 rounded-lg bg-brand hover:bg-brand-strong text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  {copiedCode ? (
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
                <button
                  type="button"
                  onClick={() => setIssuedReset(null)}
                  aria-label="Close reset code notice"
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-brand-deep hover:bg-surface/60 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mt-4 px-4 py-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-sm text-rose-700 dark:text-rose-300"
            >
              {error}
            </div>
          )}

          <div className="mt-5 bg-surface border border-hairline rounded-xl overflow-hidden">
            {effectiveFilter === 'reports' ? (
              filteredReports.length === 0 ? (
                <div className="px-6 py-14 text-center">
                  <p className="text-sm font-medium text-ink">
                    {query ? 'No matching reports' : 'No user reports yet'}
                  </p>
                  <p className="mt-1.5 text-sm text-ink-muted max-w-md mx-auto">
                    {query
                      ? 'Try clearing your search query.'
                      : 'When members report an account from a profile card, it appears here for review.'}
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-hairline-subtle">
                  {filteredReports.map((report) => {
                    const isBusy = busyUid === report.id || busyUid === report.reportedUid;
                    const canRevokeReported =
                      report.reportedUid !== currentUid &&
                      userApprovedByUid.get(report.reportedUid) === true;

                    return (
                      <div
                        key={report.id}
                        className="px-5 py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-4 hover:bg-surface-muted/70"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="text-sm text-ink">
                            <span className="font-semibold">{report.reportedDisplayName}</span>{' '}
                            <span className="font-mono text-xs text-ink-muted">
                              @{report.reportedUserId}
                            </span>
                            <span className="mx-1.5 text-ink-muted">·</span>
                            <span
                              className={`text-xs font-medium ${
                                report.status === 'open'
                                  ? 'text-rose-700 dark:text-rose-400'
                                  : report.status === 'reviewed'
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-ink-muted'
                              }`}
                            >
                              {report.status === 'open'
                                ? 'Open'
                                : report.status === 'reviewed'
                                  ? 'Reviewed'
                                  : 'Dismissed'}
                            </span>
                          </div>
                          <div className="text-xs text-ink-secondary">
                            Reason:{' '}
                            <span className="font-medium text-ink">
                              {REPORT_REASON_LABELS[report.reason] ?? report.reason}
                            </span>
                            {' · '}Reported by{' '}
                            <span className="font-mono">@{report.reporterUserId}</span>
                            {' · '}
                            <span className="tabular-nums">
                              {formatConversationTime(report.createdAt)}
                            </span>
                          </div>
                          {report.details && (
                            <p className="text-xs text-ink-secondary leading-relaxed whitespace-pre-wrap pt-1">
                              {report.details}
                            </p>
                          )}
                          {report.reviewedByUserId && report.reviewedAt && (
                            <div className="text-[11px] text-ink-muted">
                              Handled by <span className="font-mono">@{report.reviewedByUserId}</span>{' '}
                              · {formatConversationTime(report.reviewedAt)}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {report.status === 'open' && (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  runAction(report.id, () =>
                                    onUpdateReportStatus(report.id, 'reviewed'),
                                  )
                                }
                                className="px-3 py-1.5 rounded-md bg-brand hover:bg-brand-strong disabled:opacity-50 text-white text-xs font-medium"
                              >
                                Mark reviewed
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  runAction(report.id, () =>
                                    onUpdateReportStatus(report.id, 'dismissed'),
                                  )
                                }
                                className="px-2.5 py-1.5 rounded-md border border-hairline-strong bg-surface hover:bg-canvas text-xs font-medium text-ink-secondary"
                              >
                                Dismiss
                              </button>
                            </>
                          )}
                          {canRevokeReported && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                runAction(report.reportedUid, () => onRevoke(report.reportedUid))
                              }
                              className="px-2.5 py-1.5 rounded-md text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                            >
                              Revoke user
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )
            ) : loading ? (
              <div className="divide-y divide-hairline-subtle">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="px-5 py-4 flex items-center gap-4">
                    <div className="w-9 h-9 rounded-full bg-linen animate-pulse" />
                    <div className="flex-1 space-y-2">
                      <div className="h-3.5 w-36 bg-linen rounded animate-pulse" />
                      <div className="h-3 w-52 bg-canvas rounded animate-pulse" />
                    </div>
                  </div>
                ))}
              </div>
            ) : filtered.length === 0 ? (
              <div className="px-6 py-14 text-center">
                <p className="text-sm font-medium text-ink">
                  {effectiveFilter === 'pending' && !query
                    ? 'No inactive or revoked accounts'
                    : 'No matching accounts'}
                </p>
                <p className="mt-1.5 text-sm text-ink-muted max-w-md mx-auto">
                  {effectiveFilter === 'pending' && !query
                    ? 'New sign-ups receive immediate access automatically. Any revoked or previously pending accounts appear here.'
                    : 'Try switching the status tab or clearing your search query.'}
                </p>
                {effectiveFilter === 'pending' && !query && counts.approved > 0 && (
                  <button
                    type="button"
                    onClick={() => setFilter(counts.resets > 0 ? 'resets' : 'approved')}
                    className="mt-4 px-4 py-2 rounded-lg border border-hairline-strong bg-surface hover:bg-surface-muted text-sm font-medium text-ink transition-colors"
                  >
                    {counts.resets > 0
                      ? `View reset requests (${counts.resets})`
                      : 'View active members'}
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-hairline bg-surface-muted text-xs font-medium text-ink-secondary">
                      <th className="py-3 px-5">Member</th>
                      <th className="py-3 px-4">Email</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Joined</th>
                      <th className="py-3 px-5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline-subtle text-sm">
                    {filtered.map((record) => {
                      const isSelf = record.uid === currentUid;
                      const isBusy = busyUid === record.uid;
                      const isConfirmingDelete = confirmDeleteUid === record.uid;

                      return (
                        <tr key={record.uid} className="hover:bg-surface-muted/80 transition-colors">
                          <td className="py-3.5 px-5">
                            <div className="flex items-center gap-3 min-w-[180px]">
                              <Avatar
                                seed={record.uid}
                                label={record.displayName}
                                size="sm"
                                online={record.approved && record.online}
                              />
                              <div className="min-w-0">
                                <div className="font-medium text-ink truncate">
                                  {record.displayName}
                                  {isSelf ? ' (you)' : ''}
                                </div>
                                <div className="text-xs font-mono text-ink-muted truncate">
                                  @{record.userId}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="py-3.5 px-4 text-ink-secondary whitespace-nowrap">
                            {record.email}
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <div>
                              {!record.approved ? (
                                <span className="text-xs font-medium text-amber-700 dark:text-amber-400">
                                  Access paused
                                </span>
                              ) : (
                                <span className="text-xs text-ink-secondary">
                                  <span className="font-medium text-emerald-700 dark:text-emerald-400">
                                    {record.isAdmin ? 'Admin' : 'Active'}
                                  </span>
                                  {' · '}
                                  {record.online
                                    ? 'Online'
                                    : formatRelativeLastSeen(record.lastSeenAt)}
                                </span>
                              )}
                              {record.pendingResetRequestedAt && (
                                <div className="mt-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-400">
                                  Reset requested ·{' '}
                                  {formatRelativeLastSeen(record.pendingResetRequestedAt)}
                                </div>
                              )}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 text-xs text-ink-muted tabular-nums whitespace-nowrap">
                            {formatConversationTime(record.createdAt)}
                          </td>
                          <td className="py-3.5 px-5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-2">
                              {!record.approved ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => runAction(record.uid, () => onApprove(record.uid))}
                                    className="px-3 py-1.5 rounded-md bg-brand hover:bg-brand-strong disabled:opacity-50 text-white text-xs font-medium transition-colors"
                                  >
                                    Approve
                                  </button>
                                  {record.pendingResetRequestedAt && (
                                    <>
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() =>
                                          runAction(record.uid, async () => {
                                            const issued = await onIssueResetCode(record.uid);
                                            setIssuedReset(issued);
                                            setCopiedCode(false);
                                          })
                                        }
                                        className="px-2.5 py-1.5 rounded-md border border-hairline-strong bg-surface hover:bg-surface-muted text-xs font-medium text-amber-700 dark:text-amber-400 transition-colors"
                                      >
                                        Reset code
                                      </button>
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() =>
                                          runAction(record.uid, () =>
                                            onDismissResetRequest(record.uid),
                                          )
                                        }
                                        className="px-2 py-1.5 rounded-md text-xs text-ink-muted hover:text-ink hover:bg-canvas transition-colors"
                                      >
                                        Dismiss
                                      </button>
                                    </>
                                  )}
                                  {isConfirmingDelete ? (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() =>
                                        runAction(record.uid, () => onDelete(record.uid))
                                      }
                                      className="px-3 py-1.5 rounded-md bg-[#b91c1c] hover:bg-[#991b1b] text-white text-xs font-medium transition-colors"
                                    >
                                      Confirm decline
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => setConfirmDeleteUid(record.uid)}
                                      className="px-3 py-1.5 rounded-md border border-hairline-strong bg-surface hover:bg-rose-50 dark:hover:bg-rose-950/40 hover:text-rose-700 dark:hover:text-rose-300 hover:border-rose-300 dark:hover:border-rose-900 text-xs font-medium text-ink-secondary transition-colors"
                                    >
                                      Decline
                                    </button>
                                  )}
                                </>
                              ) : isSelf ? (
                                <>
                                  {record.pendingResetRequestedAt && (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() =>
                                        runAction(record.uid, () =>
                                          onDismissResetRequest(record.uid),
                                        )
                                      }
                                      className="px-2 py-1.5 rounded-md text-xs text-ink-muted hover:text-ink hover:bg-canvas transition-colors"
                                    >
                                      Dismiss reset
                                    </button>
                                  )}
                                  <span className="text-xs text-ink-muted">Current session</span>
                                </>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => onStartDm(record.userId)}
                                    className="px-2.5 py-1.5 rounded-md text-xs font-medium text-brand-deep hover:bg-brand-tint transition-colors"
                                  >
                                    Message
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() =>
                                      runAction(record.uid, async () => {
                                        const issued = await onIssueResetCode(record.uid);
                                        setIssuedReset(issued);
                                        setCopiedCode(false);
                                      })
                                    }
                                    className={`px-2.5 py-1.5 rounded-md border text-xs font-medium transition-colors ${
                                      record.pendingResetRequestedAt
                                        ? 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/60'
                                        : 'border-hairline-strong bg-surface hover:bg-surface-muted text-ink-secondary hover:text-ink'
                                    }`}
                                  >
                                    Reset code
                                  </button>
                                  {record.pendingResetRequestedAt && (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() =>
                                        runAction(record.uid, () =>
                                          onDismissResetRequest(record.uid),
                                        )
                                      }
                                      className="px-2 py-1.5 rounded-md text-xs text-ink-muted hover:text-ink hover:bg-canvas transition-colors"
                                    >
                                      Dismiss
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() =>
                                      runAction(record.uid, () =>
                                        onToggleRole(record.uid, !record.isAdmin),
                                      )
                                    }
                                    className="px-2.5 py-1.5 rounded-md border border-hairline-strong bg-surface hover:bg-surface-muted text-xs font-medium text-ink transition-colors"
                                  >
                                    {record.isAdmin ? 'Remove admin' : 'Make admin'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() =>
                                      runAction(record.uid, () => onRevoke(record.uid))
                                    }
                                    className="px-2.5 py-1.5 rounded-md text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                                  >
                                    Revoke
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
