import { ArrowLeft, CheckCircle2, Eye, EyeOff, Moon, Sun, Terminal } from 'lucide-react';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { api, ApiError } from '../lib/api';
import { USER_ID_PATTERN } from '../lib/format';
import {
  clearGoogleSession,
  startGoogleSignIn,
  type GoogleAuthTokens,
} from '../lib/googleAuth';
import type { UserSelf } from '../types';
import { MatrixRainCanvas } from './MatrixRainCanvas';

const BACKDROP_URL = '/src/assets/images/auth_studio_backdrop_1796538949706.jpg';
const HACK_BACKDROP_URL = '/assets/aistudio/IMG_0418_f02db0f6.jpeg';

interface AuthViewProps {
  hasUsers: boolean | null;
  emailDeliveryConfigured?: boolean;
  ownerRecoveryConfigured?: boolean;
  googleAuthEnabled?: boolean;
  notice?: string | null;
  theme: 'light' | 'dark' | 'neon';
  onToggleTheme: () => void;
  onAuthenticated: (token: string, user: UserSelf) => void;
}

function GoogleLogo() {
  return (
    <svg
      version="1.1"
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 48 48"
      aria-hidden="true"
      className="w-[18px] h-[18px] shrink-0 block"
    >
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
      <path fill="none" d="M0 0h48v48H0z" />
    </svg>
  );
}

function formatCodeInput(raw: string, groups: number): string {
  const clean = raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, groups * 4);
  const parts: string[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    parts.push(clean.slice(i, i + 4));
  }
  return parts.join('-');
}

