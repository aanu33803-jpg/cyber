import type {
  ActiveGroupCallSummary,
  AdminUserRecord,
  AutoReplySettings,
  BlockedUserRecord,
  BotVoiceName,
  CallLogRecord,
  ChatMessage,
  ConversationSummary,
  DirectoryUser,
  GroupInviteInfo,
  GroupInvitePreview,
  ModerationLogEntry,
  PaginatedMembersResponse,
  StatusFeedResponse,
  StatusUpdateItem,
  StatusViewerRecord,
  UserPreferences,
  UserProfileDetail,
  UserReportRecord,
  UserSelf,
} from '../types';

export interface BotVoiceTurnResponse {
  userTranscript: string;
  replyText: string;
  audioBase64: string | null;
  audioMime: string | null;
  durationMs: number;
  voiceName: BotVoiceName;
  userMessage?: ChatMessage;
  botMessage?: ChatMessage;
}

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(
  path: string,
  options: {
    method?: string;
    token?: string | null;
    body?: unknown;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(path, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  let data: unknown = null;
  const contentType = res.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    data = await res.json();
  }

  if (!res.ok) {
    const message =
      typeof data === 'object' &&
      data !== null &&
      'error' in data &&
      typeof (data as { error: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Request failed (${res.status})`;
    throw new ApiError(message, res.status);
  }

  return data as T;
}

export const api = {
  getAuthStatus(): Promise<{
    hasUsers: boolean;
    emailDeliveryConfigured: boolean;
    ownerRecoveryConfigured: boolean;
    googleAuthEnabled: boolean;
  }> {
    return request('/api/auth/status');
  },

  signup(payload: {
    email: string;
    password: string;
    userId: string;
    displayName?: string;
  }): Promise<{ token: string; user: UserSelf; isFirstUser: boolean }> {
    return request('/api/auth/signup', { method: 'POST', body: payload });
  },

  login(payload: {
    email: string;
    password: string;
  }): Promise<{ token: string; user: UserSelf }> {
    return request('/api/auth/login', { method: 'POST', body: payload });
  },

  googleAuth(payload: {
    accessToken: string;
    firebaseIdToken: string;
    userId?: string;
    displayName?: string;
  }): Promise<
    | {
        needsHandle: true;
        email: string;
        displayName: string;
        suggestedUserId: string;
      }
    | {
        needsHandle: false;
        token: string;
        user: UserSelf;
        linked?: boolean;
        isFirstUser?: boolean;
      }
  > {
    return request('/api/auth/google', {
      method: 'POST',
      token: payload.accessToken,
      body: {
        firebaseIdToken: payload.firebaseIdToken,
        userId: payload.userId,
        displayName: payload.displayName,
      },
    });
  },

  logout(token: string): Promise<{ ok: true }> {
    return request('/api/auth/logout', { method: 'POST', token });
  },

  getMe(token: string): Promise<{ user: UserSelf }> {
    return request('/api/auth/me', { token });
  },

  requestPasswordReset(
    email: string,
  ): Promise<{ ok: true; delivery: 'email' | 'admin'; message: string }> {
    return request('/api/auth/password-reset/request', {
      method: 'POST',
      body: { email },
    });
  },

  verifyPasswordResetCode(email: string, code: string): Promise<{ valid: boolean }> {
    return request('/api/auth/password-reset/verify', {
      method: 'POST',
      body: { email, code },
    });
  },

  confirmPasswordReset(payload: {
    email: string;
    code: string;
    newPassword: string;
    mode: 'code' | 'recovery_key' | 'owner_passcode';
  }): Promise<{ ok: true }> {
    return request('/api/auth/password-reset/confirm', {
      method: 'POST',
      body: payload,
    });
  },

  changePassword(
    token: string,
    payload: { currentPassword: string; newPassword: string },
  ): Promise<{ ok: true }> {
    return request('/api/auth/change-password', {
      method: 'POST',
      token,
      body: payload,
    });
  },

  generateRecoveryKey(token: string, currentPassword: string): Promise<{ recoveryKey: string }> {
    return request('/api/auth/recovery-key', {
      method: 'POST',
      token,
      body: { currentPassword },
    });
  },

  getAutoReplySettings(token: string): Promise<{ settings: AutoReplySettings }> {
    return request('/api/settings/auto-reply', { token });
  },

  updateAutoReplySettings(
    token: string,
    settings: AutoReplySettings,
  ): Promise<{ settings: AutoReplySettings }> {
    return request('/api/settings/auto-reply', {
      method: 'PATCH',
      token,
      body: settings,
    });
  },

  updatePreferences(
    token: string,
    partial: Partial<UserPreferences>,
  ): Promise<{ user: UserSelf }> {
    return request('/api/settings/preferences', {
      method: 'PATCH',
      token,
      body: partial,
    });
  },

  listBlockedUsers(token: string): Promise<{ blocked: BlockedUserRecord[] }> {
    return request('/api/blocks', { token });
  },

  listUsers(token: string): Promise<{ users: DirectoryUser[] }> {
    return request('/api/users', { token });
  },

  getUserProfile(token: string, uidOrHandle: string): Promise<{ profile: UserProfileDetail }> {
    return request(`/api/users/${encodeURIComponent(uidOrHandle)}/profile`, { token });
  },

  updateProfile(
    token: string,
    payload: { displayName?: string; bio?: string; wallpaper?: string },
  ): Promise<{ user: UserSelf }> {
    return request('/api/profile', { method: 'PATCH', token, body: payload });
  },

  async uploadProfileWallpaper(token: string, file: File): Promise<{ user: UserSelf }> {
    const rawMime = (file.type || '').split(';')[0].trim().toLowerCase();
    const baseMime =
      rawMime === 'image/jpg'
        ? 'image/jpeg'
        : rawMime === 'image/jpeg' || rawMime === 'image/png' || rawMime === 'image/webp'
          ? rawMime
          : file.name.toLowerCase().endsWith('.png')
            ? 'image/png'
            : file.name.toLowerCase().endsWith('.webp')
              ? 'image/webp'
              : 'image/jpeg';
    const res = await fetch('/api/profile/wallpaper', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': baseMime,
      },
      body: file,
    });
    let data: unknown = null;
    if ((res.headers.get('content-type') ?? '').includes('application/json')) {
      data = await res.json();
    }
    if (!res.ok) {
      const message =
        typeof data === 'object' &&
        data !== null &&
        'error' in data &&
        typeof (data as { error: unknown }).error === 'string'
          ? (data as { error: string }).error
          : `Failed to upload wallpaper (${res.status})`;
      throw new ApiError(message, res.status);
    }
    return data as { user: UserSelf };
  },

  async uploadProfileAvatar(token: string, file: File): Promise<{ user: UserSelf }> {
    const rawMime = (file.type || '').split(';')[0].trim().toLowerCase();
    const baseMime =
      rawMime === 'image/jpg'
        ? 'image/jpeg'
        : rawMime === 'image/jpeg' || rawMime === 'image/png' || rawMime === 'image/webp'
          ? rawMime
          : file.name.toLowerCase().endsWith('.png')
            ? 'image/png'
            : file.name.toLowerCase().endsWith('.webp')
              ? 'image/webp'
              : 'image/jpeg';
    const res = await fetch('/api/profile/avatar', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': baseMime,
      },
      body: file,
    });
    let data: unknown = null;
    if ((res.headers.get('content-type') ?? '').includes('application/json')) {
      data = await res.json();
    }
    if (!res.ok) {
      const message =
        typeof data === 'object' &&
        data !== null &&
        'error' in data &&
        typeof (data as { error: unknown }).error === 'string'
          ? (data as { error: string }).error
          : `Failed to upload profile picture (${res.status})`;
      throw new ApiError(message, res.status);
    }
    return data as { user: UserSelf };
  },

  deleteProfileAvatar(token: string): Promise<{ user: UserSelf }> {
    return request('/api/profile/avatar', { method: 'DELETE', token });
  },

  async uploadAdminBotAvatar(
    token: string,
    file: File,
  ): Promise<{ avatarFile: string; user: UserSelf }> {
    const rawMime = (file.type || '').split(';')[0].trim().toLowerCase();
    const baseMime =
      rawMime === 'image/jpg'
        ? 'image/jpeg'
        : rawMime === 'image/jpeg' || rawMime === 'image/png' || rawMime === 'image/webp'
          ? rawMime
          : file.name.toLowerCase().endsWith('.png')
            ? 'image/png'
            : file.name.toLowerCase().endsWith('.webp')
              ? 'image/webp'
              : 'image/jpeg';
    const res = await fetch('/api/admin/bot/avatar', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': baseMime,
      },
      body: file,
    });
    let data: unknown = null;
    if ((res.headers.get('content-type') ?? '').includes('application/json')) {
      data = await res.json();
    }
    if (!res.ok) {
      const message =
        typeof data === 'object' &&
        data !== null &&
        'error' in data &&
        typeof (data as { error: unknown }).error === 'string'
          ? (data as { error: string }).error
          : `Failed to update Mia's profile picture (${res.status})`;
      throw new ApiError(message, res.status);
    }
    return data as { avatarFile: string; user: UserSelf };
  },

  deleteAdminBotAvatar(token: string): Promise<{ avatarFile: null; user: UserSelf }> {
    return request('/api/admin/bot/avatar', { method: 'DELETE', token });
  },

  blockUser(token: string, uid: string): Promise<{ ok: true }> {
    return request(`/api/users/${encodeURIComponent(uid)}/block`, { method: 'POST', token });
  },

  unblockUser(token: string, uid: string): Promise<{ ok: true }> {
    return request(`/api/users/${encodeURIComponent(uid)}/block`, { method: 'DELETE', token });
  },

  reportUser(
    token: string,
    payload: {
      reportedUid: string;
      reason: 'spam' | 'harassment' | 'inappropriate_media' | 'impersonation' | 'scam' | 'other';
      details?: string;
      conversationId?: string | null;
      messageId?: string | null;
    },
  ): Promise<{ report: { id: string; createdAt: number } }> {
    return request('/api/reports', { method: 'POST', token, body: payload });
  },

  listAdminUsers(token: string): Promise<{ users: AdminUserRecord[] }> {
    return request('/api/admin/users', { token });
  },

  listAdminReports(token: string): Promise<{ reports: UserReportRecord[] }> {
    return request('/api/admin/reports', { token });
  },

  updateAdminReportStatus(
    token: string,
    reportId: string,
    status: 'reviewed' | 'dismissed',
  ): Promise<{ ok: true }> {
    return request(`/api/admin/reports/${encodeURIComponent(reportId)}`, {
      method: 'PATCH',
      token,
      body: { status },
    });
  },

  approveUser(token: string, uid: string): Promise<{ user: UserSelf }> {
    return request(`/api/admin/users/${encodeURIComponent(uid)}/approve`, {
      method: 'POST',
      token,
    });
  },

  revokeUser(token: string, uid: string): Promise<{ user: UserSelf }> {
    return request(`/api/admin/users/${encodeURIComponent(uid)}/revoke`, {
      method: 'POST',
      token,
    });
  },

  setUserRole(token: string, uid: string, isAdmin: boolean): Promise<{ user: UserSelf }> {
    return request(`/api/admin/users/${encodeURIComponent(uid)}/role`, {
      method: 'POST',
      token,
      body: { isAdmin },
    });
  },

  issueAdminResetCode(
    token: string,
    uid: string,
  ): Promise<{ code: string; expiresAt: number; userId: string; email: string }> {
    return request(`/api/admin/users/${encodeURIComponent(uid)}/reset-code`, {
      method: 'POST',
      token,
    });
  },

  dismissAdminResetRequest(token: string, uid: string): Promise<{ ok: true }> {
    return request(`/api/admin/users/${encodeURIComponent(uid)}/reset-request`, {
      method: 'DELETE',
      token,
    });
  },

  deleteUser(token: string, uid: string): Promise<{ ok: true }> {
    return request(`/api/admin/users/${encodeURIComponent(uid)}`, {
      method: 'DELETE',
      token,
    });
  },

  listConversations(token: string): Promise<{ conversations: ConversationSummary[] }> {
    return request('/api/conversations', { token });
  },

  startDm(token: string, targetUserId: string): Promise<{ conversationId: string }> {
    return request('/api/conversations/dm', {
      method: 'POST',
      token,
      body: { targetUserId },
    });
  },

  createGroup(
    token: string,
    payload: {
      name: string;
      topic?: string;
      memberUserIds: string[];
      wallpaper?: string;
      includeBot?: boolean;
      botModerationEnabled?: boolean;
      botChatEnabled?: boolean;
      botPrompt?: string;
      botVoiceEnabled?: boolean;
      botVoiceName?: BotVoiceName;
      restrictedKeywords?: string;
    },
  ): Promise<{ conversationId: string }> {
    return request('/api/conversations/group', {
      method: 'POST',
      token,
      body: payload,
    });
  },

  updateConversation(
    token: string,
    conversationId: string,
    payload: {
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
  ): Promise<{ ok: true }> {
    return request(`/api/conversations/${encodeURIComponent(conversationId)}`, {
      method: 'PATCH',
      token,
      body: payload,
    });
  },

  async uploadConversationWallpaper(
    token: string,
    conversationId: string,
    file: File,
  ): Promise<{ wallpaper: string }> {
    const baseMime = (file.type || 'image/jpeg').split(';')[0].trim().toLowerCase();
    const res = await fetch(
      `/api/conversations/${encodeURIComponent(conversationId)}/wallpaper`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': baseMime,
        },
        body: file,
      },
    );
    let data: unknown = null;
    if ((res.headers.get('content-type') ?? '').includes('application/json')) {
      data = await res.json();
    }
    if (!res.ok) {
      const message =
        typeof data === 'object' &&
        data !== null &&
        'error' in data &&
        typeof (data as { error: unknown }).error === 'string'
          ? (data as { error: string }).error
          : `Failed to upload wallpaper (${res.status})`;
      throw new ApiError(message, res.status);
    }
    return data as { wallpaper: string };
  },

  async uploadConversationAvatar(
    token: string,
    conversationId: string,
    file: File,
  ): Promise<{ avatarFile: string }> {
    const baseMime = (file.type || 'image/jpeg').split(';')[0].trim().toLowerCase();
    const res = await fetch(
      `/api/conversations/${encodeURIComponent(conversationId)}/avatar`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': baseMime,
        },
        body: file,
      },
    );
    let data: unknown = null;
    if ((res.headers.get('content-type') ?? '').includes('application/json')) {
      data = await res.json();
    }
    if (!res.ok) {
      const message =
        typeof data === 'object' &&
        data !== null &&
        'error' in data &&
        typeof (data as { error: unknown }).error === 'string'
          ? (data as { error: string }).error
          : `Failed to upload group photo (${res.status})`;
      throw new ApiError(message, res.status);
    }
    return data as { avatarFile: string };
  },

  removeConversationAvatar(token: string, conversationId: string): Promise<{ ok: true }> {
    return request(`/api/conversations/${encodeURIComponent(conversationId)}/avatar`, {
      method: 'DELETE',
      token,
    });
  },

  async fetchAvatarBlob(token: string, fileName: string): Promise<Blob> {
    const res = await fetch(`/api/avatars/${encodeURIComponent(fileName)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      throw new ApiError(`Unable to load group photo (${res.status})`, res.status);
    }
    return res.blob();
  },

  getConversationInvite(
    token: string,
    conversationId: string,
  ): Promise<{ invite: GroupInviteInfo | null }> {
    return request(`/api/conversations/${encodeURIComponent(conversationId)}/invite`, { token });
  },

  resetConversationInvite(
    token: string,
    conversationId: string,
  ): Promise<{ invite: GroupInviteInfo }> {
    return request(`/api/conversations/${encodeURIComponent(conversationId)}/invite/reset`, {
      method: 'POST',
      token,
    });
  },

  previewGroupInvite(token: string, code: string): Promise<{ preview: GroupInvitePreview }> {
    return request(`/api/invites/${encodeURIComponent(code)}`, { token });
  },

  joinGroupByInvite(
    token: string,
    code: string,
  ): Promise<{
    conversationId: string;
    alreadyMember: boolean;
    memberCount: number;
    maxMembers: number;
  }> {
    return request(`/api/invites/${encodeURIComponent(code)}/join`, {
      method: 'POST',
      token,
    });
  },

  listCallLogs(
    token: string,
    options: { filter?: 'all' | 'missed'; limit?: number } = {},
  ): Promise<{ calls: CallLogRecord[] }> {
    const params = new URLSearchParams();
    if (options.filter) params.set('filter', options.filter);
    if (options.limit) params.set('limit', String(options.limit));
    const qs = params.toString();
    return request(`/api/calls${qs ? `?${qs}` : ''}`, { token });
  },

  listActiveGroupCalls(token: string): Promise<{ groupCalls: ActiveGroupCallSummary[] }> {
    return request('/api/calls/active', { token });
  },

  async botVoiceTurnAudio(
    token: string,
    conversationId: string,
    payload: {
      blob: Blob;
      mimeType: string;
      durationMs?: number;
      postToChat?: boolean;
      voiceName?: BotVoiceName;
      speakReply?: boolean;
    },
  ): Promise<BotVoiceTurnResponse> {
    const baseMime = (payload.mimeType || 'audio/webm').split(';')[0].trim().toLowerCase();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      'Content-Type': baseMime,
    };
    if (payload.postToChat) headers['X-Post-To-Chat'] = '1';
    if (payload.speakReply === false) headers['X-Speak-Reply'] = '0';
    if (payload.voiceName) headers['X-Voice-Name'] = payload.voiceName;
    if (typeof payload.durationMs === 'number' && Number.isFinite(payload.durationMs)) {
      headers['X-Audio-Duration-Ms'] = String(Math.max(1000, Math.round(payload.durationMs)));
    }
    const res = await fetch(
      `/api/conversations/${encodeURIComponent(conversationId)}/bot/voice`,
      {
        method: 'POST',
        headers,
        body: payload.blob,
      },
    );
    let data: unknown = null;
    if ((res.headers.get('content-type') ?? '').includes('application/json')) {
      data = await res.json();
    }
    if (!res.ok) {
      const message =
        typeof data === 'object' &&
        data !== null &&
        'error' in data &&
        typeof (data as { error: unknown }).error === 'string'
          ? (data as { error: string }).error
          : `Bot voice request failed (${res.status})`;
      throw new ApiError(message, res.status);
    }
    return data as BotVoiceTurnResponse;
  },

  botVoiceTurnText(
    token: string,
    conversationId: string,
    payload: {
      text: string;
      postToChat?: boolean;
      voiceName?: BotVoiceName;
      speakReply?: boolean;
    },
  ): Promise<BotVoiceTurnResponse> {
    return request(`/api/conversations/${encodeURIComponent(conversationId)}/bot/voice`, {
      method: 'POST',
      token,
      body: payload,
    });
  },

  async fetchBotMessageTts(
    token: string,
    messageId: string,
    voiceName?: BotVoiceName,
  ): Promise<Blob> {
    const res = await fetch('/api/bot/tts', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(voiceName ? { messageId, voiceName } : { messageId }),
    });
    if (!res.ok) {
      let msg = `Unable to generate speech (${res.status})`;
      if ((res.headers.get('content-type') ?? '').includes('application/json')) {
        try {
          const data = (await res.json()) as { error?: string };
          if (data.error) msg = data.error;
        } catch {
          // ignore
        }
      }
      throw new ApiError(msg, res.status);
    }
    return res.blob();
  },

  setConversationBot(
    token: string,
    conversationId: string,
    enabled: boolean,
  ): Promise<{ ok: true }> {
    return request(`/api/conversations/${encodeURIComponent(conversationId)}/bot`, {
      method: 'POST',
      token,
      body: { enabled },
    });
  },

  addConversationMember(
    token: string,
    conversationId: string,
    userId: string,
  ): Promise<{ ok: true; uid: string }> {
    return request(`/api/conversations/${encodeURIComponent(conversationId)}/members`, {
      method: 'POST',
      token,
      body: { userId },
    });
  },

  getModerationLogs(
    token: string,
    conversationId: string,
  ): Promise<{ logs: ModerationLogEntry[] }> {
    return request(`/api/conversations/${encodeURIComponent(conversationId)}/moderation-logs`, {
      token,
    });
  },

  getConversationMembers(
    token: string,
    conversationId: string,
    options: { q?: string; limit?: number; offset?: number } = {},
  ): Promise<PaginatedMembersResponse> {
    const params = new URLSearchParams();
    if (options.q && options.q.trim()) params.set('q', options.q.trim());
    if (options.limit) params.set('limit', String(options.limit));
    if (options.offset !== undefined && options.offset > 0) {
      params.set('offset', String(options.offset));
    }
    const qs = params.toString();
    return request(
      `/api/conversations/${encodeURIComponent(conversationId)}/members${qs ? `?${qs}` : ''}`,
      { token },
    );
  },

  getMessages(
    token: string,
    conversationId: string,
    options: { limit?: number; before?: number } = {},
  ): Promise<{ messages: ChatMessage[] }> {
    const params = new URLSearchParams();
    if (options.limit) params.set('limit', String(options.limit));
    if (options.before) params.set('before', String(options.before));
    const qs = params.toString();
    return request(
      `/api/conversations/${encodeURIComponent(conversationId)}/messages${qs ? `?${qs}` : ''}`,
      { token },
    );
  },

  sendMessage(
    token: string,
    conversationId: string,
    payload: { body: string; replyToId?: string | null },
  ): Promise<{ message: ChatMessage }> {
    return request(`/api/conversations/${encodeURIComponent(conversationId)}/messages`, {
      method: 'POST',
      token,
      body: payload,
    });
  },

  async sendVoicemail(
    token: string,
    conversationId: string,
    payload: {
      blob: Blob;
      mimeType: string;
      durationMs: number;
      replyToId?: string | null;
    },
  ): Promise<{ message: ChatMessage }> {
    const baseMime = payload.mimeType.split(';')[0].trim().toLowerCase() || 'audio/webm';
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      'Content-Type': baseMime,
      'X-Audio-Duration-Ms': String(Math.max(1000, Math.round(payload.durationMs))),
    };
    if (payload.replyToId) {
      headers['X-Reply-To-Id'] = payload.replyToId;
    }

    const res = await fetch(
      `/api/conversations/${encodeURIComponent(conversationId)}/voicemail`,
      {
        method: 'POST',
        headers,
        body: payload.blob,
      },
    );

    let data: unknown = null;
    if ((res.headers.get('content-type') ?? '').includes('application/json')) {
      data = await res.json();
    }
    if (!res.ok) {
      const message =
        typeof data === 'object' &&
        data !== null &&
        'error' in data &&
        typeof (data as { error: unknown }).error === 'string'
          ? (data as { error: string }).error
          : `Failed to send voice message (${res.status})`;
      throw new ApiError(message, res.status);
    }
    return data as { message: ChatMessage };
  },

  async fetchVoicemailBlob(token: string, messageId: string): Promise<Blob> {
    const res = await fetch(`/api/voicemails/${encodeURIComponent(messageId)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      throw new ApiError(`Unable to load voice message (${res.status})`, res.status);
    }
    return res.blob();
  },

  async sendMedia(
    token: string,
    conversationId: string,
    payload: {
      file: File;
      caption?: string;
      viewOnce?: boolean;
      replyToId?: string | null;
    },
  ): Promise<{ message: ChatMessage }> {
    const baseMime = (payload.file.type || 'application/octet-stream')
      .split(';')[0]
      .trim()
      .toLowerCase();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      'Content-Type': baseMime,
      'X-Media-Name': encodeURIComponent(payload.file.name || 'media'),
    };
    if (payload.viewOnce) {
      headers['X-View-Once'] = '1';
    }
    if (payload.caption && payload.caption.trim()) {
      headers['X-Caption'] = encodeURIComponent(payload.caption.trim().slice(0, 500));
    }
    if (payload.replyToId) {
      headers['X-Reply-To-Id'] = payload.replyToId;
    }

    const res = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}/media`, {
      method: 'POST',
      headers,
      body: payload.file,
    });

    let data: unknown = null;
    if ((res.headers.get('content-type') ?? '').includes('application/json')) {
      data = await res.json();
    }
    if (!res.ok) {
      const message =
        typeof data === 'object' &&
        data !== null &&
        'error' in data &&
        typeof (data as { error: unknown }).error === 'string'
          ? (data as { error: string }).error
          : `Failed to send media (${res.status})`;
      throw new ApiError(message, res.status);
    }
    return data as { message: ChatMessage };
  },

  async fetchMediaBlob(token: string, messageId: string): Promise<Blob> {
    const res = await fetch(`/api/media/${encodeURIComponent(messageId)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      let msg = `Unable to load media (${res.status})`;
      if ((res.headers.get('content-type') ?? '').includes('application/json')) {
        const data = (await res.json()) as { error?: string };
        if (data.error) msg = data.error;
      }
      throw new ApiError(msg, res.status);
    }
    return res.blob();
  },

  async openViewOnceMedia(token: string, messageId: string): Promise<Blob> {
    const res = await fetch(`/api/media/${encodeURIComponent(messageId)}/open`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      let msg = `Unable to open view-once media (${res.status})`;
      if ((res.headers.get('content-type') ?? '').includes('application/json')) {
        const data = (await res.json()) as { error?: string };
        if (data.error) msg = data.error;
      }
      throw new ApiError(msg, res.status);
    }
    return res.blob();
  },

  async fetchWallpaperBlob(token: string, fileName: string): Promise<Blob> {
    const res = await fetch(`/api/wallpapers/${encodeURIComponent(fileName)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      throw new ApiError(`Unable to load wallpaper (${res.status})`, res.status);
    }
    return res.blob();
  },

  moderateMessage(
    token: string,
    messageId: string,
    reason?: string,
  ): Promise<{ ok: true; noticeMessage: ChatMessage }> {
    return request(`/api/messages/${encodeURIComponent(messageId)}/moderate`, {
      method: 'POST',
      token,
      body: reason ? { reason } : {},
    });
  },

  markRead(token: string, conversationId: string): Promise<{ ok: true }> {
    return request(`/api/conversations/${encodeURIComponent(conversationId)}/read`, {
      method: 'POST',
      token,
    });
  },

  editMessage(
    token: string,
    messageId: string,
    body: string,
  ): Promise<{ message: ChatMessage }> {
    return request(`/api/messages/${encodeURIComponent(messageId)}`, {
      method: 'PATCH',
      token,
      body: { body },
    });
  },

  deleteMessage(token: string, messageId: string): Promise<{ ok: true }> {
    return request(`/api/messages/${encodeURIComponent(messageId)}`, {
      method: 'DELETE',
      token,
    });
  },

  listStatuses(
    token: string,
    options: { scope?: 'all' | 'profile' | 'group'; conversationId?: string } = {},
  ): Promise<StatusFeedResponse> {
    const params = new URLSearchParams();
    if (options.scope) params.set('scope', options.scope);
    if (options.conversationId) params.set('conversationId', options.conversationId);
    const qs = params.toString();
    return request(`/api/statuses${qs ? `?${qs}` : ''}`, { token });
  },

  async uploadStatus(
    token: string,
    payload: {
      file: File;
      conversationId?: string | null;
      caption?: string;
      durationMs?: number;
    },
  ): Promise<{ status: StatusUpdateItem }> {
    const baseMime = (payload.file.type || 'application/octet-stream')
      .split(';')[0]
      .trim()
      .toLowerCase();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      'Content-Type': baseMime,
    };
    if (payload.conversationId) {
      headers['X-Conversation-Id'] = payload.conversationId;
    }
    if (payload.caption && payload.caption.trim()) {
      headers['X-Caption'] = encodeURIComponent(payload.caption.trim().slice(0, 300));
    }
    if (payload.file.name) {
      headers['X-Media-Name'] = encodeURIComponent(payload.file.name.slice(0, 140));
    }
    if (typeof payload.durationMs === 'number' && Number.isFinite(payload.durationMs)) {
      headers['X-Duration-Ms'] = String(Math.round(payload.durationMs));
    }

    const res = await fetch('/api/statuses', {
      method: 'POST',
      headers,
      body: payload.file,
    });

    let data: unknown = null;
    if ((res.headers.get('content-type') ?? '').includes('application/json')) {
      data = await res.json();
    }
    if (!res.ok) {
      const message =
        typeof data === 'object' &&
        data !== null &&
        'error' in data &&
        typeof (data as { error: unknown }).error === 'string'
          ? (data as { error: string }).error
          : `Failed to post status update (${res.status})`;
      throw new ApiError(message, res.status);
    }
    return data as { status: StatusUpdateItem };
  },

  async fetchStatusMediaBlob(token: string, statusId: string): Promise<Blob> {
    const res = await fetch(`/api/statuses/${encodeURIComponent(statusId)}/media`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      let msg = `Unable to load status (${res.status})`;
      if ((res.headers.get('content-type') ?? '').includes('application/json')) {
        try {
          const data = (await res.json()) as { error?: string };
          if (data.error) msg = data.error;
        } catch {
          // ignore
        }
      }
      throw new ApiError(msg, res.status);
    }
    return res.blob();
  },

  markStatusViewed(token: string, statusId: string): Promise<{ ok: true; recorded: boolean }> {
    return request(`/api/statuses/${encodeURIComponent(statusId)}/view`, {
      method: 'POST',
      token,
    });
  },

  getStatusViewers(token: string, statusId: string): Promise<{ viewers: StatusViewerRecord[] }> {
    return request(`/api/statuses/${encodeURIComponent(statusId)}/viewers`, { token });
  },

  deleteStatus(token: string, statusId: string): Promise<{ ok: true }> {
    return request(`/api/statuses/${encodeURIComponent(statusId)}`, {
      method: 'DELETE',
      token,
    });
  },
};
