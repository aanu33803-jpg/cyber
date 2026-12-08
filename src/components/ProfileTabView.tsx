import {
  ArrowLeft,
  Ban,
  Bell,
  Camera,
  Check,
  ChevronRight,
  Clock,
  Eye,
  Film,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Mail,
  MessageSquare,
  Moon,
  Palette,
  Plus,
  ShieldCheck,
  Sun,
  Terminal,
  Trash2,
  Users,
  Volume2,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { api } from '../lib/api';
import { formatConversationTime } from '../lib/format';
import { playNotificationTone } from '../lib/sound';
import {
  DEFAULT_USER_PREFERENCES,
  type BlockedUserRecord,
  type ChatFontSize,
  type PrivacyVisibility,
  type StatusGroup,
  type UserPreferences,
  type UserSelf,
} from '../types';
import { Avatar } from './Avatar';
import { WallpaperBackdrop, WallpaperPicker } from './WallpaperBackdrop';

type SettingsSection =
  | 'root'
  | 'edit'
  | 'account'
  | 'privacy'
  | 'chats'
  | 'appearance'
  | 'notifications';

interface ProfileTabViewProps {
  token: string;
  user: UserSelf;
  wsConnected: boolean;
  theme: 'light' | 'dark' | 'neon';
  myStatusGroup: StatusGroup | null;
  hasGroups: boolean;
  adminAlertCount: number;
  onSetTheme: (next: 'light' | 'dark' | 'neon') => void;
  onOpenAutoReply: () => void;
  onOpenSecurity: () => void;
  onOpenAdmin: () => void;
  onLogout: () => Promise<void>;
  onUpdateProfile: (payload: {
    displayName?: string;
    bio?: string;
    wallpaper?: string;
  }) => Promise<void>;
  onUploadProfileWallpaper: (file: File) => Promise<void>;
  onUploadProfileAvatar: (file: File) => Promise<void>;
  onDeleteProfileAvatar: () => Promise<void>;
  onUpdatePreferences: (partial: Partial<UserPreferences>) => Promise<void>;
  onUnblockUser: (uid: string) => Promise<void>;
  onOpenStatusComposer: (conversationId: string | null) => void;
  onOpenMyStatus: (itemId?: string) => void;
  onDeleteStatus: (statusId: string) => Promise<void>;
}

const VISIBILITY_OPTIONS: ReadonlyArray<{ value: PrivacyVisibility; label: string }> = [
  { value: 'everyone', label: 'Everyone' },
  { value: 'contacts', label: 'My contacts' },
  { value: 'nobody', label: 'Nobody' },
];

const FONT_SIZE_OPTIONS: ReadonlyArray<{
  value: ChatFontSize;
  label: string;
  sampleClass: string;
}> = [
  { value: 'small', label: 'Small', sampleClass: 'text-[13px]' },
  { value: 'medium', label: 'Medium', sampleClass: 'text-sm' },
  { value: 'large', label: 'Large', sampleClass: 'text-[15.5px]' },
];

function formatVisibility(v: PrivacyVisibility): string {
  if (v === 'contacts') return 'My contacts';
  if (v === 'nobody') return 'Nobody';
  return 'Everyone';
}

interface SwitchRowProps {
  id: string;
  label: string;
  description?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}

function SwitchRow({ id, label, description, checked, disabled, onChange }: SwitchRowProps) {
  return (
    <div className="px-4 py-3.5 min-h-[52px] flex items-center justify-between gap-3 border-b border-hairline-subtle last:border-b-0">
      <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer select-none">
        <div className="text-sm font-medium text-ink">{label}</div>
        {description && <div className="text-xs text-ink-muted mt-0.5">{description}</div>}
      </label>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative w-11 h-6 rounded-full transition-colors shrink-0 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
          checked ? 'bg-brand' : 'bg-hairline-strong'
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
            checked ? 'translate-x-5' : 'translate-x-0'
          }`}
        />
      </button>
    </div>
  );
}

interface SubHeaderProps {
  title: string;
  savedNotice?: boolean;
  onBack: () => void;
}

function SubHeader({ title, savedNotice, onBack }: SubHeaderProps) {
  return (
    <div className="sticky top-0 z-20 bg-surface border-b border-hairline px-2 py-2 flex items-center justify-between gap-2">
      <div className="flex items-center gap-1 min-w-0">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to settings"
          className="w-10 h-10 rounded-lg flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-surface-muted transition-colors shrink-0"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h2 className="font-display text-base font-bold text-ink truncate">{title}</h2>
      </div>
      {savedNotice && (
        <span className="pr-2 inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 shrink-0">
          <Check className="w-3.5 h-3.5" />
          Saved
        </span>
      )}
    </div>
  );
}

export function ProfileTabView({
  token,
  user,
  wsConnected,
  theme,
  myStatusGroup,
  hasGroups,
  adminAlertCount,
  onSetTheme,
  onOpenAutoReply,
  onOpenSecurity,
  onOpenAdmin,
  onLogout,
  onUpdateProfile,
  onUploadProfileWallpaper,
  onUploadProfileAvatar,
  onDeleteProfileAvatar,
  onUpdatePreferences,
  onUnblockUser,
  onOpenStatusComposer,
  onOpenMyStatus,
  onDeleteStatus,
}: ProfileTabViewProps) {
  const [section, setSection] = useState<SettingsSection>('root');
  const [displayName, setDisplayName] = useState(user.displayName);
  const [bio, setBio] = useState(user.bio);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [uploadingWp, setUploadingWp] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const wallpaperInputRef = useRef<HTMLInputElement | null>(null);
  const [deletingStatusId, setDeletingStatusId] = useState<string | null>(null);
  const [savingPrefKey, setSavingPrefKey] = useState<string | null>(null);

  const [blockedUsers, setBlockedUsers] = useState<BlockedUserRecord[]>([]);
  const [loadingBlocked, setLoadingBlocked] = useState(false);
  const [unblockingUid, setUnblockingUid] = useState<string | null>(null);

  const prefs: UserPreferences = user.preferences ?? DEFAULT_USER_PREFERENCES;

  useEffect(() => {
    setDisplayName(user.displayName);
    setBio(user.bio);
  }, [user.displayName, user.bio]);

  const flashSaved = useCallback(() => {
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 1800);
  }, []);

  const refreshBlocked = useCallback(async () => {
    setLoadingBlocked(true);
    try {
      const { blocked } = await api.listBlockedUsers(token);
      setBlockedUsers(blocked);
    } catch {
      // ignore transient error
    } finally {
      setLoadingBlocked(false);
    }
  }, [token]);

  useEffect(() => {
    if (section === 'privacy') {
      void refreshBlocked();
    }
  }, [section, refreshBlocked]);

  async function patchPref(key: keyof UserPreferences, partial: Partial<UserPreferences>) {
    setSavingPrefKey(key);
    setError(null);
    try {
      await onUpdatePreferences(partial);
      flashSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save setting.');
    } finally {
      setSavingPrefKey(null);
    }
  }

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    const cleanName = displayName.trim();
    if (!cleanName || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onUpdateProfile({ displayName: cleanName, bio: bio.trim() });
      flashSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save profile.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSelectWallpaper(presetId: string) {
    setError(null);
    try {
      await onUpdateProfile({ wallpaper: presetId });
      flashSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update wallpaper.');
    }
  }

  async function handleUploadWallpaper(file: File) {
    setUploadingWp(true);
    setError(null);
    try {
      await onUploadProfileWallpaper(file);
      flashSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to upload wallpaper.');
    } finally {
      setUploadingWp(false);
    }
  }

  function isSupportedGalleryImage(file: File): boolean {
    const baseMime = (file.type || '').split(';')[0].trim().toLowerCase();
    if (
      baseMime === 'image/jpeg' ||
      baseMime === 'image/jpg' ||
      baseMime === 'image/png' ||
      baseMime === 'image/webp'
    ) {
      return true;
    }
    const lowerName = (file.name || '').toLowerCase();
    return (
      lowerName.endsWith('.jpg') ||
      lowerName.endsWith('.jpeg') ||
      lowerName.endsWith('.png') ||
      lowerName.endsWith('.webp')
    );
  }

  async function handlePickProfileAvatar(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!isSupportedGalleryImage(file)) {
      setError('Profile picture must be JPEG, PNG, or WebP.');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setError('Profile picture must be 4 MB or smaller.');
      return;
    }
    setUploadingAvatar(true);
    setError(null);
    try {
      await onUploadProfileAvatar(file);
      flashSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to upload profile picture.');
    } finally {
      setUploadingAvatar(false);
    }
  }

  async function handleRemoveProfileAvatar() {
    setUploadingAvatar(true);
    setError(null);
    try {
      await onDeleteProfileAvatar();
      flashSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove profile picture.');
    } finally {
      setUploadingAvatar(false);
    }
  }

  async function handlePickDirectWallpaper(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!isSupportedGalleryImage(file)) {
      setError('Wallpaper must be JPEG, PNG, or WebP.');
      return;
    }
    if (file.size > 6 * 1024 * 1024) {
      setError('Wallpaper must be 6 MB or smaller.');
      return;
    }
    await handleUploadWallpaper(file);
  }

  async function handleDeleteOwnStatus(statusId: string) {
    setDeletingStatusId(statusId);
    setError(null);
    try {
      await onDeleteStatus(statusId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete status.');
    } finally {
      setDeletingStatusId(null);
    }
  }

  async function handleUnblock(uid: string) {
    setUnblockingUid(uid);
    setError(null);
    try {
      await onUnblockUser(uid);
      setBlockedUsers((prev) => prev.filter((b) => b.uid !== uid));
      flashSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to unblock user.');
    } finally {
      setUnblockingUid(null);
    }
  }

  const totalViews =
    myStatusGroup?.items.reduce((sum, item) => sum + item.viewCount, 0) ?? 0;
  const activeCount = myStatusGroup?.items.length ?? 0;
  const isProfileDirty =
    displayName.trim() !== user.displayName || bio.trim() !== user.bio;

  // ---------- Sub-screen: Edit Profile ----------
  if (section === 'edit') {
    return (
      <div className="pb-6">
        <SubHeader title="Profile" savedNotice={savedNotice} onBack={() => setSection('root')} />

        <input
          ref={avatarInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
          onChange={(e) => void handlePickProfileAvatar(e)}
          className="hidden"
        />
        <input
          ref={wallpaperInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
          onChange={(e) => void handlePickDirectWallpaper(e)}
          className="hidden"
        />

        <div className="relative h-24 overflow-hidden border-b border-hairline">
          <WallpaperBackdrop wallpaper={user.wallpaper} token={token} variant="banner" />
          <button
            type="button"
            disabled={uploadingWp}
            onClick={() => wallpaperInputRef.current?.click()}
            aria-label="Upload custom wallpaper from gallery"
            title="Upload wallpaper from gallery"
            className="absolute bottom-2 right-2.5 h-7 px-2.5 rounded-md bg-black/55 hover:bg-black/70 text-white text-[11px] font-medium inline-flex items-center gap-1.5 backdrop-blur-xs transition-colors disabled:opacity-60"
          >
            {uploadingWp ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <ImageIcon className="w-3 h-3" />
            )}
            <span>{uploadingWp ? 'Uploading...' : 'Wallpaper'}</span>
          </button>
        </div>

        <div className="px-4 -mt-9 relative z-10 flex items-end justify-between gap-3">
          <div className="relative">
            <Avatar
              seed={user.uid}
              label={user.displayName}
              size="xl"
              avatarFile={user.avatarFile}
              token={token}
              online={wsConnected}
              storyRing={activeCount > 0 ? 'unseen' : 'none'}
            />
            <button
              type="button"
              disabled={uploadingAvatar}
              onClick={() => avatarInputRef.current?.click()}
              aria-label="Change profile picture from gallery"
              title="Change profile picture"
              className="absolute -bottom-0.5 -right-0.5 w-7 h-7 rounded-full bg-brand hover:bg-brand-strong text-white ring-2 ring-surface flex items-center justify-center transition-colors disabled:opacity-60"
            >
              {uploadingAvatar ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Camera className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap justify-end">
            <button
              type="button"
              disabled={uploadingAvatar}
              onClick={() => avatarInputRef.current?.click()}
              className="h-8 px-2.5 rounded-lg border border-hairline-strong bg-surface hover:bg-surface-muted text-xs font-medium text-ink transition-colors disabled:opacity-60"
            >
              {user.avatarFile ? 'Change photo' : 'Upload photo'}
            </button>
            {user.avatarFile && (
              <button
                type="button"
                disabled={uploadingAvatar}
                onClick={() => void handleRemoveProfileAvatar()}
                aria-label="Remove profile picture"
                title="Remove profile picture"
                className="h-8 w-8 rounded-lg border border-hairline-strong bg-surface hover:bg-rose-50 dark:hover:bg-rose-950/40 text-ink-secondary hover:text-rose-700 dark:hover:text-rose-300 inline-flex items-center justify-center transition-colors disabled:opacity-60"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setSection('chats')}
              className="h-8 px-2.5 rounded-lg border border-hairline-strong bg-surface hover:bg-surface-muted text-xs font-medium text-ink-secondary hover:text-ink transition-colors"
            >
              Wallpapers
            </button>
          </div>
        </div>

        <form onSubmit={handleSaveProfile} className="px-4 pt-5 space-y-4">
          <div>
            <label
              htmlFor="profile-edit-name"
              className="block text-xs font-medium text-ink-secondary mb-1.5"
            >
              Name
            </label>
            <input
              id="profile-edit-name"
              type="text"
              maxLength={48}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full h-11 px-3 rounded-lg bg-canvas border border-hairline-strong text-sm text-ink focus:outline-none focus:bg-surface focus:border-brand transition-colors"
            />
            <p className="mt-1 text-[11px] text-ink-muted">
              This name is visible to others in your chats.
            </p>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label htmlFor="profile-edit-bio" className="text-xs font-medium text-ink-secondary">
                About
              </label>
              <span className="text-[11px] font-mono tabular-nums text-ink-muted">
                {bio.length}/240
              </span>
            </div>
            <textarea
              id="profile-edit-bio"
              rows={3}
              maxLength={240}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Hey there! I am using CyberKing."
              className="w-full px-3 py-2.5 rounded-lg bg-canvas border border-hairline-strong text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:bg-surface focus:border-brand transition-colors resize-none"
            />
          </div>

          <div className="pt-1 flex items-center justify-between gap-2 border-t border-hairline-subtle">
            <div className="text-xs text-ink-muted">
              Handle: <span className="font-mono text-ink-secondary">@{user.userId}</span>
            </div>
            <button
              type="submit"
              disabled={!isProfileDirty || saving || !displayName.trim()}
              className="h-10 px-4 rounded-lg bg-brand hover:bg-brand-strong text-white text-sm font-medium inline-flex items-center gap-1.5 transition-colors disabled:opacity-40"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              Save changes
            </button>
          </div>

          {error && (
            <p role="alert" className="text-xs text-rose-700 dark:text-rose-400">
              {error}
            </p>
          )}
        </form>

        {/* Active profile status list */}
        <section className="mt-6 px-4 pt-4 border-t border-hairline-subtle space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-ink-secondary uppercase tracking-wider">
              Active status ({activeCount})
            </h3>
            <button
              type="button"
              onClick={() => onOpenStatusComposer(null)}
              className="text-xs font-medium text-brand-deep hover:underline inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              Add status
            </button>
          </div>
          {activeCount > 0 && myStatusGroup ? (
            <ul className="divide-y divide-hairline-subtle border border-hairline-subtle rounded-lg overflow-hidden bg-canvas">
              {myStatusGroup.items.map((item) => (
                <li key={item.id} className="flex items-center justify-between gap-2 px-3 py-2.5">
                  <button
                    type="button"
                    onClick={() => onOpenMyStatus(item.id)}
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                  >
                    <div className="w-8 h-8 rounded-md bg-brand-tint text-brand-deep flex items-center justify-center shrink-0">
                      {item.mediaType === 'video' ? (
                        <Film className="w-4 h-4" />
                      ) : (
                        <ImageIcon className="w-4 h-4" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium text-ink truncate">
                        {item.caption || (item.mediaType === 'video' ? 'Video status' : 'Photo status')}
                      </div>
                      <div className="text-[11px] text-ink-muted flex items-center gap-1.5 tabular-nums">
                        <span>{formatConversationTime(item.createdAt)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-0.5">
                          <Eye className="w-3 h-3" />
                          {item.viewCount}
                        </span>
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    disabled={deletingStatusId === item.id}
                    onClick={() => void handleDeleteOwnStatus(item.id)}
                    aria-label="Delete status update"
                    className="w-9 h-9 rounded-md flex items-center justify-center text-ink-muted hover:text-rose-600 dark:hover:text-rose-400 hover:bg-surface transition-colors shrink-0 disabled:opacity-40"
                  >
                    {deletingStatusId === item.id ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Trash2 className="w-4 h-4" />
                    )}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-ink-muted">
              No active profile status updates. Photos and videos expire after 24 hours.
            </p>
          )}
        </section>
      </div>
    );
  }

  // ---------- Sub-screen: Account ----------
  if (section === 'account') {
    return (
      <div className="pb-6">
        <SubHeader title="Account" onBack={() => setSection('root')} />
        <div className="divide-y divide-hairline-subtle">
          <div className="px-4 py-3.5 min-h-[56px] flex items-center gap-3">
            <span className="text-xs font-mono text-ink-muted w-5 text-center shrink-0">@</span>
            <div className="min-w-0 flex-1">
              <div className="text-xs text-ink-muted">Username</div>
              <div className="text-sm font-mono font-medium text-ink truncate">@{user.userId}</div>
            </div>
          </div>

          <div className="px-4 py-3.5 min-h-[56px] flex items-center gap-3">
            <Mail className="w-4 h-4 text-ink-secondary shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="text-xs text-ink-muted">Email address</div>
              <div className="text-sm font-medium text-ink truncate">{user.email}</div>
            </div>
          </div>

          <div className="px-4 py-3.5 min-h-[56px] flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <ShieldCheck className="w-4 h-4 text-ink-secondary shrink-0" />
              <div className="min-w-0">
                <div className="text-sm font-medium text-ink">Google Sign-In</div>
                <div className="text-xs text-ink-muted">
                  {user.googleLinked ? 'Linked to your Google account' : 'Not linked'}
                </div>
              </div>
            </div>
            <span
              className={`text-xs font-medium shrink-0 ${
                user.googleLinked ? 'text-brand-deep' : 'text-ink-muted'
              }`}
            >
              {user.googleLinked ? 'Linked' : 'Off'}
            </span>
          </div>

          <button
            type="button"
            onClick={onOpenSecurity}
            className="w-full px-4 py-3.5 min-h-[56px] flex items-center justify-between gap-3 hover:bg-surface-muted transition-colors text-left"
          >
            <div className="flex items-center gap-3 min-w-0">
              <KeyRound className="w-4 h-4 text-ink-secondary shrink-0" />
              <div className="min-w-0">
                <div className="text-sm font-medium text-ink">Password &amp; recovery key</div>
                <div className="text-xs text-ink-muted">
                  {user.hasRecoveryKey
                    ? 'Recovery key saved'
                    : 'Change password or generate a backup key'}
                </div>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-ink-muted shrink-0" />
          </button>

          {user.isAdmin && (
            <button
              type="button"
              onClick={onOpenAdmin}
              className="w-full px-4 py-3.5 min-h-[56px] flex items-center justify-between gap-3 hover:bg-surface-muted transition-colors text-left"
            >
              <div className="flex items-center gap-3 min-w-0">
                <ShieldCheck className="w-4 h-4 text-brand shrink-0" />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-ink">Admin console</div>
                  <div className="text-xs text-ink-muted">Manage users, reports, and resets</div>
                </div>
              </div>
              <span className="text-xs font-medium text-brand-deep tabular-nums shrink-0">
                {adminAlertCount > 0 ? `${adminAlertCount} open` : 'Open'}
              </span>
            </button>
          )}
        </div>
      </div>
    );
  }

  // ---------- Sub-screen: Privacy ----------
  if (section === 'privacy') {
    return (
      <div className="pb-6">
        <SubHeader title="Privacy" savedNotice={savedNotice} onBack={() => setSection('root')} />

        {error && (
          <p role="alert" className="px-4 py-2 text-xs text-rose-700 dark:text-rose-400">
            {error}
          </p>
        )}

        <div className="px-4 pt-4 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
          Who can see my personal info
        </div>
        <div className="divide-y divide-hairline-subtle border-y border-hairline-subtle">
          <div className="px-4 py-3.5 min-h-[56px] flex items-center justify-between gap-3">
            <label htmlFor="pref-last-seen" className="min-w-0 flex-1">
              <div className="text-sm font-medium text-ink">Last seen &amp; online</div>
              <div className="text-xs text-ink-muted">
                {formatVisibility(prefs.lastSeenVisibility)}
              </div>
            </label>
            <select
              id="pref-last-seen"
              value={prefs.lastSeenVisibility}
              disabled={savingPrefKey === 'lastSeenVisibility'}
              onChange={(e) =>
                void patchPref('lastSeenVisibility', {
                  lastSeenVisibility: e.target.value as PrivacyVisibility,
                })
              }
              className="h-9 px-2.5 rounded-lg bg-canvas border border-hairline-strong text-xs font-medium text-ink focus:outline-none focus:border-brand"
            >
              {VISIBILITY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="px-4 py-3.5 min-h-[56px] flex items-center justify-between gap-3">
            <label htmlFor="pref-about" className="min-w-0 flex-1">
              <div className="text-sm font-medium text-ink">About</div>
              <div className="text-xs text-ink-muted">
                {formatVisibility(prefs.aboutVisibility)}
              </div>
            </label>
            <select
              id="pref-about"
              value={prefs.aboutVisibility}
              disabled={savingPrefKey === 'aboutVisibility'}
              onChange={(e) =>
                void patchPref('aboutVisibility', {
                  aboutVisibility: e.target.value as PrivacyVisibility,
                })
              }
              className="h-9 px-2.5 rounded-lg bg-canvas border border-hairline-strong text-xs font-medium text-ink focus:outline-none focus:border-brand"
            >
              {VISIBILITY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="px-4 py-3.5 min-h-[56px] flex items-center justify-between gap-3">
            <label htmlFor="pref-status" className="min-w-0 flex-1">
              <div className="text-sm font-medium text-ink">Status</div>
              <div className="text-xs text-ink-muted">
                {formatVisibility(prefs.statusVisibility)}
              </div>
            </label>
            <select
              id="pref-status"
              value={prefs.statusVisibility}
              disabled={savingPrefKey === 'statusVisibility'}
              onChange={(e) =>
                void patchPref('statusVisibility', {
                  statusVisibility: e.target.value as PrivacyVisibility,
                })
              }
              className="h-9 px-2.5 rounded-lg bg-canvas border border-hairline-strong text-xs font-medium text-ink focus:outline-none focus:border-brand"
            >
              {VISIBILITY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <SwitchRow
            id="pref-read-receipts"
            label="Read receipts"
            description="When off, others won't see when you read messages."
            checked={prefs.readReceipts}
            disabled={savingPrefKey === 'readReceipts'}
            onChange={(next) => void patchPref('readReceipts', { readReceipts: next })}
          />
        </div>

        <div className="px-4 pt-5 pb-1.5 flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            Blocked contacts ({blockedUsers.length})
          </span>
        </div>
        <div className="border-y border-hairline-subtle">
          {loadingBlocked ? (
            <div className="px-4 py-5 flex items-center gap-2 text-xs text-ink-muted">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Loading blocked contacts...
            </div>
          ) : blockedUsers.length === 0 ? (
            <div className="px-4 py-5 flex items-center gap-2.5 text-xs text-ink-muted">
              <Ban className="w-4 h-4 shrink-0" />
              No blocked contacts.
            </div>
          ) : (
            <ul className="divide-y divide-hairline-subtle">
              {blockedUsers.map((b) => (
                <li
                  key={b.uid}
                  className="px-4 py-3 min-h-[54px] flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Avatar seed={b.uid} label={b.displayName} size="sm" />
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-ink truncate">{b.displayName}</div>
                      <div className="text-xs font-mono text-ink-muted truncate">@{b.userId}</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={unblockingUid === b.uid}
                    onClick={() => void handleUnblock(b.uid)}
                    className="h-9 px-3 rounded-lg border border-hairline-strong bg-surface hover:bg-surface-muted text-xs font-medium text-ink shrink-0 disabled:opacity-40"
                  >
                    {unblockingUid === b.uid ? 'Unblocking...' : 'Unblock'}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    );
  }

  // ---------- Sub-screen: Chats ----------
  if (section === 'chats') {
    return (
      <div className="pb-6">
        <SubHeader title="Chats" savedNotice={savedNotice} onBack={() => setSection('root')} />

        {error && (
          <p role="alert" className="px-4 py-2 text-xs text-rose-700 dark:text-rose-400">
            {error}
          </p>
        )}

        <div className="px-4 pt-4 pb-3 border-b border-hairline-subtle space-y-2.5">
          <div>
            <h3 className="text-sm font-medium text-ink">Default wallpaper</h3>
            <p className="text-xs text-ink-muted mt-0.5">
              Used for your profile banner and chats without a custom wallpaper.
            </p>
          </div>
          <WallpaperPicker
            value={user.wallpaper}
            token={token}
            compact
            uploading={uploadingWp}
            onSelect={(id) => void handleSelectWallpaper(id)}
            onUploadFile={(f) => void handleUploadWallpaper(f)}
          />
        </div>

        <div className="px-4 py-3.5 border-b border-hairline-subtle space-y-2.5">
          <div>
            <div className="text-sm font-medium text-ink">Font size</div>
            <div className="text-xs text-ink-muted">Adjust message text size inside chat threads.</div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {FONT_SIZE_OPTIONS.map((opt) => {
              const active = prefs.fontSize === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  disabled={savingPrefKey === 'fontSize'}
                  onClick={() => void patchPref('fontSize', { fontSize: opt.value })}
                  className={`h-11 rounded-lg border text-center transition-colors ${
                    active
                      ? 'border-brand bg-brand-tint text-brand-deep font-semibold'
                      : 'border-hairline-strong bg-canvas text-ink hover:bg-surface-muted'
                  }`}
                >
                  <span className={opt.sampleClass}>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="border-b border-hairline-subtle">
          <SwitchRow
            id="pref-enter-send"
            label="Enter is send"
            description="Press Enter to send messages, or Shift+Enter for a new line."
            checked={prefs.enterToSend}
            disabled={savingPrefKey === 'enterToSend'}
            onChange={(next) => void patchPref('enterToSend', { enterToSend: next })}
          />
          <SwitchRow
            id="pref-auto-download"
            label="Auto-download media"
            description="Automatically load inline photos inside conversations."
            checked={prefs.autoDownloadMedia}
            disabled={savingPrefKey === 'autoDownloadMedia'}
            onChange={(next) => void patchPref('autoDownloadMedia', { autoDownloadMedia: next })}
          />
        </div>

        <button
          type="button"
          onClick={onOpenAutoReply}
          className="w-full px-4 py-3.5 min-h-[56px] flex items-center justify-between gap-3 border-b border-hairline-subtle hover:bg-surface-muted transition-colors text-left"
        >
          <div className="flex items-center gap-3 min-w-0">
            <Clock className="w-4 h-4 text-ink-secondary shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-medium text-ink">Offline auto-reply</div>
              <div className="text-xs text-ink-muted truncate">
                {user.autoReplyEnabled ? user.autoReplyMessage || 'Active when offline' : 'Off'}
              </div>
            </div>
          </div>
          <span
            className={`text-xs font-medium shrink-0 ${
              user.autoReplyEnabled ? 'text-brand-deep' : 'text-ink-muted'
            }`}
          >
            {user.autoReplyEnabled ? 'On' : 'Off'}
          </span>
        </button>
      </div>
    );
  }

  // ---------- Sub-screen: Appearance ----------
  if (section === 'appearance') {
    return (
      <div className="pb-6">
        <SubHeader title="Appearance" onBack={() => setSection('root')} />
        <div className="p-4 space-y-4">
          <div>
            <h3 className="text-sm font-medium text-ink">Theme</h3>
            <p className="text-xs text-ink-muted mt-0.5">
              Choose how CyberKing looks on this device.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-3">
            <button
              type="button"
              onClick={() => onSetTheme('neon')}
              className={`rounded-xl border p-3 text-left transition-colors ${
                theme === 'neon'
                  ? 'border-[#00ffcc] ring-1 ring-[#00ffcc] bg-[#071f1b]'
                  : 'border-hairline-strong bg-surface hover:bg-surface-muted'
              }`}
            >
              <div className="relative h-20 rounded-lg bg-[#05080a] border border-[#00ffcc]/40 p-2.5 flex flex-col justify-between overflow-hidden">
                <img
                  src="/assets/aistudio/IMG_0418_f02db0f6.jpeg"
                  alt=""
                  aria-hidden="true"
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 w-full h-full object-cover object-center opacity-45"
                />
                <div
                  aria-hidden="true"
                  className="relative z-10 font-mono text-[8px] tracking-widest text-[#00ffcc]/65 truncate"
                >
                  01A9 10F4 00FF C109 0101 8E0A 1100
                </div>
                <div className="relative z-10 flex items-center justify-between gap-2">
                  <div className="w-2/5 h-2.5 rounded bg-[#121212] border border-[#00ffcc]/30" />
                  <div className="w-2/5 h-2.5 rounded bg-[#07241f] border border-[#00ffcc]/55" />
                </div>
                <div className="relative z-10 h-5 rounded-full bg-[#121212] border border-[#00ffcc] shadow-[0_0_10px_rgba(0,255,204,0.55)] flex items-center justify-center font-mono text-[9px] text-[#00ffcc]">
                  Neon Chat Bar
                </div>
              </div>
              <div className="mt-2.5 flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-sm font-medium text-ink">
                  <Terminal className="w-4 h-4 text-[#00ffcc]" />
                  Neon Matrix
                </span>
                {theme === 'neon' && <Check className="w-4 h-4 text-[#00ffcc]" />}
              </div>
              <p className="mt-0.5 text-xs text-ink-muted">
                Dark hacking backdrop, falling Matrix code rain, and glowing neon chat bar.
              </p>
            </button>

            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => onSetTheme('dark')}
                className={`rounded-xl border p-3 text-left transition-colors ${
                  theme === 'dark'
                    ? 'border-brand ring-1 ring-brand bg-brand-tint/40'
                    : 'border-hairline-strong bg-surface hover:bg-surface-muted'
                }`}
              >
                <div className="h-16 rounded-lg bg-[#0b141a] border border-[#223139] p-2 flex flex-col justify-between">
                  <div className="w-3/5 h-3 rounded bg-[#202c33]" />
                  <div className="w-2/3 h-3 rounded bg-[#005c4b] self-end" />
                </div>
                <div className="mt-2.5 flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-sm font-medium text-ink">
                    <Moon className="w-4 h-4" />
                    Dark
                  </span>
                  {theme === 'dark' && <Check className="w-4 h-4 text-brand-deep" />}
                </div>
              </button>

              <button
                type="button"
                onClick={() => onSetTheme('light')}
                className={`rounded-xl border p-3 text-left transition-colors ${
                  theme === 'light'
                    ? 'border-brand ring-1 ring-brand bg-brand-tint/40'
                    : 'border-hairline-strong bg-surface hover:bg-surface-muted'
                }`}
              >
                <div className="h-16 rounded-lg bg-[#efeae2] border border-[#dad5cc] p-2 flex flex-col justify-between">
                  <div className="w-3/5 h-3 rounded bg-white shadow-xs" />
                  <div className="w-2/3 h-3 rounded bg-[#d9fdd3] self-end shadow-xs" />
                </div>
                <div className="mt-2.5 flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-sm font-medium text-ink">
                    <Sun className="w-4 h-4" />
                    Light
                  </span>
                  {theme === 'light' && <Check className="w-4 h-4 text-brand-deep" />}
                </div>
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ---------- Sub-screen: Notifications ----------
  if (section === 'notifications') {
    return (
      <div className="pb-6">
        <SubHeader
          title="Notifications"
          savedNotice={savedNotice}
          onBack={() => setSection('root')}
        />

        {error && (
          <p role="alert" className="px-4 py-2 text-xs text-rose-700 dark:text-rose-400">
            {error}
          </p>
        )}

        <div className="border-b border-hairline-subtle">
          <SwitchRow
            id="pref-notify-messages"
            label="Message alerts"
            description="Notify on new direct messages."
            checked={prefs.notifyMessages}
            disabled={savingPrefKey === 'notifyMessages'}
            onChange={(next) => void patchPref('notifyMessages', { notifyMessages: next })}
          />
          <SwitchRow
            id="pref-notify-groups"
            label="Group alerts"
            description="Notify on new messages in your groups."
            checked={prefs.notifyGroups}
            disabled={savingPrefKey === 'notifyGroups'}
            onChange={(next) => void patchPref('notifyGroups', { notifyGroups: next })}
          />
          <SwitchRow
            id="pref-notify-calls"
            label="Call alerts"
            description="Play a ringtone for incoming voice and video calls."
            checked={prefs.notifyCalls}
            disabled={savingPrefKey === 'notifyCalls'}
            onChange={(next) => void patchPref('notifyCalls', { notifyCalls: next })}
          />
          <SwitchRow
            id="pref-notify-sound"
            label="Conversation tones"
            description="Play a subtle chime for incoming events."
            checked={prefs.notifySound}
            disabled={savingPrefKey === 'notifySound'}
            onChange={(next) => void patchPref('notifySound', { notifySound: next })}
          />
          <SwitchRow
            id="pref-notify-previews"
            label="Message previews"
            description="Show message snippets in unread notifications."
            checked={prefs.notifyPreviews}
            disabled={savingPrefKey === 'notifyPreviews'}
            onChange={(next) => void patchPref('notifyPreviews', { notifyPreviews: next })}
          />
        </div>

        <div className="p-4 flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => playNotificationTone('message')}
            className="flex-1 h-10 px-3 rounded-lg border border-hairline-strong bg-surface hover:bg-surface-muted text-xs font-medium text-ink inline-flex items-center justify-center gap-1.5 transition-colors"
          >
            <Volume2 className="w-4 h-4 text-brand" />
            Test message tone
          </button>
          <button
            type="button"
            onClick={() => playNotificationTone('call')}
            className="flex-1 h-10 px-3 rounded-lg border border-hairline-strong bg-surface hover:bg-surface-muted text-xs font-medium text-ink inline-flex items-center justify-center gap-1.5 transition-colors"
          >
            <Bell className="w-4 h-4 text-brand" />
            Test ringtone
          </button>
        </div>
      </div>
    );
  }

  // ---------- Root WhatsApp-style Profile & Settings List ----------
  const menuItems: Array<{
    key: Exclude<SettingsSection, 'root' | 'edit'>;
    label: string;
    subtitle: string;
    icon: typeof KeyRound;
  }> = [
    {
      key: 'account',
      label: 'Account',
      subtitle: 'Security, email, handle',
      icon: KeyRound,
    },
    {
      key: 'privacy',
      label: 'Privacy',
      subtitle: 'Last seen, about, status, blocked',
      icon: Lock,
    },
    {
      key: 'chats',
      label: 'Chats',
      subtitle: 'Wallpaper, font size, auto-reply',
      icon: MessageSquare,
    },
    {
      key: 'appearance',
      label: 'Appearance',
      subtitle: `Theme: ${
        theme === 'neon' ? 'Neon Matrix' : theme === 'dark' ? 'Dark' : 'Light'
      }`,
      icon: Palette,
    },
    {
      key: 'notifications',
      label: 'Notifications',
      subtitle: prefs.notifySound ? 'Messages, groups, call tones' : 'Conversation tones muted',
      icon: Bell,
    },
  ];

  return (
    <div className="pb-6">
      {/* Clickable WhatsApp-style profile row */}
      <div className="px-4 py-4 border-b border-hairline flex items-center gap-3.5">
        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => {
              if (activeCount > 0) onOpenMyStatus();
              else onOpenStatusComposer(null);
            }}
            title={activeCount > 0 ? 'View your status updates' : 'Add a status update'}
            className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            <Avatar
              seed={user.uid}
              label={user.displayName}
              size="lg"
              avatarFile={user.avatarFile}
              token={token}
              online={wsConnected}
              storyRing={activeCount > 0 ? 'unseen' : 'none'}
            />
          </button>
          <button
            type="button"
            onClick={() => onOpenStatusComposer(null)}
            aria-label="Add status update"
            className="absolute -bottom-0.5 -right-0.5 w-6 h-6 rounded-full bg-brand hover:bg-brand-strong text-white ring-2 ring-surface flex items-center justify-center transition-colors"
          >
            <Plus className="w-3.5 h-3.5" strokeWidth={2.5} />
          </button>
        </div>

        <button
          type="button"
          onClick={() => setSection('edit')}
          className="flex-1 min-w-0 text-left py-1 flex items-center justify-between gap-2 group"
        >
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-base font-bold text-ink truncate group-hover:text-brand-deep transition-colors">
              {user.displayName}
            </h2>
            <p className="text-xs text-ink-muted truncate mt-0.5">
              {user.bio.trim() ? user.bio : `@${user.userId}`}
            </p>
          </div>
          <ChevronRight className="w-4 h-4 text-ink-muted shrink-0" />
        </button>
      </div>

      {/* Quick My Status row */}
      <div className="px-4 py-3 border-b border-hairline flex items-center justify-between gap-2 bg-canvas/50">
        <button
          type="button"
          onClick={() => {
            if (activeCount > 0) onOpenMyStatus();
            else onOpenStatusComposer(null);
          }}
          className="min-w-0 flex-1 text-left"
        >
          <div className="text-xs font-semibold text-ink">My status</div>
          <div className="text-[11px] text-ink-muted tabular-nums truncate">
            {activeCount > 0
              ? `${activeCount} active · ${totalViews} ${totalViews === 1 ? 'view' : 'views'}`
              : 'Share photos or videos for 24h'}
          </div>
        </button>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => onOpenStatusComposer(null)}
            className="h-9 px-3 rounded-lg bg-brand hover:bg-brand-strong text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
          >
            <Camera className="w-3.5 h-3.5" />
            <span>Add</span>
          </button>
          {hasGroups && (
            <button
              type="button"
              onClick={() => onOpenStatusComposer('__pick_group__')}
              title="Post to a group status"
              aria-label="Post to a group status"
              className="w-9 h-9 rounded-lg border border-hairline-strong bg-surface hover:bg-surface-muted text-ink-secondary flex items-center justify-center transition-colors"
            >
              <Users className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Hairline-divided WhatsApp settings list */}
      <nav aria-label="Settings" className="divide-y divide-hairline-subtle">
        {menuItems.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => {
                setError(null);
                setSection(item.key);
              }}
              className="w-full px-4 py-3.5 min-h-[60px] flex items-center gap-4 hover:bg-surface-muted transition-colors text-left"
            >
              <Icon className="w-5 h-5 text-ink-secondary shrink-0" strokeWidth={1.8} />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-ink">{item.label}</div>
                <div className="text-xs text-ink-muted truncate mt-0.5">{item.subtitle}</div>
              </div>
              <ChevronRight className="w-4 h-4 text-ink-muted shrink-0" />
            </button>
          );
        })}

        {user.isAdmin && (
          <button
            type="button"
            onClick={onOpenAdmin}
            className="w-full px-4 py-3.5 min-h-[60px] flex items-center gap-4 hover:bg-surface-muted transition-colors text-left"
          >
            <ShieldCheck className="w-5 h-5 text-brand shrink-0" strokeWidth={1.8} />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-ink">Admin console</div>
              <div className="text-xs text-ink-muted truncate mt-0.5">
                {adminAlertCount > 0
                  ? `${adminAlertCount} pending review`
                  : 'Users, reports, and resets'}
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-ink-muted shrink-0" />
          </button>
        )}
      </nav>

      {/* Log out */}
      <div className="mt-4 pt-3 px-4 border-t border-hairline-subtle">
        <button
          type="button"
          onClick={() => void onLogout()}
          className="w-full h-11 rounded-lg border border-hairline-strong bg-surface hover:bg-rose-50 dark:hover:bg-rose-950/30 hover:border-rose-300 dark:hover:border-rose-900/60 text-rose-700 dark:text-rose-400 text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors"
        >
          <LogOut className="w-4 h-4" />
          <span>Log out</span>
        </button>
      </div>
    </div>
  );
}
