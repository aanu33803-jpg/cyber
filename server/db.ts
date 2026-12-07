import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_USER_PREFERENCES,
  MAX_GROUP_MEMBERS,
  STATUS_TTL_MS,
  type AdminUserRecord,
  type AutoReplySettings,
  type BlockedUserRecord,
  type BotVoiceName,
  type CallLogRecord,
  type CallLogStatus,
  type ChatFontSize,
  type ChatMessage,
  type ConversationMember,
  type ConversationSummary,
  type DirectoryUser,
  type GroupInviteInfo,
  type GroupInvitePreview,
  type MessageType,
  type ModerationLogEntry,
  type PaginatedMembersResponse,
  type PrivacyVisibility,
  type StatusFeedResponse,
  type StatusGroup,
  type StatusMediaType,
  type StatusUpdateItem,
  type StatusViewerRecord,
  type UserPreferences,
  type UserProfileDetail,
  type UserReportRecord,
  type UserSelf,
} from '../src/types.ts';
import { generateId, safeHashEqual } from './security.ts';

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const VOICEMAIL_DIR = path.resolve(DATA_DIR, 'voicemails');
export const MEDIA_DIR = path.resolve(DATA_DIR, 'media');
const DB_PATH = path.resolve(DATA_DIR, 'chatweb.db');

if (
  !DB_PATH.startsWith(DATA_DIR + path.sep) ||
  !VOICEMAIL_DIR.startsWith(DATA_DIR + path.sep) ||
  !MEDIA_DIR.startsWith(DATA_DIR + path.sep)
) {
  throw new Error('Resolved storage path escaped data directory.');
}

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(VOICEMAIL_DIR, { recursive: true });
fs.mkdirSync(MEDIA_DIR, { recursive: true });

export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('cache_size = -16384');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

db.exec(`
  CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    uid TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    user_id TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    approved INTEGER NOT NULL DEFAULT 0,
    is_admin INTEGER NOT NULL DEFAULT 0,
    is_bot INTEGER NOT NULL DEFAULT 0,
    auto_reply_enabled INTEGER NOT NULL DEFAULT 0,
    auto_reply_message TEXT NOT NULL DEFAULT 'I am currently offline and will get back to you when I return.',
    auto_reply_cooldown_sec INTEGER NOT NULL DEFAULT 300,
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS user_ids (
    user_id TEXT PRIMARY KEY,
    uid TEXT NOT NULL UNIQUE,
    FOREIGN KEY (uid) REFERENCES users(uid) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    uid TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    FOREIGN KEY (uid) REFERENCES users(uid) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_sessions_uid ON sessions(uid);
  CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

  CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL CHECK (type IN ('channel', 'group', 'dm')),
    name TEXT NOT NULL,
    topic TEXT NOT NULL DEFAULT '',
    dm_key TEXT UNIQUE,
    is_default INTEGER NOT NULL DEFAULT 0,
    created_by TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (created_by) REFERENCES users(uid) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS conversation_members (
    conversation_id TEXT NOT NULL,
    uid TEXT NOT NULL,
    joined_at INTEGER NOT NULL,
    last_read_at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (conversation_id, uid),
    FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
    FOREIGN KEY (uid) REFERENCES users(uid) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_members_uid ON conversation_members(uid);

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    sender_uid TEXT NOT NULL,
    message_type TEXT NOT NULL DEFAULT 'text' CHECK (message_type IN ('text', 'voicemail', 'call', 'image', 'video', 'moderation')),
    body TEXT NOT NULL,
    audio_file TEXT,
    audio_mime TEXT,
    audio_duration_ms INTEGER,
    audio_size_bytes INTEGER,
    is_auto_reply INTEGER NOT NULL DEFAULT 0,
    reply_to_id TEXT,
    created_at INTEGER NOT NULL,
    edited_at INTEGER,
    FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
    FOREIGN KEY (sender_uid) REFERENCES users(uid) ON DELETE CASCADE,
    FOREIGN KEY (reply_to_id) REFERENCES messages(id) ON DELETE SET NULL
  );

  CREATE INDEX IF NOT EXISTS idx_messages_conv_time ON messages(conversation_id, created_at);

  CREATE TABLE IF NOT EXISTS auto_reply_log (
    conversation_id TEXT NOT NULL,
    responder_uid TEXT NOT NULL,
    last_sent_at INTEGER NOT NULL,
    PRIMARY KEY (conversation_id, responder_uid),
    FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
    FOREIGN KEY (responder_uid) REFERENCES users(uid) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS password_reset_tokens (
    id TEXT PRIMARY KEY,
    uid TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    issued_by TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at INTEGER,
    FOREIGN KEY (uid) REFERENCES users(uid) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_reset_tokens_uid ON password_reset_tokens(uid);
  CREATE INDEX IF NOT EXISTS idx_reset_tokens_expires ON password_reset_tokens(expires_at);
`);