export function AuthView({
  hasUsers,
  emailDeliveryConfigured = false,
  ownerRecoveryConfigured = false,
  googleAuthEnabled = false,
  notice,
  theme,
  onToggleTheme,
  onAuthenticated,
}: AuthViewProps) {
  const [signupMode, setSignupMode] = useState(hasUsers === false);
  const [userToggledMode, setUserToggledMode] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [userId, setUserId] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googlePending, setGooglePending] = useState<{
    tokens: GoogleAuthTokens;
    email: string;
    displayName: string;
    userId: string;
  } | null>(null);
  const [error, setError] = useState('');
  const [localNotice, setLocalNotice] = useState<string | null>(null);
  const [imageFailed, setImageFailed] = useState(false);

  // Password reset state
  const [resetStep, setResetStep] = useState<null | 'request' | 'confirm'>(null);
  const [resetMode, setResetMode] = useState<'code' | 'recovery_key' | 'owner_passcode'>('code');
  const [resetCode, setResetCode] = useState('');
  const [resetCodeVerified, setResetCodeVerified] = useState(false);
  const [verifyingCode, setVerifyingCode] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [resetInfo, setResetInfo] = useState<string | null>(null);

  const isSignup = userToggledMode ? signupMode : hasUsers === false ? true : signupMode;
  const cleanedUserId = userId.trim().toLowerCase();
  const userIdValid = cleanedUserId.length === 0 || USER_ID_PATTERN.test(cleanedUserId);
  const pendingCleanedUserId = (googlePending?.userId ?? '').trim().toLowerCase();
  const pendingUserIdValid =
    pendingCleanedUserId.length === 0 || USER_ID_PATTERN.test(pendingCleanedUserId);
  const activeNotice = localNotice ?? notice;

  function switchMode(nextSignup: boolean) {
    if (googlePending) {
      setGooglePending(null);
      void clearGoogleSession();
    }
    setResetStep(null);
    setUserToggledMode(true);
    setSignupMode(nextSignup);
    setError('');
    setLocalNotice(null);
  }

  function openResetFlow(initialStep: 'request' | 'confirm' = 'request') {
    if (googlePending) {
      setGooglePending(null);
      void clearGoogleSession();
    }
    setResetStep(initialStep);
    setResetMode('code');
    setResetCode('');
    setResetCodeVerified(false);
    setNewPassword('');
    setConfirmPassword('');
    setResetInfo(null);
    setError('');
    setLocalNotice(null);
  }

  function backToLogin(successMessage?: string) {
    if (googlePending) {
      setGooglePending(null);
      void clearGoogleSession();
    }
    setResetStep(null);
    setUserToggledMode(true);
    setSignupMode(false);
    setPassword('');
    setResetCode('');
    setResetCodeVerified(false);
    setNewPassword('');
    setConfirmPassword('');
    setResetInfo(null);
    setError('');
    if (successMessage) {
      setLocalNotice(successMessage);
    }
  }

  async function handleGoogleClick() {
    setError('');
    setLocalNotice(null);
    setGoogleBusy(true);
    try {
      const tokens = await startGoogleSignIn();
      const res = await api.googleAuth({
        accessToken: tokens.accessToken,
        firebaseIdToken: tokens.firebaseIdToken,
      });
      if (!res.needsHandle) {
        onAuthenticated(res.token, res.user);
        return;
      }
      setGooglePending({
        tokens,
        email: res.email,
        displayName: res.displayName,
        userId: res.suggestedUserId,
      });
    } catch (err) {
      if (err instanceof ApiError) {
        void clearGoogleSession();
        setError(err.message);
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError('Unable to complete Google sign-in. Please try again.');
      }
    } finally {
      setGoogleBusy(false);
    }
  }

  async function handleCompleteGoogleSignup(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!googlePending) return;
    setError('');

    const cleaned = googlePending.userId.trim().toLowerCase();
    if (!USER_ID_PATTERN.test(cleaned)) {
      setError('User ID: 3–20 lowercase letters, numbers, or underscore.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.googleAuth({
        accessToken: googlePending.tokens.accessToken,
        firebaseIdToken: googlePending.tokens.firebaseIdToken,
        userId: cleaned,
        displayName: googlePending.displayName.trim() || undefined,
      });
      if (!res.needsHandle) {
        setGooglePending(null);
        onAuthenticated(res.token, res.user);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setGooglePending(null);
        void clearGoogleSession();
        setError('Your Google sign-in session expired. Please sign in with Google again.');
      } else if (err instanceof ApiError || err instanceof Error) {
        setError(err.message);
      } else {
        setError('Unable to finish account setup. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    setLocalNotice(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setError('Enter your email address.');
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (isSignup && !USER_ID_PATTERN.test(cleanedUserId)) {
      setError('User ID: 3–20 lowercase letters, numbers, or underscore.');
      return;
    }

    setSubmitting(true);
    try {
      if (!isSignup) {
        const res = await api.login({ email: trimmedEmail, password });
        onAuthenticated(res.token, res.user);
      } else {
        const res = await api.signup({
          email: trimmedEmail,
          password,
          userId: cleanedUserId,
          displayName: displayName.trim() || undefined,
        });
        onAuthenticated(res.token, res.user);
      }
    } catch (err) {
      if (err instanceof ApiError || err instanceof Error) {
        setError(err.message);
      } else {
        setError('Unable to complete request. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRequestReset(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setError('Enter the email address for your account.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.requestPasswordReset(trimmedEmail);
      setResetInfo(res.message);
      setResetMode('code');
      setResetCode('');
      setResetCodeVerified(false);
      setResetStep('confirm');
    } catch (err) {
      setError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Unable to submit password reset request.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleVerifyCode() {
    setError('');
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setError('Enter your email address first.');
      return;
    }
    const cleanLen = resetCode.replace(/[^A-Z0-9]/gi, '').length;
    if (cleanLen !== 8) {
      setError('Enter the full 8-character verification code.');
      return;
    }

    setVerifyingCode(true);
    try {
      await api.verifyPasswordResetCode(trimmedEmail, resetCode);
      setResetCodeVerified(true);
    } catch (err) {
      setResetCodeVerified(false);
      setError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Invalid or expired verification code.',
      );
    } finally {
      setVerifyingCode(false);
    }
  }

  async function handleConfirmReset(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setError('Enter your email address.');
      return;
    }
    if (resetMode === 'owner_passcode') {
      if (resetCode.trim().length < 12) {
        setError('Enter the configured server recovery passcode (min 12 characters).');
        return;
      }
    } else {
      const cleanLen = resetCode.replace(/[^A-Z0-9]/gi, '').length;
      const expectedLen = resetMode === 'recovery_key' ? 16 : 8;
      if (cleanLen !== expectedLen) {
        setError(
          resetMode === 'recovery_key'
            ? 'Enter your full 16-character recovery key (XXXX-XXXX-XXXX-XXXX).'
            : 'Enter the full 8-character verification code (XXXX-XXXX).',
        );
        return;
      }
    }
    if (newPassword.length < 6 || newPassword.length > 128) {
      setError('New password must be between 6 and 128 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      await api.confirmPasswordReset({
        email: trimmedEmail,
        code: resetCode,
        newPassword,
        mode: resetMode,
      });
      backToLogin('Password updated. Log in with your new password.');
    } catch (err) {
      setResetCodeVerified(false);
      setError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Unable to reset password. Please try again.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-dvh w-full flex flex-col lg:flex-row bg-surface-muted">
      {/* Left architectural editorial / hacking theme panel */}
      <aside
        className={`relative lg:w-[46%] xl:w-[48%] min-h-[280px] lg:min-h-dvh overflow-hidden flex flex-col justify-between p-8 sm:p-12 lg:p-14 shrink-0 ${
          theme === 'neon' ? 'bg-[#040908] border-b lg:border-b-0 lg:border-r border-[#00ffcc]/25' : 'bg-[#0f4c45]'
        }`}
      >
        {!imageFailed ? (
          <img
            src={theme === 'neon' ? HACK_BACKDROP_URL : BACKDROP_URL}
            alt={
              theme === 'neon'
                ? 'CyberKing dark digital neon backdrop'
                : 'Sunlit travertine wall beside deep teal ceramic courtyard tiles'
            }
            referrerPolicy="no-referrer"
            onError={() => setImageFailed(true)}
            className="absolute inset-0 w-full h-full object-cover object-center"
          />
        ) : (
          <div
            aria-hidden="true"
            className={`absolute inset-0 ${
              theme === 'neon'
                ? 'bg-gradient-to-br from-[#020706] via-[#061815] to-[#020506]'
                : 'bg-gradient-to-br from-[#0f5c53] via-[#128c7e] to-[#0b3934]'
            }`}
          />
        )}

        {/* Measured scrim for crisp WCAG AA legibility */}
        <div
          aria-hidden="true"
          className={`absolute inset-0 ${
            theme === 'neon'
              ? 'bg-gradient-to-t from-black/88 via-black/62 to-black/52'
              : 'bg-gradient-to-t from-[#092824]/92 via-[#092824]/48 to-[#092824]/38'
          }`}
        />

        {theme === 'neon' && <MatrixRainCanvas opacityClass="opacity-55" />}

        <div className="relative z-10 flex items-center gap-2.5 text-white">
          <img
            src="/assets/aistudio/IMG_0239_83a4d31c.jpeg"
            alt="CyberKing"
            className={`w-9 h-9 rounded-lg object-cover shrink-0 ${
              theme === 'neon' ? 'border border-[#00ffcc]/60' : 'border border-white/25'
            }`}
          />
          <span
            className={`font-display text-xl font-bold tracking-tight whitespace-nowrap ${
              theme === 'neon' ? 'neon-text-glow' : ''
            }`}
          >
            CyberKing
          </span>
        </div>

        <div className="relative z-10 max-w-md mt-10 lg:mt-0">
          <h1 className="font-display text-3xl sm:text-4xl lg:text-[2.75rem] leading-[1.08] font-bold text-white tracking-tight text-balance">
            Private messaging, ready when you sign up.
          </h1>
          <p className="mt-4 text-[15px] leading-relaxed text-white/85">
            Every account claims a unique{' '}
            <span className={`font-mono ${theme === 'neon' ? 'text-[#00ffcc]' : 'text-white'}`}>
              @user_id
            </span>{' '}
            with instant access to private chats, voice replies, and groups.
          </p>

          {theme === 'neon' && (
            <div
              aria-hidden="true"
              className="mt-7 neon-chat-bar px-5 py-3 text-center font-mono text-sm neon-text-glow"
            >
              Neon Chat
            </div>
          )}

          <dl
            className={`mt-8 pt-6 border-t grid grid-cols-3 gap-4 text-white/90 ${
              theme === 'neon' ? 'border-[#00ffcc]/25' : 'border-white/20'
            }`}
          >
            <div>
              <dt className="text-xs text-white/65">Identity</dt>
              <dd className="mt-1 text-sm font-medium font-mono">@handle</dd>
            </div>
            <div>
              <dt className="text-xs text-white/65">Access</dt>
              <dd className="mt-1 text-sm font-medium">Instant sign-up</dd>
            </div>
            <div>
              <dt className="text-xs text-white/65">Delivery</dt>
              <dd className="mt-1 text-sm font-medium">Live sync</dd>
            </div>
          </dl>
        </div>
      </aside>

      {/* Right form panel */}
      <main className="relative flex-1 flex flex-col justify-center px-6 py-10 sm:px-12 lg:px-16 xl:px-24 bg-surface-muted">
        <div className="absolute top-4 right-4 sm:top-6 sm:right-6">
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
            className={`h-9 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              theme === 'neon'
                ? 'border-[#00ffcc]/45 bg-[#121212] text-[#00ffcc] hover:bg-[#00ffcc]/10'
                : 'border-hairline-strong bg-surface hover:bg-canvas text-ink-secondary hover:text-ink'
            }`}
          >
            {theme === 'neon' ? (
              <Terminal className="w-3.5 h-3.5" />
            ) : theme === 'dark' ? (
              <Sun className="w-3.5 h-3.5" />
            ) : (
              <Moon className="w-3.5 h-3.5" />
            )}
            <span>{theme === 'neon' ? 'Neon' : theme === 'dark' ? 'Dark' : 'Light'}</span>
          </button>
        </div>
        <div className="w-full max-w-[420px] mx-auto">
          {googlePending ? (
            <>
              <button
                type="button"
                onClick={() => backToLogin()}
                className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-secondary hover:text-ink transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
                Back to log in
              </button>

              <div className="mt-6">
                <h2 className="font-display text-2xl sm:text-[1.75rem] font-bold tracking-tight text-ink">
                  {hasUsers === false ? 'Claim admin handle' : 'Choose your user ID'}
                </h2>
                <p className="mt-1.5 text-sm text-ink-secondary leading-relaxed">
                  Signed in as{' '}
                  <span className="font-medium text-ink">{googlePending.email}</span>.{' '}
                  {hasUsers === false
                    ? 'Pick a handle to finish setting up the administrator account.'
                    : 'Pick a unique handle below to start messaging right away.'}
                </p>
              </div>

              <form onSubmit={handleCompleteGoogleSignup} noValidate className="mt-6 space-y-4">
                <div>
                  <div className="flex items-baseline justify-between gap-2">
                    <label
                      htmlFor="google-userid"
                      className="block text-sm font-medium text-ink"
                    >
                      User ID
                    </label>
                    <span className="text-xs text-ink-muted">3–20 chars · a-z, 0-9, _</span>
                  </div>
                  <div className="relative mt-1.5">
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 font-mono text-[15px] text-ink-muted"
                    >
                      @
                    </span>
                    <input
                      id="google-userid"
                      type="text"
                      autoComplete="username"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      autoFocus
                      required
                      maxLength={20}
                      value={googlePending.userId}
                      onChange={(e) =>
                        setGooglePending((prev) =>
                          prev
                            ? {
                                ...prev,
                                userId: e.target.value.toLowerCase().replace(/\s+/g, ''),
                              }
                            : prev,
                        )
                      }
                      placeholder="choose_a_user_id"
                      aria-invalid={!pendingUserIdValid}
                      className={`w-full h-11 pl-8 pr-3.5 rounded-lg bg-surface border font-mono text-[14px] text-ink placeholder:text-ink-muted focus:outline-none focus:ring-2 transition-colors ${
                        pendingUserIdValid
                          ? 'border-hairline-strong focus:border-brand focus:ring-brand/20'
                          : 'border-[#b91c1c] focus:border-[#b91c1c] focus:ring-[#b91c1c]/20'
                      }`}
                    />
                  </div>
                  {!pendingUserIdValid && (
                    <p className="mt-1 text-xs text-rose-700 dark:text-rose-400">
                      Use 3–20 lowercase letters, numbers, or underscores.
                    </p>
                  )}
                </div>

                <div>
                  <div className="flex items-baseline justify-between gap-2">
                    <label
                      htmlFor="google-displayname"
                      className="block text-sm font-medium text-ink"
                    >
                      Display name
                    </label>
                    <span className="text-xs text-ink-muted">Optional</span>
                  </div>
                  <input
                    id="google-displayname"
                    type="text"
                    autoComplete="name"
                    maxLength={40}
                    value={googlePending.displayName}
                    onChange={(e) =>
                      setGooglePending((prev) =>
                        prev ? { ...prev, displayName: e.target.value } : prev,
                      )
                    }
                    placeholder="How others see you in threads"
                    className="mt-1.5 w-full h-11 px-3.5 rounded-lg bg-surface border border-hairline-strong text-[15px] text-ink placeholder:text-ink-muted focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-colors"
                  />
                </div>

                {error && (
                  <div
                    role="alert"
                    className="px-3.5 py-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-sm text-rose-700 dark:text-rose-300"
                  >
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-11 px-4 rounded-lg bg-brand hover:bg-brand-strong active:bg-brand-strong disabled:opacity-60 disabled:cursor-not-allowed text-white text-[15px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-surface focus-visible:ring-brand"
                >
                  {submitting ? 'Creating account...' : 'Continue to CyberKing'}
                </button>
              </form>
            </>
          ) : resetStep === 'request' ? (
            <>
              <button
                type="button"
                onClick={() => backToLogin()}
                className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-secondary hover:text-ink transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
                Back to log in
              </button>

              <div className="mt-6">
                <h2 className="font-display text-2xl sm:text-[1.75rem] font-bold tracking-tight text-ink">
                  Reset your password
                </h2>
                <p className="mt-1.5 text-sm text-ink-secondary leading-relaxed">
                  {emailDeliveryConfigured
                    ? 'Enter your account email and we will send a one-time verification code valid for 15 minutes.'
                    : 'Enter your account email to request a one-time verification code from an administrator, or use your saved personal recovery key.'}
                </p>
              </div>

              <form onSubmit={handleRequestReset} noValidate className="mt-6 space-y-4">
                <div>
                  <label
                    htmlFor="reset-request-email"
                    className="block text-sm font-medium text-ink"
                  >
                    Email
                  </label>
                  <input
                    id="reset-request-email"
                    type="email"
                    autoComplete="email"
                    required
                    maxLength={254}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="mt-1.5 w-full h-11 px-3.5 rounded-lg bg-surface border border-hairline-strong text-[15px] text-ink placeholder:text-ink-muted focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-colors"
                  />
                </div>

                {error && (
                  <div
                    role="alert"
                    className="px-3.5 py-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-sm text-rose-700 dark:text-rose-300"
                  >
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-11 px-4 rounded-lg bg-brand hover:bg-brand-strong active:bg-brand-strong disabled:opacity-60 disabled:cursor-not-allowed text-white text-[15px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-surface focus-visible:ring-brand"
                >
                  {submitting
                    ? 'Submitting request...'
                    : emailDeliveryConfigured
                      ? 'Send verification code'
                      : 'Request verification code'}
                </button>
              </form>

              <p className="mt-6 text-center text-sm text-ink-secondary">
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setResetInfo(null);
                    setResetStep('confirm');
                  }}
                  className="font-medium text-brand-deep hover:text-brand-deep hover:underline underline-offset-4 focus-visible:outline-none focus-visible:underline"
                >
                  Already have a code or recovery key?
                </button>
              </p>
            </>
          ) : resetStep === 'confirm' ? (
            <>
              <div className="flex items-center justify-between gap-4">
                <button
                  type="button"
                  onClick={() => backToLogin()}
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-secondary hover:text-ink transition-colors"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Back to log in
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setResetStep('request');
                  }}
                  className="text-xs font-medium text-brand-deep hover:underline underline-offset-4"
                >
                  Request new code
                </button>
              </div>

              <div className="mt-6">
                <h2 className="font-display text-2xl sm:text-[1.75rem] font-bold tracking-tight text-ink">
                  Verify & set password
                </h2>
                <p className="mt-1.5 text-sm text-ink-secondary leading-relaxed">
                  Enter your one-time code or single-use recovery key to choose a new password. All
                  existing sessions will be signed out.
                </p>
              </div>

              {resetInfo && (
                <div
                  role="status"
                  className="mt-4 px-4 py-3 rounded-lg bg-brand-tint border border-brand-border text-sm text-brand-deep leading-relaxed"
                >
                  {resetInfo}
                </div>
              )}

              <div
                role="tablist"
                aria-label="Verification method"
                className={`mt-5 grid ${ownerRecoveryConfigured ? 'grid-cols-3' : 'grid-cols-2'} p-1 rounded-lg bg-linen border border-hairline`}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={resetMode === 'code'}
                  onClick={() => {
                    setResetMode('code');
                    setResetCode('');
                    setResetCodeVerified(false);
                    setError('');
                  }}
                  className={`py-2 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    resetMode === 'code'
                      ? 'bg-surface text-ink shadow-xs'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  Reset code
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={resetMode === 'recovery_key'}
                  onClick={() => {
                    setResetMode('recovery_key');
                    setResetCode('');
                    setResetCodeVerified(false);
                    setError('');
                  }}
                  className={`py-2 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    resetMode === 'recovery_key'
                      ? 'bg-surface text-ink shadow-xs'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  Recovery key
                </button>
                {ownerRecoveryConfigured && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={resetMode === 'owner_passcode'}
                    onClick={() => {
                      setResetMode('owner_passcode');
                      setResetCode('');
                      setResetCodeVerified(false);
                      setError('');
                    }}
                    className={`py-2 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      resetMode === 'owner_passcode'
                        ? 'bg-surface text-ink shadow-xs'
                        : 'text-ink-secondary hover:text-ink'
                    }`}
                  >
                    Owner passcode
                  </button>
                )}
              </div>

              <form onSubmit={handleConfirmReset} noValidate className="mt-5 space-y-4">
                <div>
                  <label
                    htmlFor="reset-confirm-email"
                    className="block text-sm font-medium text-ink"
                  >
                    Email
                  </label>
                  <input
                    id="reset-confirm-email"
                    type="email"
                    autoComplete="email"
                    required
                    maxLength={254}
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      setResetCodeVerified(false);
                    }}
                    placeholder="you@example.com"
                    className="mt-1.5 w-full h-11 px-3.5 rounded-lg bg-surface border border-hairline-strong text-[15px] text-ink placeholder:text-ink-muted focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-colors"
                  />
                </div>

                <div>
                  <div className="flex items-baseline justify-between gap-2">
                    <label
                      htmlFor="reset-code"
                      className="block text-sm font-medium text-ink"
                    >
                      {resetMode === 'owner_passcode'
                        ? 'Owner recovery passcode'
                        : resetMode === 'recovery_key'
                          ? 'Personal recovery key'
                          : 'Verification code'}
                    </label>
                    {resetMode === 'code' && resetCodeVerified ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-brand-deep">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Verified
                      </span>
                    ) : (
                      <span className="text-xs text-ink-muted">
                        {resetMode === 'owner_passcode'
                          ? 'Server secret'
                          : resetMode === 'recovery_key'
                            ? 'Single-use · 16 chars'
                            : 'Expires in 15 min'}
                      </span>
                    )}
                  </div>
                  <div className="mt-1.5 flex gap-2">
                    <input
                      id="reset-code"
                      type={resetMode === 'owner_passcode' ? 'password' : 'text'}
                      autoComplete="one-time-code"
                      autoCapitalize={resetMode === 'owner_passcode' ? 'none' : 'characters'}
                      autoCorrect="off"
                      spellCheck={false}
                      required
                      maxLength={resetMode === 'owner_passcode' ? 256 : 24}
                      value={resetCode}
                      onChange={(e) => {
                        if (resetMode === 'owner_passcode') {
                          setResetCode(e.target.value);
                        } else {
                          setResetCode(
                            formatCodeInput(e.target.value, resetMode === 'recovery_key' ? 4 : 2),
                          );
                        }
                        setResetCodeVerified(false);
                      }}
                      placeholder={
                        resetMode === 'owner_passcode'
                          ? 'Enter configured recovery passcode'
                          : resetMode === 'recovery_key'
                            ? 'XXXX-XXXX-XXXX-XXXX'
                            : 'XXXX-XXXX'
                      }
                      className={`flex-1 min-w-0 h-11 px-3.5 rounded-lg bg-surface border border-hairline-strong text-ink placeholder:text-ink-muted focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-colors ${
                        resetMode === 'owner_passcode'
                          ? 'text-[15px]'
                          : 'font-mono text-[14px] tracking-wider'
                      }`}
                    />
                    {resetMode === 'code' && (
                      <button
                        type="button"
                        disabled={
                          verifyingCode ||
                          resetCode.replace(/[^A-Z0-9]/gi, '').length !== 8
                        }
                        onClick={() => void handleVerifyCode()}
                        className="h-11 px-3.5 rounded-lg border border-hairline-strong bg-surface hover:bg-canvas disabled:opacity-50 disabled:cursor-not-allowed text-xs font-medium text-ink whitespace-nowrap transition-colors"
                      >
                        {verifyingCode ? 'Checking...' : 'Verify'}
                      </button>
                    )}
                  </div>
                </div>

                <div>
                  <div className="flex items-baseline justify-between gap-2">
                    <label
                      htmlFor="reset-new-password"
                      className="block text-sm font-medium text-ink"
                    >
                      New password
                    </label>
                    <span className="text-xs text-ink-muted">Min 6 characters</span>
                  </div>
                  <div className="relative mt-1.5">
                    <input
                      id="reset-new-password"
                      type={showNewPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      minLength={6}
                      maxLength={128}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Choose a new password"
                      className="w-full h-11 pl-3.5 pr-11 rounded-lg bg-surface border border-hairline-strong text-[15px] text-ink placeholder:text-ink-muted focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword((prev) => !prev)}
                      aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                      className="absolute inset-y-0 right-0 flex items-center px-3 text-ink-muted hover:text-ink focus-visible:outline-none focus-visible:text-brand"
                    >
                      {showNewPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="reset-confirm-password"
                    className="block text-sm font-medium text-ink"
                  >
                    Confirm new password
                  </label>
                  <input
                    id="reset-confirm-password"
                    type={showNewPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    minLength={6}
                    maxLength={128}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter your new password"
                    className="mt-1.5 w-full h-11 px-3.5 rounded-lg bg-surface border border-hairline-strong text-[15px] text-ink placeholder:text-ink-muted focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-colors"
                  />
                </div>

                {error && (
                  <div
                    role="alert"
                    className="px-3.5 py-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-sm text-rose-700 dark:text-rose-300"
                  >
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-11 px-4 rounded-lg bg-brand hover:bg-brand-strong active:bg-brand-strong disabled:opacity-60 disabled:cursor-not-allowed text-white text-[15px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-surface focus-visible:ring-brand"
                >
                  {submitting ? 'Updating password...' : 'Reset password'}
                </button>
              </form>
            </>
          ) : (
            <>
              {/* Interactive mode segmented toggle */}
              <div
                role="tablist"
                aria-label="Account mode"
                className="grid grid-cols-2 p-1 rounded-lg bg-linen border border-hairline"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={!isSignup}
                  onClick={() => switchMode(false)}
                  className={`py-2 px-4 text-sm font-medium rounded-md transition-colors duration-150 whitespace-nowrap ${
                    !isSignup
                      ? 'bg-surface text-ink shadow-xs'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  Log in
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={isSignup}
                  onClick={() => switchMode(true)}
                  className={`py-2 px-4 text-sm font-medium rounded-md transition-colors duration-150 whitespace-nowrap ${
                    isSignup
                      ? 'bg-surface text-ink shadow-xs'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  Sign up
                </button>
              </div>

              <div className="mt-8">
                <h2 className="font-display text-2xl sm:text-[1.75rem] font-bold tracking-tight text-ink">
                  {isSignup
                    ? hasUsers === false
                      ? 'Claim admin account'
                      : 'Create your account'
                    : 'Log in to CyberKing'}
                </h2>
                <p className="mt-1.5 text-sm text-ink-secondary leading-relaxed">
                  {isSignup
                    ? hasUsers === false
                      ? 'No accounts exist yet. The first user registered becomes the administrator.'
                      : 'Pick your handle below to start messaging right away.'
                    : 'Enter your email and password to open your conversations.'}
                </p>
              </div>

              {activeNotice && (
                <div
                  role="status"
                  className="mt-5 px-4 py-3 rounded-lg bg-brand-tint border border-brand-border text-sm text-brand-deep"
                >
                  {activeNotice}
                </div>
              )}

              {googleAuthEnabled && (
                <div className="mt-6">
                  <button
                    type="button"
                    disabled={googleBusy || submitting}
                    onClick={() => void handleGoogleClick()}
                    className="w-full h-11 px-4 rounded-lg bg-white dark:bg-[#131314] hover:bg-[#f8f9fa] dark:hover:bg-[#1f1f21] active:bg-[#f1f3f4] dark:active:bg-[#2a2a2d] disabled:opacity-60 disabled:cursor-not-allowed border border-[#747775]/55 dark:border-[#8e918f]/60 text-[#1f1f1f] dark:text-[#e3e3e3] text-[14px] font-medium inline-flex items-center justify-center gap-3 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-surface focus-visible:ring-brand"
                  >
                    <GoogleLogo />
                    <span className="truncate">
                      {googleBusy
                        ? 'Connecting to Google...'
                        : isSignup
                          ? 'Sign up with Google'
                          : 'Sign in with Google'}
                    </span>
                  </button>

                  <div className="relative my-5 flex items-center" aria-hidden="true">
                    <div className="flex-1 border-t border-hairline" />
                    <span className="px-3 text-xs text-ink-muted whitespace-nowrap">
                      or continue with email
                    </span>
                    <div className="flex-1 border-t border-hairline" />
                  </div>
                </div>
              )}

              <form
                onSubmit={handleSubmit}
                noValidate
                className={`${googleAuthEnabled ? '' : 'mt-6 '}space-y-4`}
              >
                <div>
                  <label htmlFor="auth-email" className="block text-sm font-medium text-ink">
                    Email
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    autoComplete="email"
                    required
                    maxLength={254}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="mt-1.5 w-full h-11 px-3.5 rounded-lg bg-surface border border-hairline-strong text-[15px] text-ink placeholder:text-ink-muted focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-colors"
                  />
                </div>

                {isSignup && (
                  <>
                    <div>
                      <div className="flex items-baseline justify-between gap-2">
                        <label
                          htmlFor="auth-userid"
                          className="block text-sm font-medium text-ink"
                        >
                          User ID
                        </label>
                        <span className="text-xs text-ink-muted">3–20 chars · a-z, 0-9, _</span>
                      </div>
                      <div className="relative mt-1.5">
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 font-mono text-[15px] text-ink-muted"
                        >
                          @
                        </span>
                        <input
                          id="auth-userid"
                          type="text"
                          autoComplete="username"
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          required
                          maxLength={20}
                          value={userId}
                          onChange={(e) =>
                            setUserId(e.target.value.toLowerCase().replace(/\s+/g, ''))
                          }
                          placeholder="choose_a_user_id"
                          aria-invalid={!userIdValid}
                          className={`w-full h-11 pl-8 pr-3.5 rounded-lg bg-surface border font-mono text-[14px] text-ink placeholder:text-ink-muted focus:outline-none focus:ring-2 transition-colors ${
                            userIdValid
                              ? 'border-hairline-strong focus:border-brand focus:ring-brand/20'
                              : 'border-[#b91c1c] focus:border-[#b91c1c] focus:ring-[#b91c1c]/20'
                          }`}
                        />
                      </div>
                      {!userIdValid && (
                        <p className="mt-1 text-xs text-rose-700 dark:text-rose-400">
                          Use 3–20 lowercase letters, numbers, or underscores.
                        </p>
                      )}
                    </div>

                    <div>
                      <div className="flex items-baseline justify-between gap-2">
                        <label
                          htmlFor="auth-displayname"
                          className="block text-sm font-medium text-ink"
                        >
                          Display name
                        </label>
                        <span className="text-xs text-ink-muted">Optional</span>
                      </div>
                      <input
                        id="auth-displayname"
                        type="text"
                        autoComplete="name"
                        maxLength={40}
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="How others see you in threads"
                        className="mt-1.5 w-full h-11 px-3.5 rounded-lg bg-surface border border-hairline-strong text-[15px] text-ink placeholder:text-ink-muted focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-colors"
                      />
                    </div>
                  </>
                )}

                <div>
                  <div className="flex items-baseline justify-between gap-2">
                    <label
                      htmlFor="auth-password"
                      className="block text-sm font-medium text-ink"
                    >
                      Password
                    </label>
                    {isSignup ? (
                      <span className="text-xs text-ink-muted">Min 6 characters</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => openResetFlow('request')}
                        className="text-xs font-medium text-brand-deep hover:text-brand-deep hover:underline underline-offset-4 focus-visible:outline-none focus-visible:underline"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <div className="relative mt-1.5">
                    <input
                      id="auth-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete={isSignup ? 'new-password' : 'current-password'}
                      required
                      minLength={6}
                      maxLength={128}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Password (min 6 characters)"
                      className="w-full h-11 pl-3.5 pr-11 rounded-lg bg-surface border border-hairline-strong text-[15px] text-ink placeholder:text-ink-muted focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute inset-y-0 right-0 flex items-center px-3 text-ink-muted hover:text-ink focus-visible:outline-none focus-visible:text-brand"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {error && (
                  <div
                    role="alert"
                    className="px-3.5 py-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-sm text-rose-700 dark:text-rose-300"
                  >
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting || googleBusy}
                  className="w-full h-11 px-4 rounded-lg bg-brand hover:bg-brand-strong active:bg-brand-strong disabled:opacity-60 disabled:cursor-not-allowed text-white text-[15px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-surface focus-visible:ring-brand"
                >
                  {submitting
                    ? isSignup
                      ? 'Creating account...'
                      : 'Logging in...'
                    : isSignup
                      ? hasUsers === false
                        ? 'Create admin account'
                        : 'Create account'
                      : 'Log in'}
                </button>
              </form>

              <p className="mt-6 text-center text-sm text-ink-secondary">
                {isSignup ? 'Have an account?' : 'New here?'}{' '}
                <button
                  type="button"
                  onClick={() => switchMode(!isSignup)}
                  className="font-medium text-brand-deep hover:text-brand-deep hover:underline underline-offset-4 focus-visible:outline-none focus-visible:underline"
                >
                  {isSignup ? 'Log in' : 'Sign up'}
                </button>
              </p>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
