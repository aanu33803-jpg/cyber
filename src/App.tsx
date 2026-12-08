/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { AuthView } from './components/AuthView';
import { PendingView } from './components/PendingView';
import { WorkspaceView } from './components/WorkspaceView';
import { api, ApiError } from './lib/api';
import { clearGoogleSession } from './lib/googleAuth';
import type { ServerWsEvent, UserSelf } from './types';

export type ThemeMode = 'light' | 'dark' | 'neon';

const THEME_STORAGE_KEY = 'cyberking_theme_v2';
const INVITE_CODE_PATTERN = /^[A-Za-z0-9_-]{16,48}$/;

function readInitialTheme(): ThemeMode {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'neon' || saved === 'dark' || saved === 'light') return saved;
  } catch {
    // Ignore storage access errors in restricted iframes
  }
  return 'neon';
}

function readInitialInviteCode(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = (params.get('invite') || '').trim();
    if (INVITE_CODE_PATTERN.test(raw)) return raw;
  } catch {
    // Ignore malformed query string
  }
  return null;
}

export default function App() {
  // Keep session token strictly in React memory (never localStorage/sessionStorage).
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserSelf | null>(null);
  const [theme, setTheme] = useState<ThemeMode>(readInitialTheme);
  const [pendingInviteCode, setPendingInviteCode] = useState<string | null>(readInitialInviteCode);
  const [hasUsers, setHasUsers] = useState<boolean | null>(null);
  const [emailDeliveryConfigured, setEmailDeliveryConfigured] = useState(false);
  const [ownerRecoveryConfigured, setOwnerRecoveryConfigured] = useState(false);
  const [googleAuthEnabled, setGoogleAuthEnabled] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listenersRef = useRef<Set<(event: ServerWsEvent) => void>>(new Set());

  // Sync Tailwind v4 `.dark` and `.theme-neon` classes and native color-scheme on <html>
  useEffect(() => {
    const root = document.documentElement;
    const isDarkSurface = theme === 'dark' || theme === 'neon';
    root.classList.toggle('dark', isDarkSurface);
    root.classList.toggle('theme-neon', theme === 'neon');
    root.style.colorScheme = isDarkSurface ? 'dark' : 'light';
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage access errors in restricted iframes
    }
  }, [theme]);

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'neon' ? 'dark' : prev === 'dark' ? 'light' : 'neon'));
  }, []);

  const handleSetTheme = useCallback((next: ThemeMode) => {
    setTheme(next);
  }, []);

  const handleClearPendingInvite = useCallback(() => {
    setPendingInviteCode(null);
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('invite')) {
        url.searchParams.delete('invite');
        window.history.replaceState({}, '', url.pathname + url.search + url.hash);
      }
    } catch {
      // Ignore history API restrictions
    }
  }, []);

  const subscribeWs = useCallback((listener: (event: ServerWsEvent) => void) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const refreshAuthStatus = useCallback(async () => {
    try {
      const res = await api.getAuthStatus();
      setHasUsers(res.hasUsers);
      setEmailDeliveryConfigured(Boolean(res.emailDeliveryConfigured));
      setOwnerRecoveryConfigured(Boolean(res.ownerRecoveryConfigured));
      setGoogleAuthEnabled(Boolean(res.googleAuthEnabled));
    } catch {
      setHasUsers(null);
    }
  }, []);

  useEffect(() => {
    if (!token) {
      void refreshAuthStatus();
    }
  }, [token, refreshAuthStatus]);

  const clearSession = useCallback((notice?: string) => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    setWsConnected(false);
    setToken(null);
    setUser(null);
    if (notice) setAuthNotice(notice);
  }, []);

  // Maintain authenticated WebSocket connection with automatic reconnect
  useEffect(() => {
    if (!token) return;
    let disposed = false;
    let attempt = 0;

    function connect() {
      if (disposed || !token) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(`${protocol}//${window.location.host}/ws`);
      wsRef.current = socket;

      socket.onopen = () => {
        socket.send(JSON.stringify({ type: 'auth', token }));
      };

      socket.onmessage = (event) => {
        let parsed: ServerWsEvent;
        try {
          parsed = JSON.parse(String(event.data)) as ServerWsEvent;
        } catch {
          return;
        }

        if (parsed.type === 'auth:ok') {
          attempt = 0;
          setWsConnected(true);
          setUser(parsed.user);
          return;
        }

        if (parsed.type === 'user:status') {
          setUser((prev) =>
            prev ? { ...prev, approved: parsed.approved, isAdmin: parsed.isAdmin } : prev,
          );
          return;
        }

        if (parsed.type === 'user:deleted') {
          clearSession('Your account request was declined or removed by an administrator.');
          return;
        }

        for (const listener of listenersRef.current) {
          listener(parsed);
        }
      };

      socket.onclose = (ev) => {
        setWsConnected(false);
        if (disposed) return;
        if (ev.code === 4001 || ev.code === 4002 || ev.code === 4003) {
          clearSession(
            ev.code === 4003
              ? 'Your account was removed by an administrator.'
              : ev.code === 4001
                ? 'Your session ended. Please log in again.'
                : undefined,
          );
          return;
        }
        attempt += 1;
        const delay = Math.min(1000 * 2 ** Math.min(attempt, 4), 12000);
        reconnectTimerRef.current = setTimeout(connect, delay);
      };

      socket.onerror = () => {
        socket.close();
      };
    }

    connect();

    return () => {
      disposed = true;
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setWsConnected(false);
    };
  }, [token, clearSession]);

  const handleAuthenticated = useCallback((nextToken: string, nextUser: UserSelf) => {
    setAuthNotice(null);
    setToken(nextToken);
    setUser(nextUser);
    setHasUsers(true);
  }, []);

  const handleRefreshMe = useCallback(async () => {
    if (!token) return;
    try {
      const res = await api.getMe(token);
      setUser(res.user);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        clearSession('Your account could not be found or your session expired.');
      }
    }
  }, [token, clearSession]);

  const handleLogout = useCallback(async () => {
    const activeToken = token;
    clearSession();
    void clearGoogleSession();
    if (activeToken) {
      try {
        await api.logout(activeToken);
      } catch {
        // Already cleared client memory
      }
    }
  }, [token, clearSession]);

  const handleSendWs = useCallback((payload: Record<string, unknown>) => {
    const socket = wsRef.current;
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(payload));
    }
  }, []);

  const handleUpdateAutoReply = useCallback(
    (settings: { enabled: boolean; message: string; cooldownSec: number }) => {
      setUser((prev) =>
        prev
          ? {
              ...prev,
              autoReplyEnabled: settings.enabled,
              autoReplyMessage: settings.message,
              autoReplyCooldownSec: settings.cooldownSec,
            }
          : prev,
      );
    },
    [],
  );

  const handleUpdateHasRecoveryKey = useCallback((hasKey: boolean) => {
    setUser((prev) => (prev ? { ...prev, hasRecoveryKey: hasKey } : prev));
  }, []);

  const handleUpdateUser = useCallback((updated: UserSelf) => {
    setUser(updated);
  }, []);

  if (!token || !user) {
    const inviteNotice =
      pendingInviteCode && !authNotice
        ? 'Sign in or create an account to preview and join your invited group.'
        : authNotice;
    return (
      <AuthView
        hasUsers={hasUsers}
        emailDeliveryConfigured={emailDeliveryConfigured}
        ownerRecoveryConfigured={ownerRecoveryConfigured}
        googleAuthEnabled={googleAuthEnabled}
        notice={inviteNotice}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  if (!user.approved) {
    return (
      <PendingView
        user={user}
        wsConnected={wsConnected}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        onRefresh={handleRefreshMe}
        onLogout={handleLogout}
      />
    );
  }

  return (
    <WorkspaceView
      token={token}
      user={user}
      theme={theme}
      onToggleTheme={handleToggleTheme}
      onSetTheme={handleSetTheme}
      pendingInviteCode={pendingInviteCode}
      onClearPendingInvite={handleClearPendingInvite}
      subscribeWs={subscribeWs}
      wsConnected={wsConnected}
      onSendWs={handleSendWs}
      onUpdateUser={handleUpdateUser}
      onUpdateAutoReply={handleUpdateAutoReply}
      onUpdateHasRecoveryKey={handleUpdateHasRecoveryKey}
      onLogout={handleLogout}
    />
  );
}