// Safe additive migrations for pre-existing local SQLite databases
function ensureColumn(table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (cols.length === 0) return;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

ensureColumn('users', 'is_bot', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('users', 'auto_reply_enabled', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn(
  'users',
  'auto_reply_message',
  "TEXT NOT NULL DEFAULT 'I am currently offline and will get back to you when I return.'",
);
ensureColumn('users', 'auto_reply_cooldown_sec', 'INTEGER NOT NULL DEFAULT 300');
ensureColumn('users', 'recovery_key_hash', 'TEXT');
ensureColumn('users', 'pending_reset_requested_at', 'INTEGER');
ensureColumn('users', 'google_sub', 'TEXT');
ensureColumn('users', 'bio', "TEXT NOT NULL DEFAULT ''");
ensureColumn('users', 'avatar_file', 'TEXT');
ensureColumn('users', 'wallpaper', "TEXT NOT NULL DEFAULT 'default'");
ensureColumn('users', 'pref_last_seen', "TEXT NOT NULL DEFAULT 'everyone'");
ensureColumn('users', 'pref_about', "TEXT NOT NULL DEFAULT 'everyone'");
ensureColumn('users', 'pref_status', "TEXT NOT NULL DEFAULT 'everyone'");
ensureColumn('users', 'pref_read_receipts', 'INTEGER NOT NULL DEFAULT 1');
ensureColumn('users', 'pref_enter_to_send', 'INTEGER NOT NULL DEFAULT 1');
ensureColumn('users', 'pref_font_size', "TEXT NOT NULL DEFAULT 'medium'");
ensureColumn('users', 'pref_auto_download', 'INTEGER NOT NULL DEFAULT 1');
ensureColumn('users', 'pref_notify_messages', 'INTEGER NOT NULL DEFAULT 1');
ensureColumn('users', 'pref_notify_groups', 'INTEGER NOT NULL DEFAULT 1');
ensureColumn('users', 'pref_notify_calls', 'INTEGER NOT NULL DEFAULT 1');
ensureColumn('users', 'pref_notify_sound', 'INTEGER NOT NULL DEFAULT 1');
ensureColumn('users', 'pref_notify_previews', 'INTEGER NOT NULL DEFAULT 1');
db.exec(
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub ON users(google_sub) WHERE google_sub IS NOT NULL',
);

ensureColumn('conversations', 'avatar_file', 'TEXT');
ensureColumn('conversations', 'wallpaper', "TEXT NOT NULL DEFAULT 'default'");
ensureColumn('conversations', 'bot_moderation_enabled', 'INTEGER NOT NULL DEFAULT 1');
ensureColumn('conversations', 'bot_chat_enabled', 'INTEGER NOT NULL DEFAULT 1');
ensureColumn('conversations', 'bot_prompt', "TEXT NOT NULL DEFAULT ''");
ensureColumn('conversations', 'bot_voice_enabled', 'INTEGER NOT NULL DEFAULT 1');
ensureColumn('conversations', 'bot_voice_name', "TEXT NOT NULL DEFAULT 'Kore'");
ensureColumn('conversations', 'restricted_keywords', "TEXT NOT NULL DEFAULT ''");
ensureColumn('conversations', 'invite_code', 'TEXT');
ensureColumn('conversations', 'invite_updated_at', 'INTEGER');
ensureColumn('conversations', 'max_members', `INTEGER NOT NULL DEFAULT ${MAX_GROUP_MEMBERS}`);
ensureColumn('conversations', 'member_count', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('conversation_members', 'role', "TEXT NOT NULL DEFAULT 'member'");
db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS idx_conversations_invite_code
    ON conversations(invite_code) WHERE invite_code IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_cm_conv_joined
    ON conversation_members(conversation_id, joined_at DESC);
  CREATE INDEX IF NOT EXISTS idx_users_approved_handle
    ON users(approved, user_id);
  CREATE INDEX IF NOT EXISTS idx_messages_conv_sender_time
    ON messages(conversation_id, created_at, sender_uid);
`);

// Safely widen legacy CHECK constraint on messages.message_type if present
{
  const tblRow = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'messages'")
    .get() as { sql: string } | undefined;
  if (tblRow?.sql && !tblRow.sql.includes("'image'")) {
    db.pragma('foreign_keys = OFF');
    const migrateMessages = db.transaction(() => {
      db.exec(`
        CREATE TABLE messages_v2 (
          id TEXT PRIMARY KEY,
          conversation_id TEXT NOT NULL,
          sender_uid TEXT NOT NULL,
          message_type TEXT NOT NULL DEFAULT 'text' CHECK (message_type IN ('text', 'voicemail', 'call', 'image', 'video', 'moderation')),
          body TEXT NOT NULL,
          audio_file TEXT,
          audio_mime TEXT,
          audio_duration_ms INTEGER,
          audio_size_bytes INTEGER,
          media_file TEXT,
          media_mime TEXT,
          media_size_bytes INTEGER,
          media_name TEXT,
          view_once INTEGER NOT NULL DEFAULT 0,
          viewed_once_at INTEGER,
          viewed_once_by TEXT,
          is_auto_reply INTEGER NOT NULL DEFAULT 0,
          reply_to_id TEXT,
          created_at INTEGER NOT NULL,
          edited_at INTEGER,
          FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
          FOREIGN KEY (sender_uid) REFERENCES users(uid) ON DELETE CASCADE,
          FOREIGN KEY (reply_to_id) REFERENCES messages(id) ON DELETE SET NULL
        );
        INSERT INTO messages_v2 (
          id, conversation_id, sender_uid, message_type, body,
          audio_file, audio_mime, audio_duration_ms, audio_size_bytes,
          is_auto_reply, reply_to_id, created_at, edited_at
        )
        SELECT
          id, conversation_id, sender_uid, message_type, body,
          audio_file, audio_mime, audio_duration_ms, audio_size_bytes,
          is_auto_reply, reply_to_id, created_at, edited_at
        FROM messages;
        DROP TABLE messages;
        ALTER TABLE messages_v2 RENAME TO messages;
        CREATE INDEX IF NOT EXISTS idx_messages_conv_time ON messages(conversation_id, created_at);
      `);
    });
    try {
      migrateMessages();
    } finally {
      db.pragma('foreign_keys = ON');
    }
  }
}

ensureColumn('messages', 'message_type', "TEXT NOT NULL DEFAULT 'text'");
ensureColumn('messages', 'audio_file', 'TEXT');
ensureColumn('messages', 'audio_mime', 'TEXT');
ensureColumn('messages', 'audio_duration_ms', 'INTEGER');
ensureColumn('messages', 'audio_size_bytes', 'INTEGER');
ensureColumn('messages', 'media_file', 'TEXT');
ensureColumn('messages', 'media_mime', 'TEXT');
ensureColumn('messages', 'media_size_bytes', 'INTEGER');
ensureColumn('messages', 'media_name', 'TEXT');
ensureColumn('messages', 'view_once', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('messages', 'viewed_once_at', 'INTEGER');
ensureColumn('messages', 'viewed_once_by', 'TEXT');
ensureColumn('messages', 'is_auto_reply', 'INTEGER NOT NULL DEFAULT 0');

db.exec(`
  CREATE TABLE IF NOT EXISTS media_views (
    message_id TEXT NOT NULL,
    viewer_uid TEXT NOT NULL,
    viewed_at INTEGER NOT NULL,
    PRIMARY KEY (message_id, viewer_uid),
    FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
    FOREIGN KEY (viewer_uid) REFERENCES users(uid) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS user_blocks (
    blocker_uid TEXT NOT NULL,
    blocked_uid TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (blocker_uid, blocked_uid),
    FOREIGN KEY (blocker_uid) REFERENCES users(uid) ON DELETE CASCADE,
    FOREIGN KEY (blocked_uid) REFERENCES users(uid) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_blocks_blocked ON user_blocks(blocked_uid);

  CREATE TABLE IF NOT EXISTS user_reports (
    id TEXT PRIMARY KEY,
    reporter_uid TEXT NOT NULL,
    reported_uid TEXT NOT NULL,
    conversation_id TEXT,
    message_id TEXT,
    reason TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewed', 'dismissed')),
    created_at INTEGER NOT NULL,
    reviewed_at INTEGER,
    reviewed_by TEXT,
    FOREIGN KEY (reporter_uid) REFERENCES users(uid) ON DELETE CASCADE,
    FOREIGN KEY (reported_uid) REFERENCES users(uid) ON DELETE CASCADE,
    FOREIGN KEY (reviewed_by) REFERENCES users(uid) ON DELETE SET NULL
  );

  CREATE INDEX IF NOT EXISTS idx_reports_status_time ON user_reports(status, created_at DESC);

  CREATE TABLE IF NOT EXISTS moderation_logs (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    target_uid TEXT,
    target_user_id TEXT NOT NULL,
    target_display_name TEXT NOT NULL,
    message_type TEXT NOT NULL,
    excerpt TEXT NOT NULL,
    category TEXT NOT NULL,
    reason TEXT NOT NULL,
    moderator_type TEXT NOT NULL DEFAULT 'ai_bot' CHECK (moderator_type IN ('ai_bot', 'admin', 'creator')),
    created_at INTEGER NOT NULL,
    FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
    FOREIGN KEY (target_uid) REFERENCES users(uid) ON DELETE SET NULL
  );

  CREATE INDEX IF NOT EXISTS idx_mod_logs_conv_time ON moderation_logs(conversation_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS call_logs (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    caller_uid TEXT NOT NULL,
    callee_uid TEXT NOT NULL,
    video INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL CHECK (status IN ('completed', 'missed', 'declined', 'cancelled', 'offline', 'timeout')),
    duration_sec INTEGER NOT NULL DEFAULT 0,
    is_group INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
    FOREIGN KEY (caller_uid) REFERENCES users(uid) ON DELETE CASCADE,
    FOREIGN KEY (callee_uid) REFERENCES users(uid) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_call_logs_caller_time ON call_logs(caller_uid, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_call_logs_callee_time ON call_logs(callee_uid, created_at DESC);

  CREATE TABLE IF NOT EXISTS status_updates (
    id TEXT PRIMARY KEY,
    author_uid TEXT NOT NULL,
    conversation_id TEXT,
    media_type TEXT NOT NULL CHECK (media_type IN ('image', 'video')),
    media_file TEXT NOT NULL,
    media_mime TEXT NOT NULL,
    media_size_bytes INTEGER NOT NULL,
    media_name TEXT,
    caption TEXT NOT NULL DEFAULT '',
    duration_ms INTEGER NOT NULL DEFAULT 5000,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    FOREIGN KEY (author_uid) REFERENCES users(uid) ON DELETE CASCADE,
    FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_status_expires ON status_updates(expires_at);
  CREATE INDEX IF NOT EXISTS idx_status_author_exp ON status_updates(author_uid, expires_at DESC);
  CREATE INDEX IF NOT EXISTS idx_status_conv_exp ON status_updates(conversation_id, expires_at DESC);

  CREATE TABLE IF NOT EXISTS status_views (
    status_id TEXT NOT NULL,
    viewer_uid TEXT NOT NULL,
    viewed_at INTEGER NOT NULL,
    PRIMARY KEY (status_id, viewer_uid),
    FOREIGN KEY (status_id) REFERENCES status_updates(id) ON DELETE CASCADE,
    FOREIGN KEY (viewer_uid) REFERENCES users(uid) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_status_views_status_time ON status_views(status_id, viewed_at DESC);

  -- O(1) transactional triggers keeping conversations.member_count synced up to 20,000+ members
  CREATE TRIGGER IF NOT EXISTS trg_cm_insert_count
  AFTER INSERT ON conversation_members
  BEGIN
    UPDATE conversations
    SET member_count = member_count + COALESCE((SELECT approved FROM users WHERE uid = NEW.uid), 0)
    WHERE id = NEW.conversation_id;
  END;

  CREATE TRIGGER IF NOT EXISTS trg_cm_delete_count
  AFTER DELETE ON conversation_members
  BEGIN
    UPDATE conversations
    SET member_count = MAX(0, member_count - COALESCE((SELECT approved FROM users WHERE uid = OLD.uid), 0))
    WHERE id = OLD.conversation_id;
  END;

  CREATE TRIGGER IF NOT EXISTS trg_users_approved_count
  AFTER UPDATE OF approved ON users
  WHEN OLD.approved != NEW.approved
  BEGIN
    UPDATE conversations
    SET member_count = MAX(0, member_count + (NEW.approved - OLD.approved))
    WHERE id IN (SELECT conversation_id FROM conversation_members WHERE uid = NEW.uid);
  END;

  CREATE TRIGGER IF NOT EXISTS trg_users_delete_count
  BEFORE DELETE ON users
  WHEN OLD.approved = 1
  BEGIN
    UPDATE conversations
    SET member_count = MAX(0, member_count - 1)
    WHERE id IN (SELECT conversation_id FROM conversation_members WHERE uid = OLD.uid);
  END;

  -- Sync member_count for any pre-existing conversations on startup
  UPDATE conversations
  SET member_count = (
    SELECT COUNT(*)
    FROM conversation_members cm
    JOIN users u ON u.uid = cm.uid
    WHERE cm.conversation_id = conversations.id AND u.approved = 1
  );
  UPDATE conversations
  SET max_members = ${MAX_GROUP_MEMBERS}
  WHERE type IN ('group', 'channel') AND (max_members IS NULL OR max_members < ${MAX_GROUP_MEMBERS});
`);

ensureColumn('call_logs', 'is_group', 'INTEGER NOT NULL DEFAULT 0');

export const DEFAULT_CHANNEL_ID = 'chan_general';
export const ECHO_BOT_UID = 'bot_echo';
export const ECHO_BOT_USER_ID = 'mia';
export const ECHO_BOT_DISPLAY_NAME = 'Mia';

export const DEFAULT_AUTO_REPLY_MESSAGE =
  'I am currently offline and will get back to you when I return.';

export const ECHO_BOT_DEFAULT_BIO =
  'Bilingual AI assistant & group admin moderator communicating exclusively in English and Malayalam (മലയാളം). Message me with text or voice notes for inline replies, share photos, or mention @mia in any chat.';

const VALID_VISIBILITIES = new Set<PrivacyVisibility>(['everyone', 'contacts', 'nobody']);
const VALID_FONT_SIZES = new Set<ChatFontSize>(['small', 'medium', 'large']);
const VALID_BOT_VOICES = new Set<BotVoiceName>(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']);

export function normalizeBotVoice(raw: unknown): BotVoiceName {
  return typeof raw === 'string' && VALID_BOT_VOICES.has(raw as BotVoiceName)
    ? (raw as BotVoiceName)
    : 'Kore';
}

function normalizeVisibility(raw: unknown): PrivacyVisibility {
  return typeof raw === 'string' && VALID_VISIBILITIES.has(raw as PrivacyVisibility)
    ? (raw as PrivacyVisibility)
    : 'everyone';
}

function normalizeFontSize(raw: unknown): ChatFontSize {
  return typeof raw === 'string' && VALID_FONT_SIZES.has(raw as ChatFontSize)
    ? (raw as ChatFontSize)
    : 'medium';
}

interface UserRow {
  uid: string;
  email: string;
  user_id: string;
  display_name: string;
  bio: string;
  avatar_file?: string | null;
  wallpaper: string;
  password_hash: string;
  approved: number;
  is_admin: number;
  is_bot: number;
  auto_reply_enabled: number;
  auto_reply_message: string;
  auto_reply_cooldown_sec: number;
  recovery_key_hash: string | null;
  pending_reset_requested_at: number | null;
  google_sub: string | null;
  pref_last_seen?: string | null;
  pref_about?: string | null;
  pref_status?: string | null;
  pref_read_receipts?: number | null;
  pref_enter_to_send?: number | null;
  pref_font_size?: string | null;
  pref_auto_download?: number | null;
  pref_notify_messages?: number | null;
  pref_notify_groups?: number | null;
  pref_notify_calls?: number | null;
  pref_notify_sound?: number | null;
  pref_notify_previews?: number | null;
  created_at: number;
  last_seen_at: number;
}

export function extractUserPreferences(row: Partial<UserRow>): UserPreferences {
  return {
    lastSeenVisibility: normalizeVisibility(row.pref_last_seen),
    aboutVisibility: normalizeVisibility(row.pref_about),
    statusVisibility: normalizeVisibility(row.pref_status),
    readReceipts: row.pref_read_receipts === undefined || row.pref_read_receipts === null ? DEFAULT_USER_PREFERENCES.readReceipts : row.pref_read_receipts === 1,
    enterToSend: row.pref_enter_to_send === undefined || row.pref_enter_to_send === null ? DEFAULT_USER_PREFERENCES.enterToSend : row.pref_enter_to_send === 1,
    fontSize: normalizeFontSize(row.pref_font_size),
    autoDownloadMedia: row.pref_auto_download === undefined || row.pref_auto_download === null ? DEFAULT_USER_PREFERENCES.autoDownloadMedia : row.pref_auto_download === 1,
    notifyMessages: row.pref_notify_messages === undefined || row.pref_notify_messages === null ? DEFAULT_USER_PREFERENCES.notifyMessages : row.pref_notify_messages === 1,
    notifyGroups: row.pref_notify_groups === undefined || row.pref_notify_groups === null ? DEFAULT_USER_PREFERENCES.notifyGroups : row.pref_notify_groups === 1,
    notifyCalls: row.pref_notify_calls === undefined || row.pref_notify_calls === null ? DEFAULT_USER_PREFERENCES.notifyCalls : row.pref_notify_calls === 1,
    notifySound: row.pref_notify_sound === undefined || row.pref_notify_sound === null ? DEFAULT_USER_PREFERENCES.notifySound : row.pref_notify_sound === 1,
    notifyPreviews: row.pref_notify_previews === undefined || row.pref_notify_previews === null ? DEFAULT_USER_PREFERENCES.notifyPreviews : row.pref_notify_previews === 1,
  };
}

export function mapUserSelf(row: UserRow): UserSelf {
  return {
    uid: row.uid,
    email: row.email,
    userId: row.user_id,
    displayName: row.display_name,
    bio: row.bio ?? '',
    avatarFile: row.avatar_file ?? null,
    wallpaper: row.wallpaper || 'default',
    approved: row.approved === 1,
    isAdmin: row.is_admin === 1,
    isBot: row.is_bot === 1,
    autoReplyEnabled: row.auto_reply_enabled === 1,
    autoReplyMessage: row.auto_reply_message || DEFAULT_AUTO_REPLY_MESSAGE,
    autoReplyCooldownSec: row.auto_reply_cooldown_sec ?? 300,
    hasRecoveryKey: Boolean(row.recovery_key_hash),
    hasPassword: Boolean(row.password_hash && row.password_hash.startsWith('scrypt$')),
    googleLinked: Boolean(row.google_sub),
    preferences: extractUserPreferences(row),
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
  };
}

const stmtCountHumanUsers = db.prepare('SELECT COUNT(*) AS count FROM users WHERE is_bot = 0');
const stmtGetMeta = db.prepare('SELECT value FROM meta WHERE key = ?');
const stmtSetMeta = db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)');
const stmtFindUserByEmail = db.prepare('SELECT * FROM users WHERE email = ?');
const stmtFindUserByGoogleSub = db.prepare('SELECT * FROM users WHERE google_sub = ? AND is_bot = 0');
const stmtSetUserGoogleSub = db.prepare(
  'UPDATE users SET google_sub = ? WHERE uid = ? AND is_bot = 0 AND (google_sub IS NULL OR google_sub = ?)',
);
const stmtFindUserByUid = db.prepare('SELECT * FROM users WHERE uid = ?');
const stmtFindUserByUserId = db.prepare('SELECT * FROM users WHERE user_id = ?');
const stmtFindReservedUserId = db.prepare('SELECT uid FROM user_ids WHERE user_id = ?');
const stmtInsertUser = db.prepare(`
  INSERT INTO users (
    uid, email, user_id, display_name, password_hash,
    approved, is_admin, is_bot, auto_reply_enabled, auto_reply_message, auto_reply_cooldown_sec,
    created_at, last_seen_at
  )
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 300, ?, ?)
`);
const stmtInsertUserId = db.prepare('INSERT OR IGNORE INTO user_ids (user_id, uid) VALUES (?, ?)');
const stmtAddMember = db.prepare(`
  INSERT OR IGNORE INTO conversation_members (conversation_id, uid, joined_at, last_read_at)
  VALUES (?, ?, ?, ?)
`);
const stmtAddMemberWithRole = db.prepare(`
  INSERT OR IGNORE INTO conversation_members (conversation_id, uid, role, joined_at, last_read_at)
  VALUES (?, ?, ?, ?, ?)
`);
const stmtSetMemberRole = db.prepare(`
  UPDATE conversation_members SET role = ? WHERE conversation_id = ? AND uid = ?
`);
const stmtGetMemberRole = db.prepare(
  'SELECT role FROM conversation_members WHERE conversation_id = ? AND uid = ?',
);
const stmtUpdateLastSeen = db.prepare('UPDATE users SET last_seen_at = ? WHERE uid = ?');
const stmtUpdateAutoReply = db.prepare(`
  UPDATE users
  SET auto_reply_enabled = ?, auto_reply_message = ?, auto_reply_cooldown_sec = ?
  WHERE uid = ? AND is_bot = 0
`);
const stmtUpdateUserPreferences = db.prepare(`
  UPDATE users
  SET
    pref_last_seen = ?,
    pref_about = ?,
    pref_status = ?,
    pref_read_receipts = ?,
    pref_enter_to_send = ?,
    pref_font_size = ?,
    pref_auto_download = ?,
    pref_notify_messages = ?,
    pref_notify_groups = ?,
    pref_notify_calls = ?,
    pref_notify_sound = ?,
    pref_notify_previews = ?
  WHERE uid = ? AND is_bot = 0
`);
const stmtFindDmByKey = db.prepare('SELECT id FROM conversations WHERE dm_key = ?');
const stmtInsertConversation = db.prepare(`
  INSERT INTO conversations (id, type, name, topic, dm_key, is_default, created_by, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)
`);

export function ensureEchoBot(now: number = Date.now()): void {
  const existing = stmtFindUserByUid.get(ECHO_BOT_UID) as UserRow | undefined;
  if (!existing) {
    // Locked password marker that scrypt verifyPassword always rejects
    stmtInsertUser.run(
      ECHO_BOT_UID,
      'mia@system.local',
      ECHO_BOT_USER_ID,
      ECHO_BOT_DISPLAY_NAME,
      '!locked-bot-account!',
      1,
      0,
      1,
      '',
      now,
      now,
    );
    db.prepare('UPDATE users SET bio = ?, wallpaper = ? WHERE uid = ?').run(
      ECHO_BOT_DEFAULT_BIO,
      'dusk',
      ECHO_BOT_UID,
    );
  } else {
    // Migrate legacy Echo Bot row cleanly to Mia (@mia) while preserving custom avatar_file and wallpaper
    const nextDisplayName =
      !existing.display_name || existing.display_name === 'Echo Bot'
        ? ECHO_BOT_DISPLAY_NAME
        : existing.display_name;
    const miaOwner = db
      .prepare('SELECT uid FROM users WHERE user_id = ?')
      .get(ECHO_BOT_USER_ID) as { uid: string } | undefined;
    const canClaimMiaHandle = !miaOwner || miaOwner.uid === ECHO_BOT_UID;
    const nextUserId =
      existing.user_id === 'echobot' && canClaimMiaHandle
        ? ECHO_BOT_USER_ID
        : existing.user_id;
    const nextBio =
      !existing.bio || existing.bio.includes('Echo Bot') || existing.bio.includes('@echobot')
        ? ECHO_BOT_DEFAULT_BIO
        : existing.bio;
    const nextWallpaper =
      existing.wallpaper && existing.wallpaper !== 'default' ? existing.wallpaper : 'dusk';

    if (
      nextDisplayName !== existing.display_name ||
      nextUserId !== existing.user_id ||
      nextBio !== existing.bio ||
      nextWallpaper !== existing.wallpaper
    ) {
      db.prepare(
        'UPDATE users SET display_name = ?, user_id = ?, bio = ?, wallpaper = ? WHERE uid = ?',
      ).run(nextDisplayName, nextUserId, nextBio, nextWallpaper, ECHO_BOT_UID);
    }

    // Update legacy DM display names and untouched default welcome message
    db.prepare(
      "UPDATE conversations SET name = ? WHERE type = 'dm' AND created_by = ? AND name = 'Echo Bot'",
    ).run(ECHO_BOT_DISPLAY_NAME, ECHO_BOT_UID);
    db.prepare(
      `UPDATE messages
       SET body = ?
       WHERE sender_uid = ?
         AND message_type = 'text'
         AND body LIKE 'Hi! I am Echo Bot,%'`,
    ).run(
      'Hi! I am Mia, your AI assistant. നമസ്കാരം! ഞാൻ മിയ. Chat with me in English or Malayalam using text or voice messages, share photos, or mention @mia in any group or personal chat.',
      ECHO_BOT_UID,
    );
  }
  stmtInsertUserId.run(ECHO_BOT_USER_ID, ECHO_BOT_UID);
  // Keep legacy @echobot reserved for the bot so no human can impersonate it
  stmtInsertUserId.run('echobot', ECHO_BOT_UID);
}

// Reserve @mia immediately so a human signup can never collide with it
ensureEchoBot();

// Remove legacy empty public #general room if unused; convert to private group if it had messages
{
  const legacyGeneral = db
    .prepare('SELECT id FROM conversations WHERE id = ?')
    .get(DEFAULT_CHANNEL_ID) as { id: string } | undefined;
  if (legacyGeneral) {
    const msgCount = (
      db
        .prepare('SELECT COUNT(*) AS count FROM messages WHERE conversation_id = ?')
        .get(DEFAULT_CHANNEL_ID) as { count: number }
    ).count;
    if (msgCount === 0) {
      db.prepare('DELETE FROM conversation_members WHERE conversation_id = ?').run(
        DEFAULT_CHANNEL_ID,
      );
      db.prepare('DELETE FROM conversations WHERE id = ?').run(DEFAULT_CHANNEL_ID);
    } else {
      db.prepare(
        "UPDATE conversations SET type = 'group', is_default = 0, topic = 'Private group chat.' WHERE id = ?",
      ).run(DEFAULT_CHANNEL_ID);
    }
  }
  // Convert any remaining legacy channel rows into private groups
  db.prepare("UPDATE conversations SET type = 'group', is_default = 0 WHERE type = 'channel'").run();
  // Ensure bots and group creators automatically hold group admin role
  db.prepare(`
    UPDATE conversation_members
    SET role = 'admin'
    WHERE role != 'admin'
      AND uid IN (SELECT uid FROM users WHERE is_bot = 1)
      AND conversation_id IN (SELECT id FROM conversations WHERE type = 'group')
  `).run();
  db.prepare(`
    UPDATE conversation_members
    SET role = 'admin'
    WHERE role != 'admin'
      AND EXISTS (
        SELECT 1 FROM conversations c
        WHERE c.id = conversation_members.conversation_id
          AND c.type = 'group'
          AND c.created_by = conversation_members.uid
      )
  `).run();
}

export function ensureEchoBotDmForUser(uid: string, now: number = Date.now()): string {
  ensureEchoBot(now);
  const dmKey = [uid, ECHO_BOT_UID].sort().join(':');
  const existing = stmtFindDmByKey.get(dmKey) as { id: string } | undefined;
  if (existing) {
    stmtAddMember.run(existing.id, uid, now, now);
    stmtAddMember.run(existing.id, ECHO_BOT_UID, now, now);
    return existing.id;
  }
  const id = generateId('dm');
  stmtInsertConversation.run(
    id,
    'dm',
    ECHO_BOT_DISPLAY_NAME,
    'Contextual AI assistant for chat, voice, photos, and group moderation.',
    dmKey,
    ECHO_BOT_UID,
    now,
    now,
  );
  stmtAddMember.run(id, uid, now, now);
  stmtAddMember.run(id, ECHO_BOT_UID, now, now);

  const welcomeId = generateId('msg');
  db.prepare(`
    INSERT INTO messages (
      id, conversation_id, sender_uid, message_type, body,
      audio_file, audio_mime, audio_duration_ms, audio_size_bytes,
      is_auto_reply, reply_to_id, created_at, edited_at
    )
    VALUES (?, ?, ?, 'text', ?, NULL, NULL, NULL, NULL, 0, NULL, ?, NULL)
  `).run(
    welcomeId,
    id,
    ECHO_BOT_UID,
    'Hi! I am Mia, your AI assistant. നമസ്കാരം! ഞാൻ മിയ. Chat with me in English or Malayalam using text or voice messages, share photos, or mention @mia in any group or personal chat.',
    now,
  );
  return id;
}

// Backfill existing approved users with their private Echo Bot DM only
const existingApprovedHumans = db
  .prepare('SELECT uid FROM users WHERE approved = 1 AND is_bot = 0')
  .all() as Array<{ uid: string }>;
if (existingApprovedHumans.length > 0) {
  const backfillNow = Date.now();
  for (const row of existingApprovedHumans) {
    ensureEchoBotDmForUser(row.uid, backfillNow);
  }
}

export function hasAnyUsers(): boolean {
  const row = stmtCountHumanUsers.get() as { count: number };
  return row.count > 0;
}

export const registerUserTransaction = db.transaction(
  (params: {
    email: string;
    userId: string;
    displayName: string;
    passwordHash: string;
  }): { user: UserSelf; isFirstUser: boolean } => {
    const existingEmail = stmtFindUserByEmail.get(params.email) as UserRow | undefined;
    if (existingEmail) {
      throw Object.assign(new Error('An account with that email already exists.'), {
        statusCode: 409,
      });
    }

    const existingId = stmtFindReservedUserId.get(params.userId) as { uid: string } | undefined;
    if (existingId || params.userId === ECHO_BOT_USER_ID) {
      throw Object.assign(new Error('That user ID is taken.'), { statusCode: 409 });
    }

    const adminMeta = stmtGetMeta.get('admin_uid') as { value: string } | undefined;
    const isFirstUser = !adminMeta && !hasAnyUsers();
    const uid = generateId('usr');
    const now = Date.now();

    stmtInsertUser.run(
      uid,
      params.email,
      params.userId,
      params.displayName,
      params.passwordHash,
      1,
      isFirstUser ? 1 : 0,
      0,
      DEFAULT_AUTO_REPLY_MESSAGE,
      now,
      now,
    );
    stmtInsertUserId.run(params.userId, uid);

    if (isFirstUser) {
      stmtSetMeta.run('admin_uid', uid);
    }
    ensureEchoBotDmForUser(uid, now);

    const row = stmtFindUserByUid.get(uid) as UserRow;
    return { user: mapUserSelf(row), isFirstUser };
  },
);

export function findUserRowByEmail(email: string): UserRow | undefined {
  return stmtFindUserByEmail.get(email) as UserRow | undefined;
}

export function findUserRowByGoogleSub(googleSub: string): UserRow | undefined {
  return stmtFindUserByGoogleSub.get(googleSub) as UserRow | undefined;
}

export function findUserRowByUid(uid: string): UserRow | undefined {
  return stmtFindUserByUid.get(uid) as UserRow | undefined;
}

export function findUserRowByUserId(userId: string): UserRow | undefined {
  return stmtFindUserByUserId.get(userId) as UserRow | undefined;
}

export function suggestAvailableUserId(email: string, displayName: string): string {
  const emailLocal = email.split('@')[0] ?? '';
  const baseRaw = (emailLocal || displayName || 'member')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const base = (baseRaw.length >= 3 ? baseRaw : `${baseRaw || 'user'}_chat`).slice(0, 16);
  const candidates = [base];
  for (let i = 1; i <= 50; i += 1) {
    const suffix = String(i);
    candidates.push(`${base.slice(0, 20 - suffix.length)}${suffix}`);
  }
  for (const candidate of candidates) {
    if (candidate === ECHO_BOT_USER_ID) continue;
    if (!stmtFindReservedUserId.get(candidate)) {
      return candidate;
    }
  }
  return `user_${Date.now().toString(36).slice(-6)}`;
}

export const linkOrLoginGoogleUserTransaction = db.transaction(
  (params: { googleSub: string; email: string }): { user: UserSelf; linked: boolean } | null => {
    const now = Date.now();
    const bySub = stmtFindUserByGoogleSub.get(params.googleSub) as UserRow | undefined;
    if (bySub) {
      stmtUpdateLastSeen.run(now, bySub.uid);
      return { user: mapUserSelf({ ...bySub, last_seen_at: now }), linked: false };
    }

    const byEmail = stmtFindUserByEmail.get(params.email) as UserRow | undefined;
    if (!byEmail || byEmail.is_bot === 1) {
      return null;
    }
    if (byEmail.google_sub && byEmail.google_sub !== params.googleSub) {
      throw Object.assign(
        new Error('This email is already linked to a different Google account.'),
        { statusCode: 409 },
      );
    }
    stmtSetUserGoogleSub.run(params.googleSub, byEmail.uid, params.googleSub);
    stmtUpdateLastSeen.run(now, byEmail.uid);
    const updated = stmtFindUserByUid.get(byEmail.uid) as UserRow;
    return { user: mapUserSelf(updated), linked: true };
  },
);

export const registerGoogleUserTransaction = db.transaction(
  (params: {
    email: string;
    googleSub: string;
    userId: string;
    displayName: string;
  }): { user: UserSelf; isFirstUser: boolean } => {
    const existingSub = stmtFindUserByGoogleSub.get(params.googleSub) as UserRow | undefined;
    if (existingSub) {
      return { user: mapUserSelf(existingSub), isFirstUser: false };
    }

    const existingEmail = stmtFindUserByEmail.get(params.email) as UserRow | undefined;
    if (existingEmail) {
      throw Object.assign(new Error('An account with that email already exists.'), {
        statusCode: 409,
      });
    }

    const existingId = stmtFindReservedUserId.get(params.userId) as { uid: string } | undefined;
    if (existingId || params.userId === ECHO_BOT_USER_ID) {
      throw Object.assign(new Error('That user ID is taken.'), { statusCode: 409 });
    }

    const adminMeta = stmtGetMeta.get('admin_uid') as { value: string } | undefined;
    const isFirstUser = !adminMeta && !hasAnyUsers();
    const uid = generateId('usr');
    const now = Date.now();

    stmtInsertUser.run(
      uid,
      params.email,
      params.userId,
      params.displayName,
      '!google-oauth-only!',
      1,
      isFirstUser ? 1 : 0,
      0,
      DEFAULT_AUTO_REPLY_MESSAGE,
      now,
      now,
    );
    stmtSetUserGoogleSub.run(params.googleSub, uid, params.googleSub);
    stmtInsertUserId.run(params.userId, uid);

    if (isFirstUser) {
      stmtSetMeta.run('admin_uid', uid);
    }
    ensureEchoBotDmForUser(uid, now);

    const row = stmtFindUserByUid.get(uid) as UserRow;
    return { user: mapUserSelf(row), isFirstUser };
  },
);

export function touchUserLastSeen(uid: string, timestamp: number): void {
  stmtUpdateLastSeen.run(timestamp, uid);
}

export function getAutoReplySettings(uid: string): AutoReplySettings {
  const row = stmtFindUserByUid.get(uid) as UserRow | undefined;
  if (!row) {
    throw Object.assign(new Error('User not found.'), { statusCode: 404 });
  }
  return {
    enabled: row.auto_reply_enabled === 1,
    message: row.auto_reply_message || DEFAULT_AUTO_REPLY_MESSAGE,
    cooldownSec: row.auto_reply_cooldown_sec ?? 300,
  };
}

export function updateAutoReplySettings(
  uid: string,
  settings: AutoReplySettings,
): AutoReplySettings {
  stmtUpdateAutoReply.run(
    settings.enabled ? 1 : 0,
    settings.message,
    settings.cooldownSec,
    uid,
  );
  return getAutoReplySettings(uid);
}

const stmtGetAutoReplyLog = db.prepare(
  'SELECT last_sent_at FROM auto_reply_log WHERE conversation_id = ? AND responder_uid = ?',
);
const stmtUpsertAutoReplyLog = db.prepare(`
  INSERT OR REPLACE INTO auto_reply_log (conversation_id, responder_uid, last_sent_at)
  VALUES (?, ?, ?)
`);
const stmtClearAutoReplyLogForUser = db.prepare(
  'DELETE FROM auto_reply_log WHERE responder_uid = ?',
);

export function clearAutoReplyCooldownsForUser(uid: string): void {
  stmtClearAutoReplyLogForUser.run(uid);
}

export function shouldSendAutoReply(
  conversationId: string,
  responderUid: string,
  cooldownSec: number,
  now: number,
): boolean {
  if (cooldownSec <= 0) return true;
  const row = stmtGetAutoReplyLog.get(conversationId, responderUid) as
    | { last_sent_at: number }
    | undefined;
  if (!row) return true;
  return now - row.last_sent_at >= cooldownSec * 1000;
}

export function recordAutoReplySent(
  conversationId: string,
  responderUid: string,
  now: number,
): void {
  stmtUpsertAutoReplyLog.run(conversationId, responderUid, now);
}

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const stmtInsertSession = db.prepare(`
  INSERT INTO sessions (token_hash, uid, created_at, expires_at)
  VALUES (?, ?, ?, ?)
`);
const stmtFindSession = db.prepare(`
  SELECT s.token_hash, s.uid, s.expires_at, u.*
  FROM sessions s
  JOIN users u ON u.uid = s.uid
  WHERE s.token_hash = ? AND u.is_bot = 0
`);
const stmtDeleteSession = db.prepare('DELETE FROM sessions WHERE token_hash = ?');
const stmtDeleteExpiredSessions = db.prepare('DELETE FROM sessions WHERE expires_at <= ?');

export function createSession(tokenHash: string, uid: string): void {
  const now = Date.now();
  stmtInsertSession.run(tokenHash, uid, now, now + SESSION_TTL_MS);
}

export function resolveSessionUser(tokenHash: string): UserSelf | null {
  const row = stmtFindSession.get(tokenHash) as (UserRow & { expires_at: number }) | undefined;
  if (!row) return null;
  if (row.expires_at <= Date.now()) {
    stmtDeleteSession.run(tokenHash);
    return null;
  }
  return mapUserSelf(row);
}

export function revokeSession(tokenHash: string): void {
  stmtDeleteSession.run(tokenHash);
}

export function pruneExpiredSessions(): void {
  stmtDeleteExpiredSessions.run(Date.now());
}

const stmtListApprovedUsers = db.prepare(`
  SELECT uid, user_id, display_name, bio, avatar_file, wallpaper, is_admin, is_bot, last_seen_at, pref_last_seen, pref_about
  FROM users
  WHERE approved = 1
  ORDER BY is_bot DESC, is_admin DESC, user_id ASC
`);
const stmtHasSharedConversation = db.prepare(`
  SELECT 1 AS ok
  FROM conversation_members cm1
  JOIN conversation_members cm2 ON cm2.conversation_id = cm1.conversation_id
  WHERE cm1.uid = ? AND cm2.uid = ?
  LIMIT 1
`);
const stmtListSharedContactUids = db.prepare(`
  SELECT DISTINCT cm2.uid AS uid
  FROM conversation_members cm1
  JOIN conversation_members cm2 ON cm2.conversation_id = cm1.conversation_id
  WHERE cm1.uid = ? AND cm2.uid != ?
`);
const stmtListBlockedUserDetails = db.prepare(`
  SELECT u.uid, u.user_id, u.display_name, ub.created_at AS blocked_at
  FROM user_blocks ub
  JOIN users u ON u.uid = ub.blocked_uid
  WHERE ub.blocker_uid = ?
  ORDER BY ub.created_at DESC
`);

const stmtListAllUsersForAdmin = db.prepare(`
  SELECT uid, email, user_id, display_name, approved, is_admin, pending_reset_requested_at, created_at, last_seen_at
  FROM users
  WHERE is_bot = 0
  ORDER BY (pending_reset_requested_at IS NOT NULL) DESC, approved ASC, created_at DESC
`);

const stmtCountApprovedAdmins = db.prepare(`
  SELECT COUNT(*) AS count FROM users WHERE approved = 1 AND is_admin = 1 AND is_bot = 0
`);

const stmtApproveUser = db.prepare('UPDATE users SET approved = 1 WHERE uid = ? AND is_bot = 0');
const stmtRevokeUser = db.prepare(
  'UPDATE users SET approved = 0, is_admin = 0 WHERE uid = ? AND is_bot = 0',
);
const stmtSetUserAdmin = db.prepare('UPDATE users SET is_admin = ? WHERE uid = ? AND is_bot = 0');
const stmtDeleteUser = db.prepare('DELETE FROM users WHERE uid = ? AND is_bot = 0');
const stmtDeleteUserSessions = db.prepare('DELETE FROM sessions WHERE uid = ?');

const stmtGetBlocksByBlocker = db.prepare(
  'SELECT blocked_uid FROM user_blocks WHERE blocker_uid = ?',
);
const stmtGetBlocksTargeting = db.prepare(
  'SELECT blocker_uid FROM user_blocks WHERE blocked_uid = ?',
);
const stmtCheckBlockPair = db.prepare(
  'SELECT blocker_uid FROM user_blocks WHERE (blocker_uid = ? AND blocked_uid = ?) OR (blocker_uid = ? AND blocked_uid = ?)',
);
const stmtInsertBlock = db.prepare(
  'INSERT OR IGNORE INTO user_blocks (blocker_uid, blocked_uid, created_at) VALUES (?, ?, ?)',
);
const stmtDeleteBlock = db.prepare(
  'DELETE FROM user_blocks WHERE blocker_uid = ? AND blocked_uid = ?',
);
const stmtUpdateUserProfile = db.prepare(
  'UPDATE users SET display_name = ?, bio = ?, wallpaper = ? WHERE uid = ? AND is_bot = 0',
);
const stmtUpdateUserWallpaper = db.prepare(
  'UPDATE users SET wallpaper = ? WHERE uid = ? AND is_bot = 0',
);
const stmtUpdateUserAvatar = db.prepare(
  'UPDATE users SET avatar_file = ? WHERE uid = ? AND is_bot = 0',
);
const stmtUpdateBotAvatar = db.prepare(
  'UPDATE users SET avatar_file = ? WHERE uid = ? AND is_bot = 1',
);
const stmtCountMutualGroups = db.prepare(`
  SELECT COUNT(*) AS count
  FROM conversations c
  JOIN conversation_members cm1 ON cm1.conversation_id = c.id AND cm1.uid = ?
  JOIN conversation_members cm2 ON cm2.conversation_id = c.id AND cm2.uid = ?
  WHERE c.type IN ('channel', 'group')
`);

export function getBlockStatusBetween(
  viewerUid: string,
  targetUid: string,
): { blockedByMe: boolean; blockedMe: boolean } {
  if (viewerUid === targetUid) return { blockedByMe: false, blockedMe: false };
  const rows = stmtCheckBlockPair.all(viewerUid, targetUid, targetUid, viewerUid) as Array<{
    blocker_uid: string;
  }>;
  let blockedByMe = false;
  let blockedMe = false;
  for (const r of rows) {
    if (r.blocker_uid === viewerUid) blockedByMe = true;
    if (r.blocker_uid === targetUid) blockedMe = true;
  }
  return { blockedByMe, blockedMe };
}

export function listBlockedUids(viewerUid: string): string[] {
  const rows = stmtGetBlocksByBlocker.all(viewerUid) as Array<{ blocked_uid: string }>;
  return rows.map((r) => r.blocked_uid);
}

export function blockUser(blockerUid: string, targetUid: string): void {
  if (blockerUid === targetUid) {
    throw Object.assign(new Error('You cannot block yourself.'), { statusCode: 400 });
  }
  const target = stmtFindUserByUid.get(targetUid) as UserRow | undefined;
  if (!target) {
    throw Object.assign(new Error('User not found.'), { statusCode: 404 });
  }
  if (target.is_bot === 1) {
    throw Object.assign(new Error('You cannot block the system AI assistant.'), { statusCode: 400 });
  }
  stmtInsertBlock.run(blockerUid, targetUid, Date.now());
}

export function unblockUser(blockerUid: string, targetUid: string): void {
  stmtDeleteBlock.run(blockerUid, targetUid);
}

export function updateUserProfile(
  uid: string,
  params: { displayName?: string; bio?: string; wallpaper?: string },
): UserSelf {
  const existing = stmtFindUserByUid.get(uid) as UserRow | undefined;
  if (!existing || existing.is_bot === 1) {
    throw Object.assign(new Error('User not found.'), { statusCode: 404 });
  }
  const nextDisplay = params.displayName !== undefined ? params.displayName : existing.display_name;
  const nextBio = params.bio !== undefined ? params.bio : existing.bio ?? '';
  const nextWallpaper =
    params.wallpaper !== undefined ? params.wallpaper : existing.wallpaper || 'default';
  stmtUpdateUserProfile.run(nextDisplay, nextBio, nextWallpaper, uid);
  return mapUserSelf(stmtFindUserByUid.get(uid) as UserRow);
}

export function setUserWallpaper(uid: string, wallpaper: string): { user: UserSelf; previousWallpaper: string } {
  const existing = stmtFindUserByUid.get(uid) as UserRow | undefined;
  if (!existing || existing.is_bot === 1) {
    throw Object.assign(new Error('User not found.'), { statusCode: 404 });
  }
  const previousWallpaper = existing.wallpaper || 'default';
  stmtUpdateUserWallpaper.run(wallpaper, uid);
  return { user: mapUserSelf(stmtFindUserByUid.get(uid) as UserRow), previousWallpaper };
}

export function setUserAvatar(
  uid: string,
  avatarFile: string | null,
): { user: UserSelf; previousAvatar: string | null } {
  const existing = stmtFindUserByUid.get(uid) as UserRow | undefined;
  if (!existing || existing.is_bot === 1) {
    throw Object.assign(new Error('User not found.'), { statusCode: 404 });
  }
  const previousAvatar = existing.avatar_file ?? null;
  stmtUpdateUserAvatar.run(avatarFile, uid);
  return { user: mapUserSelf(stmtFindUserByUid.get(uid) as UserRow), previousAvatar };
}

export function setBotAvatar(
  avatarFile: string | null,
): { user: UserSelf; previousAvatar: string | null } {
  ensureEchoBot();
  const existing = stmtFindUserByUid.get(ECHO_BOT_UID) as UserRow | undefined;
  if (!existing) {
    throw Object.assign(new Error('AI bot account not found.'), { statusCode: 404 });
  }
  const previousAvatar = existing.avatar_file ?? null;
  stmtUpdateBotAvatar.run(avatarFile, ECHO_BOT_UID);
  return { user: mapUserSelf(stmtFindUserByUid.get(ECHO_BOT_UID) as UserRow), previousAvatar };
}

export function listBlockedUsers(viewerUid: string): BlockedUserRecord[] {
  const rows = stmtListBlockedUserDetails.all(viewerUid) as Array<{
    uid: string;
    user_id: string;
    display_name: string;
    blocked_at: number;
  }>;
  return rows.map((r) => ({
    uid: r.uid,
    userId: r.user_id,
    displayName: r.display_name,
    blockedAt: r.blocked_at,
  }));
}

export function canViewerSeePrivacyField(
  ownerUid: string,
  viewerUid: string | undefined,
  visibility: PrivacyVisibility,
  sharedContacts?: Set<string> | null,
): boolean {
  if (!viewerUid) return visibility === 'everyone';
  if (ownerUid === viewerUid) return true;
  if (visibility === 'everyone') return true;
  if (visibility === 'nobody') return false;
  if (sharedContacts) return sharedContacts.has(ownerUid);
  return Boolean(stmtHasSharedConversation.get(viewerUid, ownerUid));
}

export function updateUserPreferences(
  uid: string,
  partial: Partial<UserPreferences>,
): UserSelf {
  const existing = stmtFindUserByUid.get(uid) as UserRow | undefined;
  if (!existing || existing.is_bot === 1) {
    throw Object.assign(new Error('User not found.'), { statusCode: 404 });
  }
  const curr = extractUserPreferences(existing);
  const next: UserPreferences = {
    lastSeenVisibility: partial.lastSeenVisibility ?? curr.lastSeenVisibility,
    aboutVisibility: partial.aboutVisibility ?? curr.aboutVisibility,
    statusVisibility: partial.statusVisibility ?? curr.statusVisibility,
    readReceipts: partial.readReceipts ?? curr.readReceipts,
    enterToSend: partial.enterToSend ?? curr.enterToSend,
    fontSize: partial.fontSize ?? curr.fontSize,
    autoDownloadMedia: partial.autoDownloadMedia ?? curr.autoDownloadMedia,
    notifyMessages: partial.notifyMessages ?? curr.notifyMessages,
    notifyGroups: partial.notifyGroups ?? curr.notifyGroups,
    notifyCalls: partial.notifyCalls ?? curr.notifyCalls,
    notifySound: partial.notifySound ?? curr.notifySound,
    notifyPreviews: partial.notifyPreviews ?? curr.notifyPreviews,
  };
  stmtUpdateUserPreferences.run(
    next.lastSeenVisibility,
    next.aboutVisibility,
    next.statusVisibility,
    next.readReceipts ? 1 : 0,
    next.enterToSend ? 1 : 0,
    next.fontSize,
    next.autoDownloadMedia ? 1 : 0,
    next.notifyMessages ? 1 : 0,
    next.notifyGroups ? 1 : 0,
    next.notifyCalls ? 1 : 0,
    next.notifySound ? 1 : 0,
    next.notifyPreviews ? 1 : 0,
    uid,
  );
  return mapUserSelf(stmtFindUserByUid.get(uid) as UserRow);
}

export function getUserProfileDetail(
  viewerUid: string,
  targetUidOrHandle: string,
  onlineUids: Set<string>,
): UserProfileDetail | null {
  const byUid = stmtFindUserByUid.get(targetUidOrHandle) as UserRow | undefined;
  const row =
    byUid ?? (stmtFindUserByUserId.get(targetUidOrHandle.toLowerCase()) as UserRow | undefined);
  if (!row || row.approved !== 1) return null;
  const mutual =
    viewerUid === row.uid
      ? 0
      : (stmtCountMutualGroups.get(viewerUid, row.uid) as { count: number }).count;
  const blocks = getBlockStatusBetween(viewerUid, row.uid);
  const isBlocked = blocks.blockedByMe || blocks.blockedMe;
  const prefs = extractUserPreferences(row);
  const isBot = row.is_bot === 1;
  const showPresence =
    isBot ||
    (!isBlocked && canViewerSeePrivacyField(row.uid, viewerUid, prefs.lastSeenVisibility));
  const showAbout =
    isBot || (!isBlocked && canViewerSeePrivacyField(row.uid, viewerUid, prefs.aboutVisibility));
  return {
    uid: row.uid,
    userId: row.user_id,
    displayName: row.display_name,
    bio: showAbout ? row.bio ?? '' : '',
    avatarFile: row.avatar_file ?? null,
    wallpaper: row.wallpaper || 'default',
    isAdmin: row.is_admin === 1,
    isBot,
    online: isBot || (showPresence && onlineUids.has(row.uid)),
    createdAt: row.created_at,
    lastSeenAt: showPresence ? row.last_seen_at : 0,
    mutualGroupsCount: mutual,
    blockedByMe: blocks.blockedByMe,
    blockedMe: blocks.blockedMe,
  };
}

export function listApprovedUsers(
  onlineUids: Set<string>,
  viewerUid?: string,
): DirectoryUser[] {
  const blockedByMeSet = viewerUid
    ? new Set(
        (stmtGetBlocksByBlocker.all(viewerUid) as Array<{ blocked_uid: string }>).map(
          (r) => r.blocked_uid,
        ),
      )
    : null;
  const blockedMeSet = viewerUid
    ? new Set(
        (stmtGetBlocksTargeting.all(viewerUid) as Array<{ blocker_uid: string }>).map(
          (r) => r.blocker_uid,
        ),
      )
    : null;
  const sharedContacts = viewerUid
    ? new Set(
        (stmtListSharedContactUids.all(viewerUid, viewerUid) as Array<{ uid: string }>).map(
          (r) => r.uid,
        ),
      )
    : null;
  const rows = stmtListApprovedUsers.all() as Array<{
    uid: string;
    user_id: string;
    display_name: string;
    bio: string;
    avatar_file?: string | null;
    wallpaper: string;
    is_admin: number;
    is_bot: number;
    last_seen_at: number;
    pref_last_seen?: string | null;
    pref_about?: string | null;
  }>;
  return rows.map((r) => {
    const blockedByMe = blockedByMeSet ? blockedByMeSet.has(r.uid) : false;
    const blockedMe = blockedMeSet ? blockedMeSet.has(r.uid) : false;
    const isBot = r.is_bot === 1;
    const isBlocked = blockedByMe || blockedMe;
    const showPresence =
      isBot ||
      (!isBlocked &&
        canViewerSeePrivacyField(
          r.uid,
          viewerUid,
          normalizeVisibility(r.pref_last_seen),
          sharedContacts,
        ));
    const showAbout =
      isBot ||
      (!isBlocked &&
        canViewerSeePrivacyField(
          r.uid,
          viewerUid,
          normalizeVisibility(r.pref_about),
          sharedContacts,
        ));
    return {
      uid: r.uid,
      userId: r.user_id,
      displayName: r.display_name,
      bio: showAbout ? r.bio ?? '' : '',
      avatarFile: r.avatar_file ?? null,
      wallpaper: r.wallpaper || 'default',
      isAdmin: r.is_admin === 1,
      isBot,
      online: isBot || (showPresence && onlineUids.has(r.uid)),
      lastSeenAt: showPresence ? r.last_seen_at : 0,
      blockedByMe,
      blockedMe,
    };
  });
}

const stmtInsertReport = db.prepare(`
  INSERT INTO user_reports (
    id, reporter_uid, reported_uid, conversation_id, message_id, reason, details, status, created_at
  )
  VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?)
`);

const stmtListReports = db.prepare(`
  SELECT
    r.id,
    r.reporter_uid,
    rep.user_id AS reporter_user_id,
    rep.display_name AS reporter_display_name,
    r.reported_uid,
    tgt.user_id AS reported_user_id,
    tgt.display_name AS reported_display_name,
    r.conversation_id,
    r.message_id,
    r.reason,
    r.details,
    r.status,
    r.created_at,
    r.reviewed_at,
    rev.user_id AS reviewed_by_user_id
  FROM user_reports r
  JOIN users rep ON rep.uid = r.reporter_uid
  JOIN users tgt ON tgt.uid = r.reported_uid
  LEFT JOIN users rev ON rev.uid = r.reviewed_by
  ORDER BY (r.status = 'open') DESC, r.created_at DESC
  LIMIT 200
`);

const stmtUpdateReportStatus = db.prepare(
  'UPDATE user_reports SET status = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ?',
);

export function createUserReport(params: {
  reporterUid: string;
  reportedUid: string;
  conversationId: string | null;
  messageId: string | null;
  reason: string;
  details: string;
}): { id: string; createdAt: number } {
  if (params.reporterUid === params.reportedUid) {
    throw Object.assign(new Error('You cannot report your own account.'), { statusCode: 400 });
  }
  const target = stmtFindUserByUid.get(params.reportedUid) as UserRow | undefined;
  if (!target) {
    throw Object.assign(new Error('Reported user not found.'), { statusCode: 404 });
  }
  const id = generateId('rpt');
  const now = Date.now();
  stmtInsertReport.run(
    id,
    params.reporterUid,
    params.reportedUid,
    params.conversationId,
    params.messageId,
    params.reason,
    params.details,
    now,
  );
  return { id, createdAt: now };
}

export function listUserReportsForAdmin(): UserReportRecord[] {
  const rows = stmtListReports.all() as Array<{
    id: string;
    reporter_uid: string;
    reporter_user_id: string;
    reporter_display_name: string;
    reported_uid: string;
    reported_user_id: string;
    reported_display_name: string;
    conversation_id: string | null;
    message_id: string | null;
    reason: string;
    details: string;
    status: 'open' | 'reviewed' | 'dismissed';
    created_at: number;
    reviewed_at: number | null;
    reviewed_by_user_id: string | null;
  }>;
  return rows.map((r) => ({
    id: r.id,
    reporterUid: r.reporter_uid,
    reporterUserId: r.reporter_user_id,
    reporterDisplayName: r.reporter_display_name,
    reportedUid: r.reported_uid,
    reportedUserId: r.reported_user_id,
    reportedDisplayName: r.reported_display_name,
    conversationId: r.conversation_id,
    messageId: r.message_id,
    reason: r.reason,
    details: r.details,
    status: r.status,
    createdAt: r.created_at,
    reviewedAt: r.reviewed_at,
    reviewedByUserId: r.reviewed_by_user_id,
  }));
}

export function updateUserReportStatus(
  reportId: string,
  status: 'reviewed' | 'dismissed',
  adminUid: string,
): void {
  const res = stmtUpdateReportStatus.run(status, Date.now(), adminUid, reportId);
  if (res.changes === 0) {
    throw Object.assign(new Error('Report not found.'), { statusCode: 404 });
  }
}

export function isCustomWallpaperReferenced(wallpaperKey: string): boolean {
  const uCount = (
    db.prepare('SELECT COUNT(*) AS count FROM users WHERE wallpaper = ?').get(wallpaperKey) as {
      count: number;
    }
  ).count;
  if (uCount > 0) return true;
  const cCount = (
    db
      .prepare('SELECT COUNT(*) AS count FROM conversations WHERE wallpaper = ?')
      .get(wallpaperKey) as { count: number }
  ).count;
  return cCount > 0;
}

export function listAllUsersForAdmin(onlineUids: Set<string>): AdminUserRecord[] {
  const rows = stmtListAllUsersForAdmin.all() as Array<{
    uid: string;
    email: string;
    user_id: string;
    display_name: string;
    approved: number;
    is_admin: number;
    pending_reset_requested_at: number | null;
    created_at: number;
    last_seen_at: number;
  }>;
  return rows.map((r) => ({
    uid: r.uid,
    email: r.email,
    userId: r.user_id,
    displayName: r.display_name,
    approved: r.approved === 1,
    isAdmin: r.is_admin === 1,
    online: onlineUids.has(r.uid),
    pendingResetRequestedAt: r.pending_reset_requested_at ?? null,
    createdAt: r.created_at,
    lastSeenAt: r.last_seen_at,
  }));
}

// ---------- Password Reset & Recovery Key helpers ----------

const MAX_RESET_ATTEMPTS = 5;

const stmtMarkResetRequested = db.prepare(
  'UPDATE users SET pending_reset_requested_at = ? WHERE uid = ? AND is_bot = 0',
);
const stmtInvalidateUnusedResetTokens = db.prepare(
  'UPDATE password_reset_tokens SET used_at = ? WHERE uid = ? AND used_at IS NULL',
);
const stmtInsertResetToken = db.prepare(`
  INSERT INTO password_reset_tokens (id, uid, code_hash, issued_by, attempts, created_at, expires_at, used_at)
  VALUES (?, ?, ?, ?, 0, ?, ?, NULL)
`);
const stmtGetLatestActiveResetToken = db.prepare(`
  SELECT id, uid, code_hash, attempts, expires_at
  FROM password_reset_tokens
  WHERE uid = ? AND used_at IS NULL
  ORDER BY created_at DESC
  LIMIT 1
`);
const stmtIncrementResetAttempts = db.prepare(
  'UPDATE password_reset_tokens SET attempts = attempts + 1 WHERE id = ?',
);
const stmtMarkResetTokenUsed = db.prepare(
  'UPDATE password_reset_tokens SET used_at = ? WHERE id = ?',
);
const stmtPruneExpiredResetTokens = db.prepare(
  'DELETE FROM password_reset_tokens WHERE expires_at <= ? OR used_at IS NOT NULL AND used_at <= ?',
);
const stmtUpdateUserPassword = db.prepare(
  'UPDATE users SET password_hash = ?, pending_reset_requested_at = NULL WHERE uid = ? AND is_bot = 0',
);
const stmtDeleteOtherUserSessions = db.prepare(
  'DELETE FROM sessions WHERE uid = ? AND token_hash != ?',
);
const stmtSetRecoveryKeyHash = db.prepare(
  'UPDATE users SET recovery_key_hash = ? WHERE uid = ? AND is_bot = 0',
);

export function pruneExpiredResetTokens(): void {
  const now = Date.now();
  stmtPruneExpiredResetTokens.run(now - 60 * 60 * 1000, now - 24 * 60 * 60 * 1000);
}

export function flagPendingPasswordReset(uid: string): void {
  stmtMarkResetRequested.run(Date.now(), uid);
}

export function clearPendingPasswordReset(uid: string): void {
  stmtMarkResetRequested.run(null, uid);
}

export const issuePasswordResetTokenTransaction = db.transaction(
  (uid: string, codeHash: string, issuedBy: string, ttlMs: number): { expiresAt: number } => {
    const target = stmtFindUserByUid.get(uid) as UserRow | undefined;
    if (!target || target.is_bot === 1) {
      throw Object.assign(new Error('User not found.'), { statusCode: 404 });
    }
    const now = Date.now();
    const expiresAt = now + ttlMs;
    stmtInvalidateUnusedResetTokens.run(now, uid);
    stmtInsertResetToken.run(generateId('rst'), uid, codeHash, issuedBy, now, expiresAt);
    stmtMarkResetRequested.run(null, uid);
    return { expiresAt };
  },
);

export const verifyPasswordResetCodeTransaction = db.transaction(
  (email: string, codeHash: string): boolean => {
    const user = stmtFindUserByEmail.get(email) as UserRow | undefined;
    if (!user || user.is_bot === 1) return false;
    const token = stmtGetLatestActiveResetToken.get(user.uid) as
      | { id: string; uid: string; code_hash: string; attempts: number; expires_at: number }
      | undefined;
    const now = Date.now();
    if (!token || token.expires_at <= now || token.attempts >= MAX_RESET_ATTEMPTS) {
      return false;
    }
    if (!safeHashEqual(token.code_hash, codeHash)) {
      stmtIncrementResetAttempts.run(token.id);
      if (token.attempts + 1 >= MAX_RESET_ATTEMPTS) {
        stmtMarkResetTokenUsed.run(now, token.id);
      }
      return false;
    }
    return true;
  },
);

export const confirmPasswordResetTransaction = db.transaction(
  (email: string, codeHash: string, newPasswordHash: string): { uid: string } => {
    const user = stmtFindUserByEmail.get(email) as UserRow | undefined;
    if (!user || user.is_bot === 1) {
      throw Object.assign(new Error('Invalid or expired verification code.'), { statusCode: 400 });
    }
    const token = stmtGetLatestActiveResetToken.get(user.uid) as
      | { id: string; uid: string; code_hash: string; attempts: number; expires_at: number }
      | undefined;
    const now = Date.now();
    if (!token || token.expires_at <= now || token.attempts >= MAX_RESET_ATTEMPTS) {
      throw Object.assign(new Error('Invalid or expired verification code.'), { statusCode: 400 });
    }
    if (!safeHashEqual(token.code_hash, codeHash)) {
      stmtIncrementResetAttempts.run(token.id);
      if (token.attempts + 1 >= MAX_RESET_ATTEMPTS) {
        stmtMarkResetTokenUsed.run(now, token.id);
      }
      throw Object.assign(new Error('Invalid or expired verification code.'), { statusCode: 400 });
    }
    stmtMarkResetTokenUsed.run(now, token.id);
    stmtInvalidateUnusedResetTokens.run(now, user.uid);
    stmtUpdateUserPassword.run(newPasswordHash, user.uid);
    stmtDeleteUserSessions.run(user.uid);
    return { uid: user.uid };
  },
);

export const resetPasswordWithRecoveryKeyTransaction = db.transaction(
  (email: string, keyHash: string, newPasswordHash: string): { uid: string } => {
    const user = stmtFindUserByEmail.get(email) as UserRow | undefined;
    if (!user || user.is_bot === 1 || !user.recovery_key_hash) {
      throw Object.assign(new Error('Invalid email or recovery key.'), { statusCode: 400 });
    }
    if (!safeHashEqual(user.recovery_key_hash, keyHash)) {
      throw Object.assign(new Error('Invalid email or recovery key.'), { statusCode: 400 });
    }
    const now = Date.now();
    // Single-use recovery key: clear upon consumption so it cannot be replayed
    stmtSetRecoveryKeyHash.run(null, user.uid);
    stmtInvalidateUnusedResetTokens.run(now, user.uid);
    stmtUpdateUserPassword.run(newPasswordHash, user.uid);
    stmtDeleteUserSessions.run(user.uid);
    return { uid: user.uid };
  },
);

export const resetPasswordWithVerifiedOwnerTransaction = db.transaction(
  (email: string, newPasswordHash: string): { uid: string } => {
    const user = stmtFindUserByEmail.get(email) as UserRow | undefined;
    if (!user || user.is_bot === 1) {
      throw Object.assign(new Error('Invalid email or recovery passcode.'), { statusCode: 400 });
    }
    const now = Date.now();
    stmtInvalidateUnusedResetTokens.run(now, user.uid);
    stmtUpdateUserPassword.run(newPasswordHash, user.uid);
    stmtDeleteUserSessions.run(user.uid);
    return { uid: user.uid };
  },
);

export function saveRecoveryKeyHash(uid: string, keyHash: string): void {
  stmtSetRecoveryKeyHash.run(keyHash, uid);
}

export const changePasswordTransaction = db.transaction(
  (uid: string, newPasswordHash: string, keepTokenHash: string): void => {
    const now = Date.now();
    stmtInvalidateUnusedResetTokens.run(now, uid);
    stmtUpdateUserPassword.run(newPasswordHash, uid);
    stmtDeleteOtherUserSessions.run(uid, keepTokenHash);
  },
);

export const approveUserTransaction = db.transaction((uid: string): UserSelf => {
  const target = stmtFindUserByUid.get(uid) as UserRow | undefined;
  if (!target || target.is_bot === 1) {
    throw Object.assign(new Error('User not found.'), { statusCode: 404 });
  }
  const now = Date.now();
  stmtApproveUser.run(uid);
  ensureEchoBotDmForUser(uid, now);
  const updated = stmtFindUserByUid.get(uid) as UserRow;
  return mapUserSelf(updated);
});

export const revokeUserTransaction = db.transaction((uid: string, actorUid: string): UserSelf => {
  if (uid === actorUid) {
    throw Object.assign(new Error('You cannot revoke your own access.'), { statusCode: 400 });
  }
  const target = stmtFindUserByUid.get(uid) as UserRow | undefined;
  if (!target || target.is_bot === 1) {
    throw Object.assign(new Error('User not found.'), { statusCode: 404 });
  }
  if (target.is_admin === 1 && target.approved === 1) {
    const adminCount = (stmtCountApprovedAdmins.get() as { count: number }).count;
    if (adminCount <= 1) {
      throw Object.assign(new Error('At least one approved admin is required.'), {
        statusCode: 400,
      });
    }
  }
  stmtRevokeUser.run(uid);
  const updated = stmtFindUserByUid.get(uid) as UserRow;
  return mapUserSelf(updated);
});

export const updateAdminRoleTransaction = db.transaction(
  (uid: string, isAdmin: boolean, actorUid: string): UserSelf => {
    const target = stmtFindUserByUid.get(uid) as UserRow | undefined;
    if (!target || target.is_bot === 1) {
      throw Object.assign(new Error('User not found.'), { statusCode: 404 });
    }
    if (target.approved !== 1) {
      throw Object.assign(new Error('Approve this account before changing admin status.'), {
        statusCode: 400,
      });
    }
    if (!isAdmin && target.is_admin === 1) {
      const adminCount = (stmtCountApprovedAdmins.get() as { count: number }).count;
      if (adminCount <= 1) {
        throw Object.assign(new Error('At least one approved admin is required.'), {
          statusCode: 400,
        });
      }
      if (uid === actorUid && adminCount <= 1) {
        throw Object.assign(new Error('You cannot remove the last admin.'), { statusCode: 400 });
      }
    }
    stmtSetUserAdmin.run(isAdmin ? 1 : 0, uid);
    const updated = stmtFindUserByUid.get(uid) as UserRow;
    return mapUserSelf(updated);
  },
);

export const deleteUserTransaction = db.transaction((uid: string, actorUid: string): void => {
  if (uid === actorUid) {
    throw Object.assign(new Error('You cannot remove your own account here.'), { statusCode: 400 });
  }
  const target = stmtFindUserByUid.get(uid) as UserRow | undefined;
  if (!target || target.is_bot === 1) {
    throw Object.assign(new Error('User not found.'), { statusCode: 404 });
  }
  if (target.is_admin === 1 && target.approved === 1) {
    const adminCount = (stmtCountApprovedAdmins.get() as { count: number }).count;
    if (adminCount <= 1) {
      throw Object.assign(new Error('At least one approved admin is required.'), {
        statusCode: 400,
      });
    }
  }
  stmtDeleteUserSessions.run(uid);
  stmtDeleteUser.run(uid);
});

const stmtGetConversationById = db.prepare(
  'SELECT id, type, name, topic, avatar_file, wallpaper, created_by, is_default, bot_moderation_enabled, bot_chat_enabled, bot_prompt, bot_voice_enabled, bot_voice_name, restricted_keywords, invite_code, invite_updated_at, max_members, member_count, created_at, updated_at FROM conversations WHERE id = ?',
);
const stmtGetConversationByInviteCode = db.prepare(
  'SELECT id, type, name, topic, avatar_file, wallpaper, created_by, is_default, bot_moderation_enabled, bot_chat_enabled, bot_prompt, bot_voice_enabled, bot_voice_name, restricted_keywords, invite_code, invite_updated_at, max_members, member_count, created_at, updated_at FROM conversations WHERE invite_code = ?',
);
const stmtIsMember = db.prepare(
  'SELECT 1 AS ok FROM conversation_members WHERE conversation_id = ? AND uid = ?',
);
const stmtGetMemberUids = db.prepare(
  'SELECT uid FROM conversation_members WHERE conversation_id = ?',
);
const stmtRemoveMember = db.prepare(
  'DELETE FROM conversation_members WHERE conversation_id = ? AND uid = ?',
);
const stmtGetConversationMembers = db.prepare(`
  SELECT u.uid, u.user_id, u.display_name, u.bio, u.avatar_file, u.wallpaper, u.is_admin, u.is_bot, u.last_seen_at, cm.joined_at, cm.role
  FROM conversation_members cm
  JOIN users u ON u.uid = cm.uid
  WHERE cm.conversation_id = ? AND u.approved = 1
  ORDER BY u.is_bot DESC, CASE WHEN cm.role = 'admin' THEN 1 ELSE 0 END DESC, u.is_admin DESC, u.user_id ASC
  LIMIT 200
`);
const stmtGetConversationMembersPage = db.prepare(`
  SELECT u.uid, u.user_id, u.display_name, u.bio, u.avatar_file, u.wallpaper, u.is_admin, u.is_bot, u.last_seen_at, cm.joined_at, cm.role
  FROM conversation_members cm
  JOIN users u ON u.uid = cm.uid
  WHERE cm.conversation_id = ? AND u.approved = 1
  ORDER BY u.is_bot DESC, CASE WHEN cm.role = 'admin' THEN 1 ELSE 0 END DESC, u.is_admin DESC, u.user_id ASC
  LIMIT ? OFFSET ?
`);
const stmtSearchConversationMembersPage = db.prepare(`
  SELECT u.uid, u.user_id, u.display_name, u.bio, u.avatar_file, u.wallpaper, u.is_admin, u.is_bot, u.last_seen_at, cm.joined_at, cm.role
  FROM conversation_members cm
  JOIN users u ON u.uid = cm.uid
  WHERE cm.conversation_id = ? AND u.approved = 1
    AND (LOWER(u.user_id) LIKE ? ESCAPE '\\' OR LOWER(u.display_name) LIKE ? ESCAPE '\\')
  ORDER BY u.is_bot DESC, CASE WHEN cm.role = 'admin' THEN 1 ELSE 0 END DESC, u.is_admin DESC, u.user_id ASC
  LIMIT ? OFFSET ?
`);
const stmtCountSearchConversationMembers = db.prepare(`
  SELECT COUNT(*) AS count
  FROM conversation_members cm
  JOIN users u ON u.uid = cm.uid
  WHERE cm.conversation_id = ? AND u.approved = 1
    AND (LOWER(u.user_id) LIKE ? ESCAPE '\\' OR LOWER(u.display_name) LIKE ? ESCAPE '\\')
`);
const stmtGetUserConversations = db.prepare(`
  SELECT
    c.id,
    c.type,
    c.name,
    c.topic,
    c.avatar_file,
    c.wallpaper,
    c.created_by,
    c.is_default,
    c.bot_moderation_enabled,
    c.bot_chat_enabled,
    c.bot_prompt,
    c.bot_voice_enabled,
    c.bot_voice_name,
    c.restricted_keywords,
    c.max_members,
    c.member_count,
    c.created_at,
    c.updated_at,
    cm.last_read_at,
    EXISTS(SELECT 1 FROM conversation_members cm3 WHERE cm3.conversation_id = c.id AND cm3.uid = '${ECHO_BOT_UID}') AS has_bot,
    (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id AND m.created_at > cm.last_read_at AND m.sender_uid != cm.uid) AS unread_count
  FROM conversations c
  JOIN conversation_members cm ON cm.conversation_id = c.id
  WHERE cm.uid = ?
  ORDER BY c.updated_at DESC
`);
const stmtGetLastMessage = db.prepare(`
  SELECT m.id, m.message_type, m.body, m.audio_duration_ms, m.view_once, m.is_auto_reply, m.sender_uid, u.user_id AS sender_user_id, m.created_at
  FROM messages m
  JOIN users u ON u.uid = m.sender_uid
  WHERE m.conversation_id = ?
  ORDER BY m.created_at DESC
  LIMIT 1
`);
const stmtGetDmPeer = db.prepare(`
  SELECT u.uid, u.user_id, u.display_name, u.bio, u.avatar_file, u.wallpaper, u.is_admin, u.is_bot, u.last_seen_at, u.pref_last_seen, u.pref_about
  FROM conversation_members cm
  JOIN users u ON u.uid = cm.uid
  WHERE cm.conversation_id = ? AND cm.uid != ?
  LIMIT 1
`);
const stmtTouchConversation = db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?');
const stmtMarkRead = db.prepare(
  'UPDATE conversation_members SET last_read_at = ? WHERE conversation_id = ? AND uid = ?',
);
const stmtUpdateConversationSettings = db.prepare(`
  UPDATE conversations
  SET
    name = ?,
    topic = ?,
    wallpaper = ?,
    bot_moderation_enabled = ?,
    bot_chat_enabled = ?,
    bot_prompt = ?,
    bot_voice_enabled = ?,
    bot_voice_name = ?,
    restricted_keywords = ?
  WHERE id = ?
`);
const stmtUpdateConversationWallpaper = db.prepare(
  'UPDATE conversations SET wallpaper = ? WHERE id = ?',
);
const stmtUpdateConversationAvatar = db.prepare(
  'UPDATE conversations SET avatar_file = ? WHERE id = ?',
);
const stmtUpdateConversationInvite = db.prepare(
  'UPDATE conversations SET invite_code = ?, invite_updated_at = ? WHERE id = ?',
);
const stmtInsertCallLog = db.prepare(`
  INSERT INTO call_logs (id, conversation_id, caller_uid, callee_uid, video, status, duration_sec, is_group, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
const stmtListUserCallLogsAll = db.prepare(`
  SELECT
    cl.id,
    cl.conversation_id,
    c.name AS conversation_name,
    cl.is_group,
    cl.caller_uid,
    cl.callee_uid,
    cl.video,
    cl.status,
    cl.duration_sec,
    cl.created_at,
    COALESCE(u.uid, CASE WHEN cl.caller_uid = ? THEN cl.callee_uid ELSE cl.caller_uid END) AS peer_uid,
    COALESCE(u.user_id, 'former_user') AS peer_user_id,
    COALESCE(u.display_name, 'Former member') AS peer_display_name,
    u.avatar_file AS peer_avatar_file,
    COALESCE(u.is_bot, 0) AS peer_is_bot
  FROM call_logs cl
  LEFT JOIN conversations c ON c.id = cl.conversation_id
  LEFT JOIN users u ON u.uid = CASE WHEN cl.caller_uid = ? THEN cl.callee_uid ELSE cl.caller_uid END
  WHERE cl.caller_uid = ? OR cl.callee_uid = ?
  ORDER BY cl.created_at DESC
  LIMIT ?
`);
const stmtListUserCallLogsMissed = db.prepare(`
  SELECT
    cl.id,
    cl.conversation_id,
    c.name AS conversation_name,
    cl.is_group,
    cl.caller_uid,
    cl.callee_uid,
    cl.video,
    cl.status,
    cl.duration_sec,
    cl.created_at,
    COALESCE(u.uid, CASE WHEN cl.caller_uid = ? THEN cl.callee_uid ELSE cl.caller_uid END) AS peer_uid,
    COALESCE(u.user_id, 'former_user') AS peer_user_id,
    COALESCE(u.display_name, 'Former member') AS peer_display_name,
    u.avatar_file AS peer_avatar_file,
    COALESCE(u.is_bot, 0) AS peer_is_bot
  FROM call_logs cl
  LEFT JOIN conversations c ON c.id = cl.conversation_id
  LEFT JOIN users u ON u.uid = CASE WHEN cl.caller_uid = ? THEN cl.callee_uid ELSE cl.caller_uid END
  WHERE (cl.caller_uid = ? OR cl.callee_uid = ?)
    AND cl.status IN ('missed', 'timeout', 'declined', 'cancelled', 'offline')
  ORDER BY cl.created_at DESC
  LIMIT ?
`);

export interface ConversationMetaRow {
  id: string;
  type: 'channel' | 'group' | 'dm';
  name: string;
  topic: string;
  avatar_file: string | null;
  wallpaper: string;
  created_by: string | null;
  is_default: number;
  bot_moderation_enabled: number;
  bot_chat_enabled: number;
  bot_prompt: string;
  bot_voice_enabled: number;
  bot_voice_name: string;
  restricted_keywords: string;
  invite_code: string | null;
  invite_updated_at: number | null;
  max_members: number;
  member_count: number;
  created_at: number;
  updated_at: number;
}

export function getConversationMeta(conversationId: string): ConversationMetaRow | undefined {
  return stmtGetConversationById.get(conversationId) as ConversationMetaRow | undefined;
}

export function canManageConversation(
  conv: ConversationMetaRow,
  actorUid: string,
  actorIsAdmin: boolean,
): boolean {
  if (conv.type === 'dm') return isConversationMember(conv.id, actorUid);
  if (actorIsAdmin) return true;
  if (conv.created_by === actorUid) return true;
  const memberRow = stmtGetMemberRole.get(conv.id, actorUid) as { role?: string } | undefined;
  return memberRow?.role === 'admin';
}

export function updateConversationSettings(
  conversationId: string,
  params: {
    name?: string;
    topic?: string;
    wallpaper?: string;
    botModerationEnabled?: boolean;
    botChatEnabled?: boolean;
    botPrompt?: string;
    botVoiceEnabled?: boolean;
    botVoiceName?: BotVoiceName;
    restrictedKeywords?: string;
  },
): { previousWallpaper: string } {
  const existing = getConversationMeta(conversationId);
  if (!existing) {
    throw Object.assign(new Error('Conversation not found.'), { statusCode: 404 });
  }
  const previousWallpaper = existing.wallpaper || 'default';
  const nextName = params.name !== undefined ? params.name : existing.name;
  const nextTopic = params.topic !== undefined ? params.topic : existing.topic;
  const nextWallpaper =
    params.wallpaper !== undefined ? params.wallpaper : existing.wallpaper || 'default';
  const nextMod =
    params.botModerationEnabled !== undefined
      ? params.botModerationEnabled
        ? 1
        : 0
      : existing.bot_moderation_enabled;
  const nextBotChat =
    params.botChatEnabled !== undefined
      ? params.botChatEnabled
        ? 1
        : 0
      : existing.bot_chat_enabled ?? 1;
  const nextBotPrompt =
    params.botPrompt !== undefined ? params.botPrompt : existing.bot_prompt ?? '';
  const nextBotVoice =
    params.botVoiceEnabled !== undefined
      ? params.botVoiceEnabled
        ? 1
        : 0
      : existing.bot_voice_enabled ?? 1;
  const nextBotVoiceName =
    params.botVoiceName !== undefined
      ? normalizeBotVoice(params.botVoiceName)
      : normalizeBotVoice(existing.bot_voice_name);
  const nextKeywords =
    params.restrictedKeywords !== undefined
      ? params.restrictedKeywords
      : existing.restricted_keywords ?? '';

  stmtUpdateConversationSettings.run(
    nextName,
    nextTopic,
    nextWallpaper,
    nextMod,
    nextBotChat,
    nextBotPrompt,
    nextBotVoice,
    nextBotVoiceName,
    nextKeywords,
    conversationId,
  );
  return { previousWallpaper };
}

export function setConversationWallpaper(
  conversationId: string,
  wallpaper: string,
): { previousWallpaper: string } {
  const existing = getConversationMeta(conversationId);
  if (!existing) {
    throw Object.assign(new Error('Conversation not found.'), { statusCode: 404 });
  }
  const previousWallpaper = existing.wallpaper || 'default';
  stmtUpdateConversationWallpaper.run(wallpaper, conversationId);
  return { previousWallpaper };
}

export function setConversationAvatar(
  conversationId: string,
  avatarFile: string | null,
): { previousAvatar: string | null } {
  const existing = getConversationMeta(conversationId);
  if (!existing) {
    throw Object.assign(new Error('Conversation not found.'), { statusCode: 404 });
  }
  const previousAvatar = existing.avatar_file ?? null;
  stmtUpdateConversationAvatar.run(avatarFile, conversationId);
  return { previousAvatar };
}

function generateSecureInviteCode(): string {
  return crypto.randomBytes(18).toString('base64url');
}

export const getOrCreateConversationInvite = db.transaction(
  (conversationId: string, allowCreate: boolean): GroupInviteInfo | null => {
    const existing = getConversationMeta(conversationId);
    if (!existing || existing.type === 'dm') {
      throw Object.assign(new Error('Group not found.'), { statusCode: 404 });
    }
    let code = existing.invite_code;
    let updatedAt = existing.invite_updated_at ?? existing.created_at;
    if (!code) {
      if (!allowCreate) return null;
      code = generateSecureInviteCode();
      updatedAt = Date.now();
      stmtUpdateConversationInvite.run(code, updatedAt, conversationId);
    }
    return {
      conversationId: existing.id,
      inviteCode: code,
      updatedAt,
      memberCount: existing.member_count,
      maxMembers: existing.max_members || MAX_GROUP_MEMBERS,
    };
  },
);

export const resetConversationInvite = db.transaction((conversationId: string): GroupInviteInfo => {
  const existing = getConversationMeta(conversationId);
  if (!existing || existing.type === 'dm') {
    throw Object.assign(new Error('Group not found.'), { statusCode: 404 });
  }
  const nextCode = generateSecureInviteCode();
  const now = Date.now();
  stmtUpdateConversationInvite.run(nextCode, now, conversationId);
  return {
    conversationId: existing.id,
    inviteCode: nextCode,
    updatedAt: now,
    memberCount: existing.member_count,
    maxMembers: existing.max_members || MAX_GROUP_MEMBERS,
  };
});

export function getGroupInvitePreview(
  code: string,
  viewerUid: string,
): GroupInvitePreview | null {
  const conv = stmtGetConversationByInviteCode.get(code) as ConversationMetaRow | undefined;
  if (!conv || conv.type === 'dm') return null;
  const maxMembers = conv.max_members || MAX_GROUP_MEMBERS;
  const alreadyMember = isConversationMember(conv.id, viewerUid);
  return {
    id: conv.id,
    type: conv.type,
    name: conv.name,
    topic: conv.topic,
    avatarFile: conv.avatar_file ?? null,
    wallpaper: conv.wallpaper || 'default',
    memberCount: conv.member_count,
    maxMembers,
    alreadyMember,
    isFull: !alreadyMember && conv.member_count >= maxMembers,
  };
}

export const joinGroupByInviteTransaction = db.transaction(
  (
    code: string,
    viewerUid: string,
  ): { conversationId: string; alreadyMember: boolean; memberCount: number; maxMembers: number } => {
    const conv = stmtGetConversationByInviteCode.get(code) as ConversationMetaRow | undefined;
    if (!conv || conv.type === 'dm') {
      throw Object.assign(new Error('This invite link is invalid or has been reset.'), {
        statusCode: 404,
      });
    }
    const maxMembers = conv.max_members || MAX_GROUP_MEMBERS;
    if (isConversationMember(conv.id, viewerUid)) {
      return {
        conversationId: conv.id,
        alreadyMember: true,
        memberCount: conv.member_count,
        maxMembers,
      };
    }
    if (conv.member_count >= maxMembers) {
      throw Object.assign(
        new Error(`This group has reached its limit of ${maxMembers.toLocaleString()} members.`),
        { statusCode: 409 },
      );
    }
    const now = Date.now();
    stmtAddMember.run(conv.id, viewerUid, now, now);
    const refreshed = getConversationMeta(conv.id);
    return {
      conversationId: conv.id,
      alreadyMember: false,
      memberCount: refreshed?.member_count ?? conv.member_count + 1,
      maxMembers,
    };
  },
);

export function setConversationBotMembership(conversationId: string, include: boolean): void {
  const now = Date.now();
  if (include) {
    ensureEchoBot(now);
    const existing = getConversationMeta(conversationId);
    if (existing && !isConversationMember(conversationId, ECHO_BOT_UID)) {
      const cap = existing.max_members || MAX_GROUP_MEMBERS;
      if (existing.member_count >= cap) {
        throw Object.assign(
          new Error(`This group has reached its limit of ${cap.toLocaleString()} members.`),
          { statusCode: 409 },
        );
      }
    }
    stmtAddMemberWithRole.run(conversationId, ECHO_BOT_UID, 'admin', now, now);
    stmtSetMemberRole.run('admin', conversationId, ECHO_BOT_UID);
  } else {
    stmtRemoveMember.run(conversationId, ECHO_BOT_UID);
  }
}

export const addMemberToGroupByHandle = db.transaction(
  (conversationId: string, targetUserId: string): string => {
    const target = stmtFindUserByUserId.get(targetUserId) as UserRow | undefined;
    if (!target || target.approved !== 1) {
      throw Object.assign(new Error(`No active user found with @${targetUserId}.`), {
        statusCode: 404,
      });
    }
    const conv = getConversationMeta(conversationId);
    if (!conv || conv.type === 'dm') {
      throw Object.assign(new Error('Group not found.'), { statusCode: 404 });
    }
    const isBotTarget = target.uid === ECHO_BOT_UID || target.is_bot === 1;
    const assignedRole = isBotTarget ? 'admin' : 'member';
    if (!isConversationMember(conversationId, target.uid)) {
      const cap = conv.max_members || MAX_GROUP_MEMBERS;
      if (conv.member_count >= cap) {
        throw Object.assign(
          new Error(`This group has reached its limit of ${cap.toLocaleString()} members.`),
          { statusCode: 409 },
        );
      }
      const now = Date.now();
      stmtAddMemberWithRole.run(conversationId, target.uid, assignedRole, now, 0);
    } else if (isBotTarget) {
      stmtSetMemberRole.run('admin', conversationId, target.uid);
    }
    return target.uid;
  },
);

export function getDmPeerRow(conversationId: string, actorUid: string): UserRow | undefined {
  const peer = stmtGetDmPeer.get(conversationId, actorUid) as { uid: string } | undefined;
  if (!peer) return undefined;
  return findUserRowByUid(peer.uid);
}

export function isConversationMember(conversationId: string, uid: string): boolean {
  return Boolean(stmtIsMember.get(conversationId, uid));
}

export function getConversationMemberUids(conversationId: string): string[] {
  const rows = stmtGetMemberUids.all(conversationId) as Array<{ uid: string }>;
  return rows.map((r) => r.uid);
}

/**
 * Scales WebSocket fan-out for groups up to 20,000+ members by intersecting with
 * currently connected socket UIDs using chunked SQLite point lookups instead of
 * loading every offline member row into memory.
 */
export function getOnlineMemberUidsForConversation(
  conversationId: string,
  onlineUids: Set<string>,
): string[] {
  if (onlineUids.size === 0) return [];
  const meta = getConversationMeta(conversationId);
  if (!meta) return [];
  if (meta.member_count <= 64 && meta.member_count <= onlineUids.size) {
    const rows = stmtGetMemberUids.all(conversationId) as Array<{ uid: string }>;
    return rows.map((r) => r.uid).filter((u) => onlineUids.has(u));
  }
  const candidates = Array.from(onlineUids);
  const matched: string[] = [];
  const CHUNK = 400;
  for (let i = 0; i < candidates.length; i += CHUNK) {
    const slice = candidates.slice(i, i + CHUNK);
    const placeholders = slice.map(() => '?').join(',');
    const rows = db
      .prepare(
        `SELECT uid FROM conversation_members WHERE conversation_id = ? AND uid IN (${placeholders})`,
      )
      .all(conversationId, ...slice) as Array<{ uid: string }>;
    for (const r of rows) matched.push(r.uid);
  }
  return matched;
}

function escapeSqlLike(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

type MemberJoinedRow = {
  uid: string;
  user_id: string;
  display_name: string;
  bio: string;
  wallpaper: string;
  is_admin: number;
  is_bot: number;
  avatar_file?: string | null;
  last_seen_at: number;
  joined_at: number;
  role?: string | null;
};

function mapMemberRow(r: MemberJoinedRow, onlineUids: Set<string>): ConversationMember {
  const memberRole: 'admin' | 'member' = r.role === 'admin' ? 'admin' : 'member';
  return {
    uid: r.uid,
    userId: r.user_id,
    displayName: r.display_name,
    bio: r.bio ?? '',
    avatarFile: r.avatar_file ?? null,
    wallpaper: r.wallpaper || 'default',
    isAdmin: r.is_admin === 1,
    isBot: r.is_bot === 1,
    role: memberRole,
    isGroupAdmin: memberRole === 'admin',
    online: r.is_bot === 1 || onlineUids.has(r.uid),
    lastSeenAt: r.last_seen_at,
    joinedAt: r.joined_at,
  };
}

export function getConversationMembers(
  conversationId: string,
  onlineUids: Set<string>,
): ConversationMember[] {
  const rows = stmtGetConversationMembers.all(conversationId) as MemberJoinedRow[];
  return rows.map((r) => mapMemberRow(r, onlineUids));
}

export function getConversationMembersPaginated(
  conversationId: string,
  onlineUids: Set<string>,
  options: { q?: string; limit?: number; offset?: number } = {},
): PaginatedMembersResponse {
  const conv = getConversationMeta(conversationId);
  const maxMembers = conv?.max_members || MAX_GROUP_MEMBERS;
  const safeLimit = Math.min(Math.max(1, Math.floor(options.limit ?? 50)), 100);
  const safeOffset = Math.max(0, Math.floor(options.offset ?? 0));
  const rawQuery = (options.q ?? '').trim().replace(/^@+/, '').toLowerCase();

  let rows: MemberJoinedRow[];
  let totalCount: number;

  if (rawQuery.length > 0) {
    const pattern = `%${escapeSqlLike(rawQuery.slice(0, 64))}%`;
    rows = stmtSearchConversationMembersPage.all(
      conversationId,
      pattern,
      pattern,
      safeLimit + 1,
      safeOffset,
    ) as MemberJoinedRow[];
    totalCount = (
      stmtCountSearchConversationMembers.get(conversationId, pattern, pattern) as { count: number }
    ).count;
  } else {
    rows = stmtGetConversationMembersPage.all(
      conversationId,
      safeLimit + 1,
      safeOffset,
    ) as MemberJoinedRow[];
    totalCount = conv?.member_count ?? rows.length;
  }

  const hasMore = rows.length > safeLimit;
  const page = hasMore ? rows.slice(0, safeLimit) : rows;

  const onlineHumans = getOnlineMemberUidsForConversation(conversationId, onlineUids).length;
  const botPresent = isConversationMember(conversationId, ECHO_BOT_UID);
  const onlineCount = onlineHumans + (botPresent && !onlineUids.has(ECHO_BOT_UID) ? 1 : 0);

  return {
    members: page.map((r) => mapMemberRow(r, onlineUids)),
    totalCount,
    onlineCount,
    hasMore,
    nextOffset: safeOffset + page.length,
    maxMembers,
  };
}

export function recordCallLog(params: {
  conversationId: string;
  callerUid: string;
  calleeUid: string;
  video: boolean;
  status: CallLogStatus;
  durationSec: number;
  isGroup?: boolean;
  createdAt?: number;
}): string {
  const id = generateId('clog');
  stmtInsertCallLog.run(
    id,
    params.conversationId,
    params.callerUid,
    params.calleeUid,
    params.video ? 1 : 0,
    params.status,
    Math.max(0, Math.floor(params.durationSec)),
    params.isGroup ? 1 : 0,
    params.createdAt ?? Date.now(),
  );
  return id;
}

export function listUserCallLogs(
  uid: string,
  onlineUids: Set<string>,
  options: { filter?: 'all' | 'missed'; limit?: number } = {},
): CallLogRecord[] {
  const safeLimit = Math.min(Math.max(1, Math.floor(options.limit ?? 500)), 1000);
  const stmt = options.filter === 'missed' ? stmtListUserCallLogsMissed : stmtListUserCallLogsAll;
  const rows = stmt.all(uid, uid, uid, uid, safeLimit) as Array<{
    id: string;
    conversation_id: string;
    conversation_name: string | null;
    is_group: number;
    caller_uid: string;
    callee_uid: string;
    video: number;
    status: CallLogStatus;
    duration_sec: number;
    created_at: number;
    peer_uid: string;
    peer_user_id: string;
    peer_display_name: string;
    peer_avatar_file?: string | null;
    peer_is_bot: number;
  }>;
  return rows.map((r) => ({
    id: r.id,
    conversationId: r.conversation_id,
    conversationName: r.conversation_name ?? undefined,
    isGroup: r.is_group === 1,
    peerUid: r.peer_uid,
    peerUserId: r.peer_user_id,
    peerDisplayName: r.is_group === 1 && r.conversation_name ? r.conversation_name : r.peer_display_name,
    peerAvatarFile: r.is_group === 1 ? null : (r.peer_avatar_file ?? null),
    peerIsBot: r.is_group === 1 ? false : r.peer_is_bot === 1,
    peerOnline: r.is_group === 1 ? false : r.peer_is_bot === 1 || onlineUids.has(r.peer_uid),
    direction: r.caller_uid === uid ? 'outgoing' : 'incoming',
    video: r.video === 1,
    status: r.status,
    durationSec: r.duration_sec,
    createdAt: r.created_at,
  }));
}

export function listUserConversations(
  uid: string,
  onlineUids: Set<string>,
): ConversationSummary[] {
  const blockedByMeSet = new Set(
    (stmtGetBlocksByBlocker.all(uid) as Array<{ blocked_uid: string }>).map((r) => r.blocked_uid),
  );
  const blockedMeSet = new Set(
    (stmtGetBlocksTargeting.all(uid) as Array<{ blocker_uid: string }>).map((r) => r.blocker_uid),
  );

  const rows = stmtGetUserConversations.all(uid) as Array<{
    id: string;
    type: 'channel' | 'group' | 'dm';
    name: string;
    topic: string;
    avatar_file: string | null;
    wallpaper: string;
    created_by: string | null;
    is_default: number;
    bot_moderation_enabled: number;
    bot_chat_enabled: number;
    bot_prompt: string;
    bot_voice_enabled: number;
    bot_voice_name: string;
    restricted_keywords: string;
    max_members: number;
    member_count: number;
    created_at: number;
    updated_at: number;
    last_read_at: number;
    has_bot: number;
    unread_count: number;
  }>;

  return rows.map((row) => {
    const last = stmtGetLastMessage.get(row.id) as
      | {
          id: string;
          message_type: MessageType;
          body: string;
          audio_duration_ms: number | null;
          view_once: number;
          is_auto_reply: number;
          sender_uid: string;
          sender_user_id: string;
          created_at: number;
        }
      | undefined;

    let peer: DirectoryUser | null = null;
    let displayName = row.name;
    let blockedByMe = false;
    let blockedMe = false;
    if (row.type === 'dm') {
      const p = stmtGetDmPeer.get(row.id, uid) as
        | {
            uid: string;
            user_id: string;
            display_name: string;
            bio: string;
            avatar_file?: string | null;
            wallpaper: string;
            is_admin: number;
            is_bot: number;
            last_seen_at: number;
            pref_last_seen?: string | null;
            pref_about?: string | null;
          }
        | undefined;
      if (p) {
        blockedByMe = blockedByMeSet.has(p.uid);
        blockedMe = blockedMeSet.has(p.uid);
        const isBot = p.is_bot === 1;
        const isBlocked = blockedByMe || blockedMe;
        const showPresence =
          isBot || (!isBlocked && normalizeVisibility(p.pref_last_seen) !== 'nobody');
        const showAbout =
          isBot || (!isBlocked && normalizeVisibility(p.pref_about) !== 'nobody');
        peer = {
          uid: p.uid,
          userId: p.user_id,
          displayName: p.display_name,
          bio: showAbout ? p.bio ?? '' : '',
          avatarFile: p.avatar_file ?? null,
          wallpaper: p.wallpaper || 'default',
          isAdmin: p.is_admin === 1,
          isBot,
          online: isBot || (showPresence && onlineUids.has(p.uid)),
          lastSeenAt: showPresence ? p.last_seen_at : 0,
          blockedByMe,
          blockedMe,
        };
        displayName = p.display_name;
      }
    }

    return {
      id: row.id,
      type: row.type,
      name: displayName,
      topic: row.topic,
      avatarFile: row.type === 'dm' ? (peer?.avatarFile ?? null) : (row.avatar_file ?? null),
      wallpaper: row.wallpaper || 'default',
      createdBy: row.created_by ?? null,
      isDefault: row.is_default === 1,
      botModerationEnabled: row.bot_moderation_enabled === 1,
      botChatEnabled: row.bot_chat_enabled !== 0,
      botPrompt: row.bot_prompt ?? '',
      botVoiceEnabled: row.bot_voice_enabled !== 0,
      botVoiceName: normalizeBotVoice(row.bot_voice_name),
      restrictedKeywords: row.restricted_keywords ?? '',
      hasBot: row.has_bot > 0,
      blockedByMe,
      blockedMe,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      memberCount: row.member_count,
      maxMembers: row.type === 'dm' ? 2 : row.max_members || MAX_GROUP_MEMBERS,
      unreadCount: row.unread_count,
      peer,
      lastMessage: last
        ? {
            id: last.id,
            messageType: last.message_type || 'text',
            body: last.body,
            audioDurationMs: last.audio_duration_ms,
            viewOnce: last.view_once === 1,
            isAutoReply: last.is_auto_reply === 1,
            senderUid: last.sender_uid,
            senderUserId: last.sender_user_id,
            createdAt: last.created_at,
          }
        : null,
    };
  });
}

export const getOrCreateDmTransaction = db.transaction(
  (
    actorUid: string,
    targetUserId: string,
  ): { conversationId: string; created: boolean; peerUid: string } => {
    const target = stmtFindUserByUserId.get(targetUserId) as UserRow | undefined;
    if (!target || target.approved !== 1) {
      throw Object.assign(new Error(`No active user found with @${targetUserId}.`), {
        statusCode: 404,
      });
    }
    if (target.uid === actorUid) {
      throw Object.assign(new Error('Choose another member to start a direct message.'), {
        statusCode: 400,
      });
    }

    const dmKey = [actorUid, target.uid].sort().join(':');
    const existing = stmtFindDmByKey.get(dmKey) as { id: string } | undefined;
    if (existing) {
      return { conversationId: existing.id, created: false, peerUid: target.uid };
    }

    const blocks = getBlockStatusBetween(actorUid, target.uid);
    if (blocks.blockedByMe) {
      throw Object.assign(
        new Error(`Unblock @${target.user_id} before starting a new direct message.`),
        { statusCode: 403 },
      );
    }
    if (blocks.blockedMe) {
      throw Object.assign(new Error('You cannot start a direct message with this user.'), {
        statusCode: 403,
      });
    }

    const now = Date.now();
    const id = generateId('dm');
    stmtInsertConversation.run(id, 'dm', 'Direct message', '', dmKey, actorUid, now, now);
    // Personal chats start with active AI bot text & voice participation enabled (toggleable per chat)
    db.prepare('UPDATE conversations SET bot_chat_enabled = 1, bot_voice_enabled = 1 WHERE id = ?').run(id);
    stmtAddMember.run(id, actorUid, now, now);
    stmtAddMember.run(id, target.uid, now, 0);
    return { conversationId: id, created: true, peerUid: target.uid };
  },
);

export const createGroupTransaction = db.transaction(
  (
    actorUid: string,
    name: string,
    topic: string,
    memberUserIds: string[],
    options: {
      wallpaper?: string;
      includeBot?: boolean;
      botModerationEnabled?: boolean;
      botChatEnabled?: boolean;
      botPrompt?: string;
      botVoiceEnabled?: boolean;
      botVoiceName?: BotVoiceName;
      restrictedKeywords?: string;
    } = {},
  ): { conversationId: string; memberUids: string[] } => {
    const memberUids = new Set<string>([actorUid]);
    const botMemberUids = new Set<string>();
    for (const handle of memberUserIds) {
      const row = stmtFindUserByUserId.get(handle) as UserRow | undefined;
      if (row && row.approved === 1) {
        memberUids.add(row.uid);
        if (row.is_bot === 1 || row.uid === ECHO_BOT_UID) {
          botMemberUids.add(row.uid);
        }
      }
    }
    const botModEnabled = options.botModerationEnabled !== false;
    const botChatEnabled = options.botChatEnabled !== false;
    const botVoiceEnabled = options.botVoiceEnabled !== false;
    const botVoiceName = normalizeBotVoice(options.botVoiceName);
    const botPrompt = (options.botPrompt ?? '').trim().slice(0, 1000);
    if (options.includeBot || botModEnabled) {
      ensureEchoBot();
      memberUids.add(ECHO_BOT_UID);
      botMemberUids.add(ECHO_BOT_UID);
    }

    if (memberUids.size > MAX_GROUP_MEMBERS) {
      throw Object.assign(
        new Error(`A group can have at most ${MAX_GROUP_MEMBERS.toLocaleString()} members.`),
        { statusCode: 409 },
      );
    }

    const now = Date.now();
    const id = generateId('grp');
    const inviteCode = generateSecureInviteCode();
    stmtInsertConversation.run(id, 'group', name, topic, null, actorUid, now, now);
    stmtUpdateConversationSettings.run(
      name,
      topic,
      options.wallpaper || 'default',
      botModEnabled ? 1 : 0,
      botChatEnabled ? 1 : 0,
      botPrompt,
      botVoiceEnabled ? 1 : 0,
      botVoiceName,
      options.restrictedKeywords ?? '',
      id,
    );
    stmtUpdateConversationInvite.run(inviteCode, now, id);
    for (const uid of memberUids) {
      const role = uid === actorUid || botMemberUids.has(uid) ? 'admin' : 'member';
      stmtAddMemberWithRole.run(id, uid, role, now, uid === actorUid ? now : 0);
    }
    return { conversationId: id, memberUids: Array.from(memberUids) };
  },
);

export function markConversationRead(conversationId: string, uid: string): void {
  stmtMarkRead.run(Date.now(), conversationId, uid);
}

interface MessageJoinedRow {
  id: string;
  conversation_id: string;
  sender_uid: string;
  sender_user_id: string;
  sender_display_name: string;
  sender_avatar_file?: string | null;
  sender_is_bot: number;
  message_type: MessageType;
  body: string;
  audio_mime: string | null;
  audio_duration_ms: number | null;
  audio_size_bytes: number | null;
  media_file: string | null;
  media_mime: string | null;
  media_size_bytes: number | null;
  media_name: string | null;
  view_once: number;
  viewed_once_at: number | null;
  viewed_count: number;
  viewed_by_me: number;
  is_auto_reply: number;
  reply_to_id: string | null;
  created_at: number;
  edited_at: number | null;
  r_id: string | null;
  r_sender_uid: string | null;
  r_sender_user_id: string | null;
  r_sender_display_name: string | null;
  r_message_type: MessageType | null;
  r_body: string | null;
  r_audio_duration_ms: number | null;
  r_view_once: number | null;
}

function mapMessage(row: MessageJoinedRow): ChatMessage {
  const isMedia = row.message_type === 'image' || row.message_type === 'video';
  const viewOnce = row.view_once === 1;
  const mediaExpired = isMedia && (!row.media_file || (viewOnce && row.viewed_once_at !== null));
  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderUid: row.sender_uid,
    senderUserId: row.sender_user_id,
    senderDisplayName: row.sender_display_name,
    senderAvatarFile: row.sender_avatar_file ?? null,
    senderIsBot: row.sender_is_bot === 1,
    messageType: row.message_type || 'text',
    body: row.body,
    audioMime: row.audio_mime ?? null,
    audioDurationMs: row.audio_duration_ms ?? null,
    audioSizeBytes: row.audio_size_bytes ?? null,
    mediaMime: row.media_mime ?? null,
    mediaSizeBytes: row.media_size_bytes ?? null,
    mediaName: row.media_name ?? null,
    viewOnce,
    viewedByMe: row.viewed_by_me === 1 || (viewOnce && row.viewed_once_at !== null),
    viewedCount: row.viewed_count ?? 0,
    viewedOnceAt: row.viewed_once_at ?? null,
    mediaExpired,
    isAutoReply: row.is_auto_reply === 1,
    replyToId: row.reply_to_id,
    replyTo:
      row.r_id &&
      row.r_sender_uid &&
      row.r_sender_user_id &&
      row.r_sender_display_name &&
      row.r_body !== null
        ? {
            id: row.r_id,
            senderUid: row.r_sender_uid,
            senderUserId: row.r_sender_user_id,
            senderDisplayName: row.r_sender_display_name,
            messageType: row.r_message_type || 'text',
            body: row.r_body,
            audioDurationMs: row.r_audio_duration_ms ?? null,
            viewOnce: row.r_view_once === 1,
          }
        : null,
    createdAt: row.created_at,
    editedAt: row.edited_at,
  };
}

const MESSAGE_SELECT = `
  SELECT
    m.id,
    m.conversation_id,
    m.sender_uid,
    u.user_id AS sender_user_id,
    u.display_name AS sender_display_name,
    u.avatar_file AS sender_avatar_file,
    u.is_bot AS sender_is_bot,
    m.message_type,
    m.body,
    m.audio_mime,
    m.audio_duration_ms,
    m.audio_size_bytes,
    m.media_file,
    m.media_mime,
    m.media_size_bytes,
    m.media_name,
    m.view_once,
    m.viewed_once_at,
    (SELECT COUNT(*) FROM media_views mv WHERE mv.message_id = m.id) AS viewed_count,
    EXISTS(SELECT 1 FROM media_views mv2 WHERE mv2.message_id = m.id AND mv2.viewer_uid = ?) AS viewed_by_me,
    m.is_auto_reply,
    m.reply_to_id,
    m.created_at,
    m.edited_at,
    rm.id AS r_id,
    rm.sender_uid AS r_sender_uid,
    ru.user_id AS r_sender_user_id,
    ru.display_name AS r_sender_display_name,
    rm.message_type AS r_message_type,
    rm.body AS r_body,
    rm.audio_duration_ms AS r_audio_duration_ms,
    rm.view_once AS r_view_once
  FROM messages m
  JOIN users u ON u.uid = m.sender_uid
  LEFT JOIN messages rm ON rm.id = m.reply_to_id
  LEFT JOIN users ru ON ru.uid = rm.sender_uid
`;

const stmtGetMessageById = db.prepare(`${MESSAGE_SELECT} WHERE m.id = ?`);
const stmtGetRecentMessages = db.prepare(`
  SELECT * FROM (
    ${MESSAGE_SELECT}
    WHERE m.conversation_id = ?
    ORDER BY m.created_at DESC
    LIMIT ?
  ) sub
  ORDER BY sub.created_at ASC
`);
const stmtGetMessagesBefore = db.prepare(`
  SELECT * FROM (
    ${MESSAGE_SELECT}
    WHERE m.conversation_id = ? AND m.created_at < ?
    ORDER BY m.created_at DESC
    LIMIT ?
  ) sub
  ORDER BY sub.created_at ASC
`);
const stmtInsertMessage = db.prepare(`
  INSERT INTO messages (
    id, conversation_id, sender_uid, message_type, body,
    audio_file, audio_mime, audio_duration_ms, audio_size_bytes,
    media_file, media_mime, media_size_bytes, media_name, view_once,
    is_auto_reply, reply_to_id, created_at, edited_at
  )
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
`);
const stmtFindMessageMeta = db.prepare(`
  SELECT
    m.id, m.conversation_id, m.sender_uid, u.user_id AS sender_user_id, u.display_name AS sender_display_name,
    m.message_type, m.body, m.audio_file, m.audio_mime,
    m.media_file, m.media_mime, m.media_size_bytes, m.media_name,
    m.view_once, m.viewed_once_at, m.viewed_once_by
  FROM messages m
  JOIN users u ON u.uid = m.sender_uid
  WHERE m.id = ?
`);
const stmtCountAudioRefs = db.prepare('SELECT COUNT(*) AS count FROM messages WHERE audio_file = ?');
const stmtCountMediaRefs = db.prepare('SELECT COUNT(*) AS count FROM messages WHERE media_file = ?');
const stmtUpdateMessageBody = db.prepare(
  'UPDATE messages SET body = ?, edited_at = ? WHERE id = ?',
);
const stmtDeleteMessage = db.prepare('DELETE FROM messages WHERE id = ?');
const stmtInsertMediaView = db.prepare(
  'INSERT OR IGNORE INTO media_views (message_id, viewer_uid, viewed_at) VALUES (?, ?, ?)',
);
const stmtCountMediaViews = db.prepare(
  'SELECT COUNT(*) AS count FROM media_views WHERE message_id = ?',
);
const stmtCountHumanRecipients = db.prepare(`
  SELECT COUNT(*) AS count
  FROM conversation_members cm
  JOIN users u ON u.uid = cm.uid
  WHERE cm.conversation_id = ? AND cm.uid != ? AND u.approved = 1 AND u.is_bot = 0
`);
const stmtExpireMediaMessage = db.prepare(
  'UPDATE messages SET media_file = NULL, viewed_once_at = ?, viewed_once_by = ? WHERE id = ?',
);
const stmtInsertModerationLog = db.prepare(`
  INSERT INTO moderation_logs (
    id, conversation_id, target_uid, target_user_id, target_display_name,
    message_type, excerpt, category, reason, moderator_type, created_at
  )
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
const stmtListModerationLogs = db.prepare(`
  SELECT
    id, conversation_id, target_uid, target_user_id, target_display_name,
    message_type, excerpt, category, reason, moderator_type, created_at
  FROM moderation_logs
  WHERE conversation_id = ?
  ORDER BY created_at DESC
  LIMIT ?
`);

export function getMessageForViewer(messageId: string, viewerUid: string): ChatMessage | null {
  const row = stmtGetMessageById.get(viewerUid, messageId) as MessageJoinedRow | undefined;
  return row ? mapMessage(row) : null;
}

export function listConversationMessages(
  conversationId: string,
  limit: number,
  before?: number,
  viewerUid: string = '',
): ChatMessage[] {
  const safeLimit = Math.min(Math.max(1, limit), 100);
  const rows =
    typeof before === 'number' && Number.isFinite(before)
      ? (stmtGetMessagesBefore.all(
          viewerUid,
          conversationId,
          before,
          safeLimit,
        ) as MessageJoinedRow[])
      : (stmtGetRecentMessages.all(viewerUid, conversationId, safeLimit) as MessageJoinedRow[]);
  return rows.map(mapMessage);
}

export const createMessageTransaction = db.transaction(
  (
    conversationId: string,
    senderUid: string,
    body: string,
    replyToId: string | null,
    options: {
      messageType?: MessageType;
      audioFile?: string | null;
      audioMime?: string | null;
      audioDurationMs?: number | null;
      audioSizeBytes?: number | null;
      mediaFile?: string | null;
      mediaMime?: string | null;
      mediaSizeBytes?: number | null;
      mediaName?: string | null;
      viewOnce?: boolean;
      isAutoReply?: boolean;
      skipMarkRead?: boolean;
      createdAt?: number;
    } = {},
  ): ChatMessage => {
    let validReplyId: string | null = null;
    if (replyToId) {
      const target = stmtFindMessageMeta.get(replyToId) as
        | { id: string; conversation_id: string }
        | undefined;
      if (target && target.conversation_id === conversationId) {
        validReplyId = target.id;
      }
    }
    const id = generateId('msg');
    const now = options.createdAt ?? Date.now();
    stmtInsertMessage.run(
      id,
      conversationId,
      senderUid,
      options.messageType ?? 'text',
      body,
      options.audioFile ?? null,
      options.audioMime ?? null,
      options.audioDurationMs ?? null,
      options.audioSizeBytes ?? null,
      options.mediaFile ?? null,
      options.mediaMime ?? null,
      options.mediaSizeBytes ?? null,
      options.mediaName ?? null,
      options.viewOnce ? 1 : 0,
      options.isAutoReply ? 1 : 0,
      validReplyId,
      now,
    );
    stmtTouchConversation.run(now, conversationId);
    if (!options.skipMarkRead) {
      stmtMarkRead.run(now, conversationId, senderUid);
    }
    const created = stmtGetMessageById.get('', id) as MessageJoinedRow;
    return mapMessage(created);
  },
);

export function getVoicemailMeta(messageId: string):
  | {
      id: string;
      conversationId: string;
      audioFile: string;
      audioMime: string;
    }
  | null {
  const row = stmtFindMessageMeta.get(messageId) as
    | {
        id: string;
        conversation_id: string;
        message_type: string;
        audio_file: string | null;
        audio_mime: string | null;
      }
    | undefined;
  if (!row || row.message_type !== 'voicemail' || !row.audio_file || !row.audio_mime) {
    return null;
  }
  return {
    id: row.id,
    conversationId: row.conversation_id,
    audioFile: row.audio_file,
    audioMime: row.audio_mime,
  };
}

export function getMediaMeta(messageId: string):
  | {
      id: string;
      conversationId: string;
      senderUid: string;
      messageType: 'image' | 'video';
      mediaFile: string | null;
      mediaMime: string;
      mediaName: string | null;
      viewOnce: boolean;
      viewedOnceAt: number | null;
    }
  | null {
  const row = stmtFindMessageMeta.get(messageId) as
    | {
        id: string;
        conversation_id: string;
        sender_uid: string;
        message_type: string;
        media_file: string | null;
        media_mime: string | null;
        media_name: string | null;
        view_once: number;
        viewed_once_at: number | null;
      }
    | undefined;
  if (
    !row ||
    (row.message_type !== 'image' && row.message_type !== 'video') ||
    !row.media_mime
  ) {
    return null;
  }
  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderUid: row.sender_uid,
    messageType: row.message_type,
    mediaFile: row.media_file,
    mediaMime: row.media_mime,
    mediaName: row.media_name,
    viewOnce: row.view_once === 1,
    viewedOnceAt: row.viewed_once_at,
  };
}

export const consumeViewOnceMediaTransaction = db.transaction(
  (
    messageId: string,
    viewerUid: string,
  ): {
    conversationId: string;
    mediaFile: string;
    mediaMime: string;
    deleteFileAfterStream: boolean;
  } => {
    const row = stmtFindMessageMeta.get(messageId) as
      | {
          id: string;
          conversation_id: string;
          sender_uid: string;
          message_type: string;
          media_file: string | null;
          media_mime: string | null;
          view_once: number;
          viewed_once_at: number | null;
        }
      | undefined;
    if (!row || (row.message_type !== 'image' && row.message_type !== 'video')) {
      throw Object.assign(new Error('Media not found.'), { statusCode: 404 });
    }
    if (row.view_once !== 1) {
      throw Object.assign(new Error('This media is not a view-once message.'), { statusCode: 400 });
    }
    if (row.sender_uid === viewerUid) {
      throw Object.assign(new Error('View-once media cannot be re-opened by the sender.'), {
        statusCode: 403,
      });
    }
    if (!row.media_file || !row.media_mime || row.viewed_once_at !== null) {
      throw Object.assign(new Error('This view-once media has already disappeared.'), {
        statusCode: 410,
      });
    }

    const now = Date.now();
    const inserted = stmtInsertMediaView.run(messageId, viewerUid, now);
    if (inserted.changes === 0) {
      throw Object.assign(new Error('You have already opened this view-once media.'), {
        statusCode: 410,
      });
    }

    const conv = getConversationMeta(row.conversation_id);
    const totalViews = (stmtCountMediaViews.get(messageId) as { count: number }).count;
    const recipientCount = (
      stmtCountHumanRecipients.get(row.conversation_id, row.sender_uid) as { count: number }
    ).count;

    const shouldExpireNow =
      !conv || conv.type === 'dm' || (recipientCount > 0 && totalViews >= recipientCount);
    if (shouldExpireNow) {
      stmtExpireMediaMessage.run(now, viewerUid, messageId);
    }

    return {
      conversationId: row.conversation_id,
      mediaFile: row.media_file,
      mediaMime: row.media_mime,
      deleteFileAfterStream: shouldExpireNow,
    };
  },
);

export function editMessage(messageId: string, actorUid: string, body: string): ChatMessage {
  const meta = stmtFindMessageMeta.get(messageId) as
    | { id: string; conversation_id: string; sender_uid: string; message_type: string }
    | undefined;
  if (!meta) {
    throw Object.assign(new Error('Message not found.'), { statusCode: 404 });
  }
  if (meta.sender_uid !== actorUid) {
    throw Object.assign(new Error('You can only edit your own messages.'), { statusCode: 403 });
  }
  if (meta.message_type !== 'text') {
    throw Object.assign(new Error('Only text messages can be edited.'), { statusCode: 400 });
  }
  stmtUpdateMessageBody.run(body, Date.now(), messageId);
  const updated = stmtGetMessageById.get('', messageId) as MessageJoinedRow;
  return mapMessage(updated);
}

export function deleteMessage(
  messageId: string,
  actorUid: string,
  actorIsAdmin: boolean,
): {
  conversationId: string;
  messageId: string;
  orphanAudioFile: string | null;
  orphanMediaFile: string | null;
} {
  const meta = stmtFindMessageMeta.get(messageId) as
    | {
        id: string;
        conversation_id: string;
        sender_uid: string;
        audio_file: string | null;
        media_file: string | null;
      }
    | undefined;
  if (!meta) {
    throw Object.assign(new Error('Message not found.'), { statusCode: 404 });
  }
  const conv = getConversationMeta(meta.conversation_id);
  const isGroupCreator = conv?.type === 'group' && conv.created_by === actorUid;
  if (meta.sender_uid !== actorUid && !actorIsAdmin && !isGroupCreator) {
    throw Object.assign(new Error('You do not have permission to delete this message.'), {
      statusCode: 403,
    });
  }
  stmtDeleteMessage.run(messageId);
  let orphanAudioFile: string | null = null;
  if (meta.audio_file) {
    const refs = (stmtCountAudioRefs.get(meta.audio_file) as { count: number }).count;
    if (refs === 0) orphanAudioFile = meta.audio_file;
  }
  let orphanMediaFile: string | null = null;
  if (meta.media_file) {
    const refs = (stmtCountMediaRefs.get(meta.media_file) as { count: number }).count;
    if (refs === 0) orphanMediaFile = meta.media_file;
  }
  return {
    conversationId: meta.conversation_id,
    messageId: meta.id,
    orphanAudioFile,
    orphanMediaFile,
  };
}

export const deleteMessageByModeratorTransaction = db.transaction(
  (params: {
    messageId: string;
    category: string;
    reason: string;
    moderatorType: 'ai_bot' | 'admin' | 'creator';
  }): {
    conversationId: string;
    messageId: string;
    orphanAudioFile: string | null;
    orphanMediaFile: string | null;
    noticeMessage: ChatMessage;
  } | null => {
    const meta = stmtFindMessageMeta.get(params.messageId) as
      | {
          id: string;
          conversation_id: string;
          sender_uid: string;
          sender_user_id: string;
          sender_display_name: string;
          message_type: MessageType;
          body: string;
          audio_file: string | null;
          media_file: string | null;
        }
      | undefined;
    if (!meta || meta.message_type === 'moderation' || meta.sender_uid === ECHO_BOT_UID) {
      return null;
    }

    const now = Date.now();
    const excerpt =
      meta.message_type === 'image'
        ? meta.body
          ? `[Photo] ${meta.body}`
          : '[Photo]'
        : meta.message_type === 'video'
          ? meta.body
            ? `[Video] ${meta.body}`
            : '[Video]'
          : meta.message_type === 'voicemail'
            ? `[Voice message] ${meta.body}`
            : meta.body;

    stmtDeleteMessage.run(meta.id);

    let orphanAudioFile: string | null = null;
    if (meta.audio_file) {
      const refs = (stmtCountAudioRefs.get(meta.audio_file) as { count: number }).count;
      if (refs === 0) orphanAudioFile = meta.audio_file;
    }
    let orphanMediaFile: string | null = null;
    if (meta.media_file) {
      const refs = (stmtCountMediaRefs.get(meta.media_file) as { count: number }).count;
      if (refs === 0) orphanMediaFile = meta.media_file;
    }

    const logId = generateId('mod');
    stmtInsertModerationLog.run(
      logId,
      meta.conversation_id,
      meta.sender_uid,
      meta.sender_user_id,
      meta.sender_display_name,
      meta.message_type,
      excerpt.slice(0, 140),
      params.category.slice(0, 40),
      params.reason.slice(0, 140),
      params.moderatorType,
      now,
    );

    const itemKind =
      meta.message_type === 'image'
        ? 'a restricted photo'
        : meta.message_type === 'video'
          ? 'a restricted video'
          : meta.message_type === 'voicemail'
            ? 'a voice message'
            : 'a message';

    const actorLabel =
      params.moderatorType === 'ai_bot'
        ? 'Mia moderation'
        : 'Group moderation';
    const cleanReason = params.reason.trim().replace(/\.$/, '');
    const noticeText = `${actorLabel}: Removed ${itemKind} from @${meta.sender_user_id}${
      cleanReason ? ` — ${cleanReason}.` : '.'
    }`;

    ensureEchoBot(now);
    const noticeMessage = createMessageTransaction(
      meta.conversation_id,
      ECHO_BOT_UID,
      noticeText,
      null,
      {
        messageType: 'moderation',
        skipMarkRead: true,
        createdAt: now,
      },
    );

    return {
      conversationId: meta.conversation_id,
      messageId: meta.id,
      orphanAudioFile,
      orphanMediaFile,
      noticeMessage,
    };
  },
);

export function listModerationLogs(conversationId: string, limit: number = 30): ModerationLogEntry[] {
  const safeLimit = Math.min(Math.max(1, limit), 100);
  const rows = stmtListModerationLogs.all(conversationId, safeLimit) as Array<{
    id: string;
    conversation_id: string;
    target_uid: string | null;
    target_user_id: string;
    target_display_name: string;
    message_type: string;
    excerpt: string;
    category: string;
    reason: string;
    moderator_type: 'ai_bot' | 'admin' | 'creator';
    created_at: number;
  }>;
  return rows.map((r) => ({
    id: r.id,
    conversationId: r.conversation_id,
    targetUid: r.target_uid,
    targetUserId: r.target_user_id,
    targetDisplayName: r.target_display_name,
    messageType: r.message_type,
    excerpt: r.excerpt,
    category: r.category,
    reason: r.reason,
    moderatorType: r.moderator_type,
    createdAt: r.created_at,
  }));
}

// ============================================================================
// Status Updates (24-hour Photo & Video Stories for Profiles and Groups)
// ============================================================================

const MAX_ACTIVE_STATUSES_PER_SCOPE = 30;

const stmtCountActiveProfileStatuses = db.prepare(`
  SELECT COUNT(*) AS count
  FROM status_updates
  WHERE author_uid = ? AND conversation_id IS NULL AND expires_at > ?
`);

const stmtCountActiveGroupStatusesByAuthor = db.prepare(`
  SELECT COUNT(*) AS count
  FROM status_updates
  WHERE author_uid = ? AND conversation_id = ? AND expires_at > ?
`);

const stmtInsertStatusUpdate = db.prepare(`
  INSERT INTO status_updates (
    id, author_uid, conversation_id, media_type, media_file, media_mime,
    media_size_bytes, media_name, caption, duration_ms, created_at, expires_at
  )
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

const stmtGetStatusRaw = db.prepare(`
  SELECT
    s.id,
    s.author_uid,
    s.conversation_id,
    s.media_type,
    s.media_file,
    s.media_mime,
    s.media_size_bytes,
    s.media_name,
    s.caption,
    s.duration_ms,
    s.created_at,
    s.expires_at,
    u.user_id AS author_user_id,
    u.display_name AS author_display_name,
    u.is_bot AS author_is_bot,
    u.approved AS author_approved,
    c.name AS conv_name,
    c.type AS conv_type,
    c.avatar_file AS conv_avatar_file,
    c.created_by AS conv_created_by
  FROM status_updates s
  JOIN users u ON u.uid = s.author_uid
  LEFT JOIN conversations c ON c.id = s.conversation_id
  WHERE s.id = ?
`);

const stmtListVisibleProfileStatuses = db.prepare(`
  SELECT
    s.id,
    s.author_uid,
    s.conversation_id,
    s.media_type,
    s.media_mime,
    s.media_size_bytes,
    s.media_name,
    s.caption,
    s.duration_ms,
    s.created_at,
    s.expires_at,
    u.user_id AS author_user_id,
    u.display_name AS author_display_name,
    u.avatar_file AS author_avatar_file,
    u.is_bot AS author_is_bot,
    EXISTS (
      SELECT 1 FROM status_views sv
      WHERE sv.status_id = s.id AND sv.viewer_uid = ?
    ) AS viewed_by_me,
    (
      SELECT COUNT(*) FROM status_views sv
      WHERE sv.status_id = s.id AND sv.viewer_uid != s.author_uid
    ) AS view_count
  FROM status_updates s
  JOIN users u ON u.uid = s.author_uid
  WHERE s.conversation_id IS NULL
    AND s.expires_at > ?
    AND u.approved = 1
    AND NOT EXISTS (
      SELECT 1 FROM user_blocks b
      WHERE (b.blocker_uid = ? AND b.blocked_uid = s.author_uid)
         OR (b.blocker_uid = s.author_uid AND b.blocked_uid = ?)
    )
  ORDER BY s.created_at ASC
  LIMIT 600
`);

const stmtListVisibleGroupStatuses = db.prepare(`
  SELECT
    s.id,
    s.author_uid,
    s.conversation_id,
    s.media_type,
    s.media_mime,
    s.media_size_bytes,
    s.media_name,
    s.caption,
    s.duration_ms,
    s.created_at,
    s.expires_at,
    u.user_id AS author_user_id,
    u.display_name AS author_display_name,
    u.is_bot AS author_is_bot,
    c.name AS conv_name,
    c.type AS conv_type,
    c.avatar_file AS conv_avatar_file,
    c.created_by AS conv_created_by,
    EXISTS (
      SELECT 1 FROM status_views sv
      WHERE sv.status_id = s.id AND sv.viewer_uid = ?
    ) AS viewed_by_me,
    (
      SELECT COUNT(*) FROM status_views sv
      WHERE sv.status_id = s.id AND sv.viewer_uid != s.author_uid
    ) AS view_count
  FROM status_updates s
  JOIN users u ON u.uid = s.author_uid
  JOIN conversations c ON c.id = s.conversation_id
  JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.uid = ?
  WHERE s.conversation_id IS NOT NULL
    AND c.type IN ('group', 'channel')
    AND s.expires_at > ?
    AND u.approved = 1
    AND (? IS NULL OR s.conversation_id = ?)
    AND NOT EXISTS (
      SELECT 1 FROM user_blocks b
      WHERE (b.blocker_uid = ? AND b.blocked_uid = s.author_uid)
         OR (b.blocker_uid = s.author_uid AND b.blocked_uid = ?)
    )
  ORDER BY s.created_at ASC
  LIMIT 600
`);

const stmtInsertStatusView = db.prepare(`
  INSERT OR IGNORE INTO status_views (status_id, viewer_uid, viewed_at)
  VALUES (?, ?, ?)
`);

const stmtListStatusViewers = db.prepare(`
  SELECT
    u.uid,
    u.user_id,
    u.display_name,
    u.is_bot,
    sv.viewed_at
  FROM status_views sv
  JOIN users u ON u.uid = sv.viewer_uid
  WHERE sv.status_id = ? AND u.approved = 1 AND sv.viewer_uid != ?
  ORDER BY sv.viewed_at DESC
  LIMIT ?
`);

const stmtDeleteStatusById = db.prepare('DELETE FROM status_updates WHERE id = ?');

const stmtListExpiredStatusFiles = db.prepare(
  'SELECT id, media_file FROM status_updates WHERE expires_at <= ?',
);

export interface StatusMediaMeta {
  id: string;
  authorUid: string;
  authorApproved: boolean;
  conversationId: string | null;
  convCreatedBy: string | null;
  mediaType: StatusMediaType;
  mediaFile: string;
  mediaMime: string;
  mediaSizeBytes: number;
  expiresAt: number;
}

export function getStatusMediaMeta(statusId: string): StatusMediaMeta | null {
  const row = stmtGetStatusRaw.get(statusId) as
    | {
        id: string;
        author_uid: string;
        author_approved: number;
        conversation_id: string | null;
        conv_created_by: string | null;
        media_type: StatusMediaType;
        media_file: string;
        media_mime: string;
        media_size_bytes: number;
        expires_at: number;
      }
    | undefined;
  if (!row) return null;
  return {
    id: row.id,
    authorUid: row.author_uid,
    authorApproved: row.author_approved === 1,
    conversationId: row.conversation_id,
    convCreatedBy: row.conv_created_by,
    mediaType: row.media_type,
    mediaFile: row.media_file,
    mediaMime: row.media_mime,
    mediaSizeBytes: row.media_size_bytes,
    expiresAt: row.expires_at,
  };
}

export function createStatusUpdate(params: {
  authorUid: string;
  authorIsAdmin: boolean;
  conversationId: string | null;
  mediaType: StatusMediaType;
  mediaFile: string;
  mediaMime: string;
  mediaSizeBytes: number;
  mediaName: string | null;
  caption: string;
  durationMs: number;
}): StatusUpdateItem {
  const now = Date.now();
  const expiresAt = now + STATUS_TTL_MS;
  const author = stmtFindUserByUid.get(params.authorUid) as UserRow | undefined;
  if (!author || author.approved !== 1) {
    throw Object.assign(new Error('Account is not approved to post status updates.'), {
      statusCode: 403,
    });
  }

  let convName: string | null = null;
  let convType: 'channel' | 'group' | null = null;
  let convAvatarFile: string | null = null;

  if (params.conversationId) {
    const conv = stmtGetConversationById.get(params.conversationId) as
      | {
          id: string;
          type: 'channel' | 'group' | 'dm';
          name: string;
          avatar_file: string | null;
        }
      | undefined;
    if (!conv || conv.type === 'dm') {
      throw Object.assign(new Error('Group not found.'), { statusCode: 404 });
    }
    if (!isConversationMember(conv.id, params.authorUid)) {
      throw Object.assign(new Error('You must be a member of this group to post a status.'), {
        statusCode: 403,
      });
    }
    const existingCount = (
      stmtCountActiveGroupStatusesByAuthor.get(params.authorUid, conv.id, now) as { count: number }
    ).count;
    if (existingCount >= MAX_ACTIVE_STATUSES_PER_SCOPE) {
      throw Object.assign(
        new Error(
          `You can have up to ${MAX_ACTIVE_STATUSES_PER_SCOPE} active status updates in this group at once.`,
        ),
        { statusCode: 429 },
      );
    }
    convName = conv.name;
    convType = conv.type;
    convAvatarFile = conv.avatar_file;
  } else {
    const existingCount = (
      stmtCountActiveProfileStatuses.get(params.authorUid, now) as { count: number }
    ).count;
    if (existingCount >= MAX_ACTIVE_STATUSES_PER_SCOPE) {
      throw Object.assign(
        new Error(
          `You can have up to ${MAX_ACTIVE_STATUSES_PER_SCOPE} active profile status updates at once.`,
        ),
        { statusCode: 429 },
      );
    }
  }

  const safeDuration =
    params.mediaType === 'image'
      ? 5000
      : Math.min(Math.max(Math.round(params.durationMs || 15000), 2000), 60000);
  const id = generateId('sts');

  stmtInsertStatusUpdate.run(
    id,
    params.authorUid,
    params.conversationId,
    params.mediaType,
    params.mediaFile,
    params.mediaMime,
    params.mediaSizeBytes,
    params.mediaName,
    params.caption.slice(0, 300),
    safeDuration,
    now,
    expiresAt,
  );

  return {
    id,
    scope: params.conversationId ? 'group' : 'profile',
    authorUid: author.uid,
    authorUserId: author.user_id,
    authorDisplayName: author.display_name,
    authorIsBot: author.is_bot === 1,
    conversationId: params.conversationId,
    conversationName: convName,
    conversationType: convType,
    conversationAvatarFile: convAvatarFile,
    mediaType: params.mediaType,
    mediaMime: params.mediaMime,
    mediaSizeBytes: params.mediaSizeBytes,
    mediaName: params.mediaName,
    caption: params.caption.slice(0, 300),
    durationMs: safeDuration,
    createdAt: now,
    expiresAt,
    viewedByMe: true,
    viewCount: 0,
    canDelete: true,
    canViewViewers: true,
  };
}

export function canViewerAccessStatus(
  meta: StatusMediaMeta,
  viewerUid: string,
): { allowed: boolean; statusCode: number; error: string } {
  const now = Date.now();
  if (meta.expiresAt <= now) {
    return { allowed: false, statusCode: 410, error: 'This status update has expired.' };
  }
  if (!meta.authorApproved) {
    return { allowed: false, statusCode: 404, error: 'Status update not found.' };
  }
  if (meta.authorUid !== viewerUid) {
    const block = getBlockStatusBetween(viewerUid, meta.authorUid);
    if (block.blockedByMe || block.blockedMe) {
      return { allowed: false, statusCode: 403, error: 'You cannot view this status update.' };
    }
  }
  if (meta.conversationId) {
    if (!isConversationMember(meta.conversationId, viewerUid)) {
      return { allowed: false, statusCode: 403, error: 'You are not a member of this group.' };
    }
  } else if (meta.authorUid !== viewerUid) {
    const authorRow = stmtFindUserByUid.get(meta.authorUid) as UserRow | undefined;
    const statusVis = normalizeVisibility(authorRow?.pref_status);
    if (!canViewerSeePrivacyField(meta.authorUid, viewerUid, statusVis)) {
      return { allowed: false, statusCode: 403, error: 'You cannot view this status update.' };
    }
  }
  return { allowed: true, statusCode: 200, error: '' };
}

export function listVisibleStatusFeed(
  viewerUid: string,
  viewerIsAdmin: boolean,
  options: { scope?: 'all' | 'profile' | 'group'; conversationId?: string | null } = {},
): StatusFeedResponse {
  const now = Date.now();
  const scope = options.scope ?? 'all';
  const targetConvId = options.conversationId ?? null;
  const sharedContacts = new Set(
    (stmtListSharedContactUids.all(viewerUid, viewerUid) as Array<{ uid: string }>).map(
      (r) => r.uid,
    ),
  );
  const statusVisCache = new Map<string, PrivacyVisibility>();

  const profileStories: StatusGroup[] = [];
  if (scope === 'all' || scope === 'profile') {
    const rows = stmtListVisibleProfileStatuses.all(viewerUid, now, viewerUid, viewerUid) as Array<{
      id: string;
      author_uid: string;
      conversation_id: null;
      media_type: StatusMediaType;
      media_mime: string;
      media_size_bytes: number;
      media_name: string | null;
      caption: string;
      duration_ms: number;
      created_at: number;
      expires_at: number;
      author_user_id: string;
      author_display_name: string;
      author_avatar_file?: string | null;
      author_is_bot: number;
      viewed_by_me: number;
      view_count: number;
    }>;

    const byUser = new Map<string, StatusGroup>();
    for (const r of rows) {
      const isSelf = r.author_uid === viewerUid;
      if (!isSelf) {
        let vis = statusVisCache.get(r.author_uid);
        if (!vis) {
          const authorRow = stmtFindUserByUid.get(r.author_uid) as UserRow | undefined;
          vis = normalizeVisibility(authorRow?.pref_status);
          statusVisCache.set(r.author_uid, vis);
        }
        if (!canViewerSeePrivacyField(r.author_uid, viewerUid, vis, sharedContacts)) {
          continue;
        }
      }
      const viewedByMe = isSelf ? true : r.viewed_by_me === 1;
      const canManage = isSelf || viewerIsAdmin;
      const item: StatusUpdateItem = {
        id: r.id,
        scope: 'profile',
        authorUid: r.author_uid,
        authorUserId: r.author_user_id,
        authorDisplayName: r.author_display_name,
        authorAvatarFile: r.author_avatar_file ?? null,
        authorIsBot: r.author_is_bot === 1,
        conversationId: null,
        conversationName: null,
        conversationType: null,
        conversationAvatarFile: null,
        mediaType: r.media_type,
        mediaMime: r.media_mime,
        mediaSizeBytes: r.media_size_bytes,
        mediaName: r.media_name,
        caption: r.caption,
        durationMs: r.duration_ms,
        createdAt: r.created_at,
        expiresAt: r.expires_at,
        viewedByMe,
        viewCount: canManage ? r.view_count : 0,
        canDelete: canManage,
        canViewViewers: canManage,
      };
      let grp = byUser.get(r.author_uid);
      if (!grp) {
        grp = {
          key: `user:${r.author_uid}`,
          scope: 'profile',
          ownerUid: r.author_uid,
          ownerUserId: r.author_user_id,
          conversationId: null,
          conversationType: null,
          label: r.author_display_name,
          subtitle: `@${r.author_user_id}`,
          avatarFile: r.author_avatar_file ?? null,
          isSelf,
          latestAt: r.created_at,
          totalCount: 0,
          unseenCount: 0,
          hasUnseen: false,
          items: [],
        };
        byUser.set(r.author_uid, grp);
      }
      grp.items.push(item);
      grp.totalCount += 1;
      if (!viewedByMe) {
        grp.unseenCount += 1;
        grp.hasUnseen = true;
      }
      if (r.created_at > grp.latestAt) grp.latestAt = r.created_at;
    }

    profileStories.push(
      ...Array.from(byUser.values()).sort((a, b) => {
        if (a.isSelf !== b.isSelf) return a.isSelf ? -1 : 1;
        if (a.hasUnseen !== b.hasUnseen) return a.hasUnseen ? -1 : 1;
        return b.latestAt - a.latestAt;
      }),
    );
  }

  const groupStories: StatusGroup[] = [];
  if (scope === 'all' || scope === 'group') {
    const rows = stmtListVisibleGroupStatuses.all(
      viewerUid,
      viewerUid,
      now,
      targetConvId,
      targetConvId,
      viewerUid,
      viewerUid,
    ) as Array<{
      id: string;
      author_uid: string;
      conversation_id: string;
      media_type: StatusMediaType;
      media_mime: string;
      media_size_bytes: number;
      media_name: string | null;
      caption: string;
      duration_ms: number;
      created_at: number;
      expires_at: number;
      author_user_id: string;
      author_display_name: string;
      author_is_bot: number;
      conv_name: string;
      conv_type: 'channel' | 'group';
      conv_avatar_file: string | null;
      conv_created_by: string | null;
      viewed_by_me: number;
      view_count: number;
    }>;

    const byConv = new Map<string, StatusGroup>();
    for (const r of rows) {
      const isAuthor = r.author_uid === viewerUid;
      const isGroupManager = viewerIsAdmin || r.conv_created_by === viewerUid;
      const canManage = isAuthor || isGroupManager;
      const viewedByMe = isAuthor ? true : r.viewed_by_me === 1;
      const item: StatusUpdateItem = {
        id: r.id,
        scope: 'group',
        authorUid: r.author_uid,
        authorUserId: r.author_user_id,
        authorDisplayName: r.author_display_name,
        authorIsBot: r.author_is_bot === 1,
        conversationId: r.conversation_id,
        conversationName: r.conv_name,
        conversationType: r.conv_type,
        conversationAvatarFile: r.conv_avatar_file,
        mediaType: r.media_type,
        mediaMime: r.media_mime,
        mediaSizeBytes: r.media_size_bytes,
        mediaName: r.media_name,
        caption: r.caption,
        durationMs: r.duration_ms,
        createdAt: r.created_at,
        expiresAt: r.expires_at,
        viewedByMe,
        viewCount: canManage ? r.view_count : 0,
        canDelete: canManage,
        canViewViewers: canManage,
      };

      let grp = byConv.get(r.conversation_id);
      if (!grp) {
        grp = {
          key: `conv:${r.conversation_id}`,
          scope: 'group',
          ownerUid: null,
          ownerUserId: null,
          conversationId: r.conversation_id,
          conversationType: r.conv_type,
          label: r.conv_type === 'channel' ? `#${r.conv_name}` : r.conv_name,
          subtitle: r.conv_type === 'channel' ? 'Channel status' : 'Group status',
          avatarFile: r.conv_avatar_file,
          isSelf: false,
          latestAt: r.created_at,
          totalCount: 0,
          unseenCount: 0,
          hasUnseen: false,
          items: [],
        };
        byConv.set(r.conversation_id, grp);
      }
      grp.items.push(item);
      grp.totalCount += 1;
      if (!viewedByMe) {
        grp.unseenCount += 1;
        grp.hasUnseen = true;
      }
      if (r.created_at > grp.latestAt) grp.latestAt = r.created_at;
    }

    groupStories.push(
      ...Array.from(byConv.values()).sort((a, b) => {
        if (a.hasUnseen !== b.hasUnseen) return a.hasUnseen ? -1 : 1;
        return b.latestAt - a.latestAt;
      }),
    );
  }

  return { profileStories, groupStories };
}

export function recordStatusView(
  statusId: string,
  viewerUid: string,
): { recorded: boolean; authorUid: string; conversationId: string | null } {
  const meta = getStatusMediaMeta(statusId);
  if (!meta) {
    throw Object.assign(new Error('Status update not found.'), { statusCode: 404 });
  }
  const access = canViewerAccessStatus(meta, viewerUid);
  if (!access.allowed) {
    throw Object.assign(new Error(access.error), { statusCode: access.statusCode });
  }
  if (meta.authorUid === viewerUid) {
    return { recorded: false, authorUid: meta.authorUid, conversationId: meta.conversationId };
  }
  const info = stmtInsertStatusView.run(statusId, viewerUid, Date.now());
  return {
    recorded: info.changes > 0,
    authorUid: meta.authorUid,
    conversationId: meta.conversationId,
  };
}

export function listStatusViewers(
  statusId: string,
  actorUid: string,
  actorIsAdmin: boolean,
  limit: number = 100,
): StatusViewerRecord[] {
  const meta = getStatusMediaMeta(statusId);
  if (!meta || meta.expiresAt <= Date.now()) {
    throw Object.assign(new Error('Status update not found.'), { statusCode: 404 });
  }
  const isAuthor = meta.authorUid === actorUid;
  const isGroupManager =
    meta.conversationId !== null && (actorIsAdmin || meta.convCreatedBy === actorUid);
  if (!isAuthor && !actorIsAdmin && !isGroupManager) {
    throw Object.assign(new Error('Only the author or group manager can see status viewers.'), {
      statusCode: 403,
    });
  }
  const safeLimit = Math.min(Math.max(1, limit), 200);
  const rows = stmtListStatusViewers.all(statusId, meta.authorUid, safeLimit) as Array<{
    uid: string;
    user_id: string;
    display_name: string;
    is_bot: number;
    viewed_at: number;
  }>;
  return rows.map((r) => ({
    uid: r.uid,
    userId: r.user_id,
    displayName: r.display_name,
    isBot: r.is_bot === 1,
    viewedAt: r.viewed_at,
  }));
}

export const deleteStatusUpdate = db.transaction(
  (
    statusId: string,
    actorUid: string,
    actorIsAdmin: boolean,
  ): { id: string; conversationId: string | null; mediaFile: string } => {
    const meta = getStatusMediaMeta(statusId);
    if (!meta) {
      throw Object.assign(new Error('Status update not found.'), { statusCode: 404 });
    }
    const isAuthor = meta.authorUid === actorUid;
    const isGroupManager =
      meta.conversationId !== null && (actorIsAdmin || meta.convCreatedBy === actorUid);
    if (!isAuthor && !actorIsAdmin && !isGroupManager) {
      throw Object.assign(new Error('You do not have permission to delete this status update.'), {
        statusCode: 403,
      });
    }
    stmtDeleteStatusById.run(statusId);
    return {
      id: meta.id,
      conversationId: meta.conversationId,
      mediaFile: meta.mediaFile,
    };
  },
);

export const pruneExpiredStatuses = db.transaction((): string[] => {
  const now = Date.now();
  const expired = stmtListExpiredStatusFiles.all(now) as Array<{ id: string; media_file: string }>;
  if (expired.length === 0) return [];
  for (const row of expired) {
    stmtDeleteStatusById.run(row.id);
  }
  return expired.map((r) => r.media_file);
});

