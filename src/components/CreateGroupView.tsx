import { ArrowLeft, Bot, Camera, Check, Search, Shield, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { ApiError } from '../lib/api';
import {
  BOT_VOICE_OPTIONS,
  MAX_GROUP_MEMBERS,
  type BotVoiceName,
  type DirectoryUser,
} from '../types';
import { Avatar } from './Avatar';
import { isWallpaperDark, WallpaperBackdrop, WallpaperPicker } from './WallpaperBackdrop';

const MAX_AVATAR_BYTES = 4 * 1024 * 1024;
const ACCEPTED_AVATAR_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);

interface CreateGroupViewProps {
  token: string;
  currentUid: string;
  users: DirectoryUser[];
  onCancel: () => void;
  onCreateGroup: (payload: {
    name: string;
    topic?: string;
    memberUserIds: string[];
    wallpaper: string;
    customWallpaperFile?: File | null;
    customAvatarFile?: File | null;
    includeBot: boolean;
    botChatEnabled: boolean;
    botPrompt: string;
    botVoiceEnabled: boolean;
    botVoiceName: BotVoiceName;
    botModerationEnabled: boolean;
    restrictedKeywords: string;
  }) => Promise<void>;
}

export function CreateGroupView({
  token,
  currentUid,
  users,
  onCancel,
  onCreateGroup,
}: CreateGroupViewProps) {
  const [name, setName] = useState('');
  const [topic, setTopic] = useState('');
  const [wallpaper, setWallpaper] = useState('default');
  const [customWpFile, setCustomWpFile] = useState<File | null>(null);
  const [customWpPreview, setCustomWpPreview] = useState<string | null>(null);
  const [customAvatarFile, setCustomAvatarFile] = useState<File | null>(null);
  const [customAvatarPreview, setCustomAvatarPreview] = useState<string | null>(null);
  const [includeBot, setIncludeBot] = useState(true);
  const [botChatEnabled, setBotChatEnabled] = useState(true);
  const [botVoiceEnabled, setBotVoiceEnabled] = useState(true);
  const [botVoiceName, setBotVoiceName] = useState<BotVoiceName>('Kore');
  const [botPrompt, setBotPrompt] = useState('');
  const [botModerationEnabled, setBotModerationEnabled] = useState(true);
  const [restrictedKeywords, setRestrictedKeywords] = useState('');
  const [memberSearch, setMemberSearch] = useState('');
  const [selectedHandles, setSelectedHandles] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      if (customWpPreview) URL.revokeObjectURL(customWpPreview);
    };
  }, [customWpPreview]);

  useEffect(() => {
    return () => {
      if (customAvatarPreview) URL.revokeObjectURL(customAvatarPreview);
    };
  }, [customAvatarPreview]);

  const humanUsers = useMemo(
    () => users.filter((u) => u.uid !== currentUid && !u.isBot && !u.blockedByMe),
    [users, currentUid],
  );

  const filteredUsers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase().replace(/^@+/, '');
    if (!q) return humanUsers;
    return humanUsers.filter(
      (u) => u.userId.includes(q) || u.displayName.toLowerCase().includes(q),
    );
  }, [humanUsers, memberSearch]);

  const selectedUserObjects = useMemo(
    () => humanUsers.filter((u) => selectedHandles.includes(u.userId)),
    [humanUsers, selectedHandles],
  );

  function toggleMember(userId: string) {
    setSelectedHandles((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId],
    );
  }

  function handlePickCustomAvatar(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const baseMime = (file.type || '').split(';')[0].trim().toLowerCase();
    if (!ACCEPTED_AVATAR_TYPES.has(baseMime)) {
      setError('Group profile picture must be JPEG, PNG, or WebP.');
      return;
    }
    if (file.size > MAX_AVATAR_BYTES) {
      setError('Group profile picture must be under 4 MB.');
      return;
    }
    if (customAvatarPreview) URL.revokeObjectURL(customAvatarPreview);
    setCustomAvatarFile(file);
    setCustomAvatarPreview(URL.createObjectURL(file));
    setError('');
  }

  function clearCustomAvatar() {
    if (customAvatarPreview) URL.revokeObjectURL(customAvatarPreview);
    setCustomAvatarFile(null);
    setCustomAvatarPreview(null);
  }

  function handlePickCustomWallpaper(file: File) {
    if (file.size > 6 * 1024 * 1024) {
      setError('Wallpaper image must be under 6 MB.');
      return;
    }
    if (customWpPreview) URL.revokeObjectURL(customWpPreview);
    setCustomWpFile(file);
    setCustomWpPreview(URL.createObjectURL(file));
    setError('');
  }

  function handleSelectPreset(presetId: string) {
    if (customWpPreview) URL.revokeObjectURL(customWpPreview);
    setCustomWpFile(null);
    setCustomWpPreview(null);
    setWallpaper(presetId);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length < 2 || trimmed.length > 48) {
      setError('Group name must be between 2 and 48 characters.');
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      await onCreateGroup({
        name: trimmed,
        topic: topic.trim() || undefined,
        memberUserIds: selectedHandles,
        wallpaper,
        customWallpaperFile: customWpFile,
        customAvatarFile,
        includeBot: includeBot || botModerationEnabled,
        botChatEnabled: (includeBot || botModerationEnabled) && botChatEnabled,
        botPrompt: botPrompt.trim(),
        botVoiceEnabled:
          (includeBot || botModerationEnabled) && botChatEnabled && botVoiceEnabled,
        botVoiceName,
        botModerationEnabled,
        restrictedKeywords: restrictedKeywords.trim(),
      });
    } catch (err) {
      setError(
        err instanceof ApiError || err instanceof Error ? err.message : 'Unable to create group.',
      );
      setSubmitting(false);
    }
  }

  const previewIsDark = customWpPreview ? true : isWallpaperDark(wallpaper);
  const initialCount = selectedHandles.length + 1 + (includeBot || botModerationEnabled ? 1 : 0);

  return (
    <section className="flex-1 flex flex-col min-w-0 h-full bg-surface-muted">
      <input
        ref={avatarInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
        onChange={handlePickCustomAvatar}
        className="hidden"
      />

      <header className="h-16 px-4 sm:px-8 bg-surface border-b border-hairline flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onCancel}
            aria-label="Back to chats"
            className="w-9 h-9 -ml-1 rounded-lg flex items-center justify-center text-ink-secondary hover:bg-canvas hover:text-ink transition-colors"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <h1 className="font-display text-lg font-bold text-ink truncate">
              Create a new group
            </h1>
            <p className="text-xs text-ink-muted truncate">
              Supports up to {MAX_GROUP_MEMBERS.toLocaleString()} members with shareable invite links
            </p>
          </div>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto scroll-quiet px-4 py-6 sm:px-8">
        <form onSubmit={(e) => void handleSubmit(e)} className="max-w-2xl mx-auto space-y-6 pb-8">
          {/* Live group preview card */}
          <div className="relative h-40 rounded-xl overflow-hidden border border-hairline">
            {customWpPreview ? (
              <>
                <img
                  src={customWpPreview}
                  alt="Custom wallpaper preview"
                  className="absolute inset-0 w-full h-full object-cover"
                />
                <div className="absolute inset-0 bg-[#0b1917]/45" />
              </>
            ) : (
              <WallpaperBackdrop wallpaper={wallpaper} token={token} variant="banner" />
            )}

            <div className="relative z-10 h-full p-5 flex items-end justify-between gap-4">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="relative shrink-0">
                  <div className="p-0.5 rounded-full bg-surface shadow-xs">
                    <Avatar
                      seed={name.trim() || 'new-group'}
                      label={name.trim() || 'New group'}
                      size="xl"
                      kind="group"
                      previewUrl={customAvatarPreview}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => avatarInputRef.current?.click()}
                    title="Upload group profile picture"
                    aria-label="Upload group profile picture"
                    className="absolute -bottom-0.5 -right-0.5 w-7 h-7 rounded-full bg-brand hover:bg-brand-strong text-white flex items-center justify-center ring-2 ring-surface shadow-xs transition-colors"
                  >
                    <Camera className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="min-w-0">
                  <div
                    className={`font-display text-lg font-bold truncate ${
                      previewIsDark ? 'text-white' : 'text-ink'
                    }`}
                  >
                    {name.trim() || 'Untitled group'}
                  </div>
                  <div
                    className={`text-xs truncate tabular-nums ${
                      previewIsDark ? 'text-white/80' : 'text-ink-secondary'
                    }`}
                  >
                    {initialCount.toLocaleString()} / {MAX_GROUP_MEMBERS.toLocaleString()} members
                    {botModerationEnabled ? ' · AI moderation enabled' : ''}
                    {topic.trim() ? ` · ${topic.trim()}` : ''}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {customAvatarPreview && (
                  <button
                    type="button"
                    onClick={clearCustomAvatar}
                    className="h-7 px-2.5 rounded-md bg-black/55 hover:bg-black/75 text-white text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <Trash2 className="w-3 h-3" />
                    Remove icon
                  </button>
                )}
                {customWpPreview && (
                  <button
                    type="button"
                    onClick={() => handleSelectPreset('default')}
                    className="h-7 px-2.5 rounded-md bg-black/55 hover:bg-black/75 text-white text-[11px] font-medium whitespace-nowrap"
                  >
                    Clear wallpaper
                  </button>
                )}
              </div>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="px-4 py-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-sm text-rose-700 dark:text-rose-300"
            >
              {error}
            </div>
          )}

          {/* Details section */}
          <div className="bg-surface border border-hairline rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-sm font-bold text-ink">Group details</h2>
              <button
                type="button"
                onClick={() => avatarInputRef.current?.click()}
                className="text-xs font-medium text-brand-deep hover:underline inline-flex items-center gap-1 whitespace-nowrap"
              >
                <Camera className="w-3.5 h-3.5" />
                {customAvatarPreview ? 'Change group photo' : 'Add group photo'}
              </button>
            </div>
            <div>
              <label htmlFor="cg-name" className="block text-xs font-medium text-ink-secondary">
                Group name
              </label>
              <input
                id="cg-name"
                type="text"
                autoFocus
                required
                minLength={2}
                maxLength={48}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Weekend photography club"
                className="mt-1.5 w-full h-10 px-3 rounded-lg bg-surface-muted border border-hairline-strong text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:bg-surface focus:border-brand focus:ring-2 focus:ring-brand/20"
              />
            </div>

            <div>
              <div className="flex items-baseline justify-between">
                <label htmlFor="cg-topic" className="block text-xs font-medium text-ink-secondary">
                  Description / Topic
                </label>
                <span className="text-[11px] text-ink-muted font-mono tabular-nums">
                  {topic.length}/140
                </span>
              </div>
              <textarea
                id="cg-topic"
                rows={2}
                maxLength={140}
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="What this group talks about and any community guidelines..."
                className="mt-1.5 w-full p-3 rounded-lg bg-surface-muted border border-hairline-strong text-sm text-ink placeholder:text-ink-muted resize-none focus:outline-none focus:bg-surface focus:border-brand focus:ring-2 focus:ring-brand/20"
              />
            </div>
            <p className="text-[11px] text-ink-muted">
              A shareable invite link is generated automatically so up to{' '}
              {MAX_GROUP_MEMBERS.toLocaleString()} members can join directly. You can reset the link
              or change the group photo anytime in group details.
            </p>
          </div>

          {/* Background wallpaper */}
          <div className="bg-surface border border-hairline rounded-xl p-5 space-y-3">
            <div>
              <h2 className="font-display text-sm font-bold text-ink">Background wallpaper</h2>
              <p className="text-xs text-ink-muted mt-0.5">
                Pick a preset or upload a custom image (JPEG, PNG, or WebP up to 6 MB).
              </p>
            </div>
            <WallpaperPicker
              value={customWpPreview ? '' : wallpaper}
              token={token}
              onSelect={handleSelectPreset}
              onUploadFile={handlePickCustomWallpaper}
            />
          </div>

          {/* AI Bot & Moderation */}
          <div className="bg-surface border border-hairline rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-brand" />
              <h2 className="font-display text-sm font-bold text-ink">AI assistant & moderation</h2>
            </div>

            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-sm font-medium text-ink flex items-center gap-1.5">
                  <Bot className="w-4 h-4 text-brand" />
                  <span>Include Mia (@mia)</span>
                </div>
                <p className="text-xs text-ink-muted mt-0.5">
                  Automatically designated as Group Admin upon joining. Actively participates in
                  English and Malayalam using text and voice messages.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={includeBot || botModerationEnabled}
                onClick={() => {
                  const next = !(includeBot || botModerationEnabled);
                  setIncludeBot(next);
                  if (!next) setBotModerationEnabled(false);
                }}
                className={`w-11 h-6 rounded-full transition-colors p-0.5 shrink-0 ${
                  includeBot || botModerationEnabled ? 'bg-brand' : 'bg-hairline-strong'
                }`}
              >
                <span
                  className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                    includeBot || botModerationEnabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {(includeBot || botModerationEnabled) && (
              <>
                <div className="flex items-center justify-between gap-4 pt-3 border-t border-hairline-subtle">
                  <div>
                    <div className="text-sm font-medium text-ink">Bot chat replies</div>
                    <p className="text-xs text-ink-muted mt-0.5">
                      Allow Mia to actively reply in English and Malayalam with text and voice.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={botChatEnabled}
                    onClick={() => setBotChatEnabled((v) => !v)}
                    className={`w-11 h-6 rounded-full transition-colors p-0.5 shrink-0 ${
                      botChatEnabled ? 'bg-brand' : 'bg-hairline-strong'
                    }`}
                  >
                    <span
                      className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                        botChatEnabled ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                <div className="flex items-center justify-between gap-4 pt-3 border-t border-hairline-subtle">
                  <div>
                    <div className="text-sm font-medium text-ink">Inline voice responses</div>
                    <p className="text-xs text-ink-muted mt-0.5">
                      Post spoken audio replies with transcripts directly inside the group chat
                      stream.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={botChatEnabled && botVoiceEnabled}
                    disabled={!botChatEnabled}
                    onClick={() => setBotVoiceEnabled((v) => !v)}
                    className={`w-11 h-6 rounded-full transition-colors p-0.5 shrink-0 disabled:opacity-45 ${
                      botChatEnabled && botVoiceEnabled ? 'bg-brand' : 'bg-hairline-strong'
                    }`}
                  >
                    <span
                      className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                        botChatEnabled && botVoiceEnabled ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {botChatEnabled && botVoiceEnabled && (
                  <div className="pt-1">
                    <label
                      htmlFor="cg-bot-voice"
                      className="block text-xs font-medium text-ink-secondary"
                    >
                      Bot voice persona
                    </label>
                    <select
                      id="cg-bot-voice"
                      value={botVoiceName}
                      onChange={(e) => setBotVoiceName(e.target.value as BotVoiceName)}
                      className="mt-1.5 w-full h-9 px-3 rounded-lg bg-surface-muted border border-hairline-strong text-sm text-ink focus:outline-none focus:bg-surface focus:border-brand"
                    >
                      {BOT_VOICE_OPTIONS.map((v) => (
                        <option key={v.value} value={v.value}>
                          {v.label} — {v.description}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="pt-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <label
                      htmlFor="cg-bot-prompt"
                      className="block text-xs font-medium text-ink-secondary"
                    >
                      Custom management prompt (optional)
                    </label>
                    <span className="text-[11px] font-mono text-ink-muted tabular-nums">
                      {botPrompt.length}/1000
                    </span>
                  </div>
                  <textarea
                    id="cg-bot-prompt"
                    rows={2}
                    maxLength={1000}
                    value={botPrompt}
                    onChange={(e) => setBotPrompt(e.target.value)}
                    placeholder="e.g. Keep conversations on photography gear, greet new members, and answer concisely..."
                    className="mt-1.5 w-full p-2.5 rounded-lg bg-surface-muted border border-hairline-strong text-sm text-ink placeholder:text-ink-muted resize-none focus:outline-none focus:bg-surface focus:border-brand"
                  />
                </div>
              </>
            )}

            <div className="flex items-center justify-between gap-4 pt-3 border-t border-hairline-subtle">
              <div>
                <div className="text-sm font-medium text-ink">Grant AI moderation privileges</div>
                <p className="text-xs text-ink-muted mt-0.5">
                  Automatically remove abusive messages, restricted media, and banned keywords with
                  a transparent moderation log.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={botModerationEnabled}
                onClick={() => {
                  const next = !botModerationEnabled;
                  setBotModerationEnabled(next);
                  if (next) setIncludeBot(true);
                }}
                className={`w-11 h-6 rounded-full transition-colors p-0.5 shrink-0 ${
                  botModerationEnabled ? 'bg-brand' : 'bg-hairline-strong'
                }`}
              >
                <span
                  className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                    botModerationEnabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {botModerationEnabled && (
              <div className="pt-2">
                <label
                  htmlFor="cg-keywords"
                  className="block text-xs font-medium text-ink-secondary"
                >
                  Custom restricted keywords (optional, comma-separated)
                </label>
                <input
                  id="cg-keywords"
                  type="text"
                  maxLength={300}
                  value={restrictedKeywords}
                  onChange={(e) => setRestrictedKeywords(e.target.value)}
                  placeholder="e.g. spoilers, spamlink, giveaway"
                  className="mt-1.5 w-full h-9 px-3 rounded-lg bg-surface-muted border border-hairline-strong text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:bg-surface focus:border-brand"
                />
              </div>
            )}
          </div>

          {/* Member Picker */}
          <div className="bg-surface border border-hairline rounded-xl p-5 space-y-3">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="font-display text-sm font-bold text-ink">Add members</h2>
              <span className="text-xs text-ink-muted tabular-nums">
                {selectedHandles.length} selected · max {MAX_GROUP_MEMBERS.toLocaleString()}
              </span>
            </div>

            {selectedUserObjects.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {selectedUserObjects.map((u) => (
                  <button
                    key={u.uid}
                    type="button"
                    onClick={() => toggleMember(u.userId)}
                    className="inline-flex items-center gap-1.5 h-7 pl-2.5 pr-2 rounded-md bg-brand-tint text-brand-deep text-xs font-medium hover:bg-brand-tint-hover"
                  >
                    <span>@{u.userId}</span>
                    <X className="w-3 h-3" />
                  </button>
                ))}
              </div>
            )}

            {humanUsers.length > 0 && (
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={memberSearch}
                  onChange={(e) => setMemberSearch(e.target.value)}
                  placeholder="Search members by name or @user_id..."
                  className="w-full h-9 pl-9 pr-3 rounded-lg bg-surface-muted border border-hairline text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:bg-surface focus:border-brand"
                />
              </div>
            )}

            <div className="max-h-60 overflow-y-auto scroll-quiet border border-hairline-subtle rounded-lg divide-y divide-hairline-subtle">
              {filteredUsers.length === 0 ? (
                <p className="py-8 px-4 text-center text-xs text-ink-muted">
                  {humanUsers.length === 0
                    ? 'You can create this group now and share its invite link from group details.'
                    : 'No members match that search.'}
                </p>
              ) : (
                filteredUsers.map((member) => {
                  const checked = selectedHandles.includes(member.userId);
                  return (
                    <button
                      key={member.uid}
                      type="button"
                      onClick={() => toggleMember(member.userId)}
                      className="w-full px-3.5 py-2.5 flex items-center gap-3 hover:bg-surface-muted transition-colors text-left"
                    >
                      <span
                        className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 transition-colors ${
                          checked
                            ? 'bg-brand border-brand text-white'
                            : 'border-hairline-strong bg-surface'
                        }`}
                      >
                        {checked && <Check className="w-3 h-3" strokeWidth={2.8} />}
                      </span>
                      <Avatar
                        seed={member.uid}
                        label={member.displayName}
                        size="sm"
                        avatarFile={member.avatarFile}
                        token={token}
                        online={member.online}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium text-ink truncate">
                          {member.displayName}
                        </div>
                        <div className="text-xs text-ink-muted font-mono truncate">
                          @{member.userId}
                          {member.online ? ' · Online' : ''}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Actions */}
          <div className="flex items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={submitting}
              onClick={onCancel}
              className="h-10 px-4 rounded-lg border border-hairline-strong bg-surface hover:bg-canvas text-sm font-medium text-ink transition-colors whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || name.trim().length < 2}
              className="h-10 px-5 rounded-lg bg-brand hover:bg-brand-strong disabled:opacity-50 text-white text-sm font-medium transition-colors whitespace-nowrap"
            >
              {submitting ? 'Creating group...' : 'Create group'}
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}
