import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, CheckCircle2, KeyRound, MailCheck, Send } from 'lucide-react';
import { ApiError, apiRequest, setSessionToken } from '../lib/api';
import type { BootstrapInfo, User } from '../types';
import { DirectorIcon } from './DirectorIcon';

interface AuthScreenProps {
  bootstrap: BootstrapInfo;
  initialResetToken: string | null;
  initialVerifyToken: string | null;
  onAuthenticated: (user: User) => void;
  onClearResetToken: () => void;
  onClearVerifyToken: () => void;
}

type AuthMode = 'setup' | 'login' | 'register' | 'forgot' | 'reset';

export const AuthScreen: React.FC<AuthScreenProps> = ({
  bootstrap,
  initialResetToken,
  initialVerifyToken,
  onAuthenticated,
  onClearResetToken,
  onClearVerifyToken,
}) => {
  const [mode, setMode] = useState<AuthMode>(() => {
    if (initialResetToken) return 'reset';
    if (bootstrap.needsSetup) return 'setup';
    return 'login';
  });

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [setupKey, setSetupKey] = useState('');
  const [resetToken, setResetToken] = useState(initialResetToken || '');
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [verifiedBanner, setVerifiedBanner] = useState(false);
  const [pendingVerifyEmail, setPendingVerifyEmail] = useState<string | null>(null);
  const handledVerifyTokenRef = useRef<string | null>(null);

  useEffect(() => {
    if (initialResetToken) {
      setResetToken(initialResetToken);
      setMode('reset');
    } else if (bootstrap.needsSetup && mode === 'login') {
      setMode('setup');
    }
  }, [initialResetToken, bootstrap.needsSetup]);

  useEffect(() => {
    if (!initialVerifyToken || handledVerifyTokenRef.current === initialVerifyToken) return;
    handledVerifyTokenRef.current = initialVerifyToken;
    setError(null);
    setNotice(null);
    setVerifiedBanner(false);
    setSubmitting(true);
    apiRequest<{ user?: User; message: string }>('/api/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify({ token: initialVerifyToken }),
    })
      .then((res) => {
        setVerifiedBanner(true);
        setNotice(res.message);
        if (res.user?.email) setEmail(res.user.email);
        setPendingVerifyEmail(null);
        setMode('login');
      })
      .catch((err) => {
        setError(
          err instanceof ApiError ? err.message : 'This verification link is invalid or has expired.'
        );
        setMode('login');
      })
      .finally(() => {
        setSubmitting(false);
        onClearVerifyToken();
      });
  }, [initialVerifyToken, onClearVerifyToken]);

  const handleResendVerification = async () => {
    const targetEmail = (pendingVerifyEmail || email).trim();
    if (!targetEmail) {
      setError('Enter your email address above to resend the verification link.');
      return;
    }
    setResending(true);
    setError(null);
    setVerifiedBanner(false);
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/resend-verification', {
        method: 'POST',
        body: JSON.stringify({ email: targetEmail }),
      });
      setNotice(res.message);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to resend verification email.');
    } finally {
      setResending(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setVerifiedBanner(false);
    setSubmitting(true);

    try {
      if (mode === 'setup') {
        const res = await apiRequest<{ user: User; token: string }>('/api/auth/setup', {
          method: 'POST',
          body: JSON.stringify({ name, email, password, setupKey }),
        });
        setSessionToken(res.token);
        onAuthenticated(res.user);
      } else if (mode === 'login') {
        const res = await apiRequest<{ user: User; token: string }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        setPendingVerifyEmail(null);
        setSessionToken(res.token);
        onAuthenticated(res.user);
      } else if (mode === 'register') {
        const res = await apiRequest<{
          user: User;
          token?: string;
          requiresVerification?: boolean;
          message?: string;
        }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({ name, email, password }),
        });
        if (res.requiresVerification || !res.token) {
          setPendingVerifyEmail(res.user.email || email.trim());
          setNotice(
            res.message ||
              'Account created! Please check your email and click the verification link before signing in.'
          );
          setPassword('');
          setMode('login');
        } else {
          setSessionToken(res.token);
          onAuthenticated(res.user);
        }
      } else if (mode === 'forgot') {
        const res = await apiRequest<{ message: string }>('/api/auth/forgot-password', {
          method: 'POST',
          body: JSON.stringify({ email }),
        });
        setNotice(res.message);
      } else if (mode === 'reset') {
        const res = await apiRequest<{ message: string }>('/api/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({ token: resetToken, password }),
        });
        setNotice(res.message);
        setPassword('');
        onClearResetToken();
        setMode('login');
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'EMAIL_NOT_VERIFIED') {
        setPendingVerifyEmail(email.trim());
      }
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-dvh flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 rounded-2xl overflow-hidden border border-[#f4efe6]/10 bg-[#1a1613] shadow-2xl">
        {/* Left: Cinema shelf showcase */}
        <div className="lg:col-span-6 relative p-8 sm:p-10 flex flex-col justify-between bg-[#14110f] border-b lg:border-b-0 lg:border-r border-[#f4efe6]/10">
          <div>
            <div className="flex items-center gap-3">
              <DirectorIcon className="w-10 h-10 shrink-0" />
              <span className="font-display text-2xl tracking-wider uppercase text-[#f4efe6]">
                Director
              </span>
            </div>
            <h1 className="mt-8 font-display text-3xl sm:text-4xl leading-tight tracking-wide text-[#f4efe6] [text-wrap:balance]">
              Your home movie shelves, shared and always at hand.
            </h1>
            <p className="mt-4 text-sm sm:text-base leading-relaxed text-[#b8ae9e] max-w-md">
              Catalog what to watch next, mark films you have seen, track streaming links or physical disc locations, scan barcodes, and swap picks with friends.
            </p>
          </div>

          <div className="mt-10">
            <div className="grid grid-cols-3 gap-3 items-end">
              <div className="aspect-[2/3] rounded overflow-hidden movie-case bg-[#241e19]">
                <img
                  src="/src/assets/images/poster_midnight_express_1797751575375.jpg"
                  alt="Vintage noir train station poster artwork"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="aspect-[2/3] rounded overflow-hidden movie-case bg-[#241e19]">
                <img
                  src="/src/assets/images/poster_orbital_horizon_1797751575327.jpg"
                  alt="Classic sci-fi ringed planet poster artwork"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="aspect-[2/3] rounded overflow-hidden movie-case bg-[#241e19]">
                <img
                  src="/src/assets/images/poster_clockwork_heist_1797751576240.jpg"
                  alt="Art deco caper mystery poster artwork"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>
            <div className="rental-shelf-plank -mx-2" aria-hidden="true" />
            <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-[#8f8576] font-mono tabular-nums">
              <span>Build v{bootstrap.version}</span>
              <span aria-hidden="true">·</span>
              <span>{bootstrap.storageDriver === 'mysql' ? 'MySQL Ready' : 'Preview Store'}</span>
              {bootstrap.smtpConfigured && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Email Ready</span>
                </>
              )}
              {bootstrap.emailVerificationRequired && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Verification Required</span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Right: Auth Form */}
        <div className="lg:col-span-6 p-8 sm:p-10 flex flex-col justify-center">
          {mode !== 'login' && mode !== 'setup' && (
            <button
              type="button"
              onClick={() => {
                setError(null);
                setNotice(null);
                setVerifiedBanner(false);
                setMode('login');
              }}
              className="mb-5 self-start inline-flex items-center gap-1.5 text-xs font-medium text-[#b8ae9e] hover:text-[#f4efe6] transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to sign in
            </button>
          )}

          <h2 className="font-display text-2xl sm:text-3xl tracking-wide text-[#f4efe6]">
            {mode === 'setup' && 'Create Administrator Account'}
            {mode === 'login' && 'Sign in to your shelves'}
            {mode === 'register' && 'Create member account'}
            {mode === 'forgot' && 'Recover your password'}
            {mode === 'reset' && 'Choose a new password'}
          </h2>
          <p className="mt-2 text-sm text-[#b8ae9e]">
            {mode === 'setup' &&
              'First-run setup: register the primary administrator account to unlock Director and starter shelves.'}
            {mode === 'login' && 'Access your personal watchlists, shared shelves, and recommendations.'}
            {mode === 'register' &&
              (bootstrap.emailVerificationRequired
                ? 'Join your household library. We will email a link to verify your address.'
                : 'Join your household or movie club library with your own watchlist.')}
            {mode === 'forgot' && 'Enter your email address and we will send a recovery link.'}
            {mode === 'reset' && 'Set a new password of at least 6 characters for your account.'}
          </p>

          {error && (
            <div className="mt-5 rounded-lg border border-[#b94444]/40 bg-[#9f2b2b]/15 px-4 py-3 text-sm text-[#f7b2b2] space-y-2.5">
              <div>{error}</div>
              {pendingVerifyEmail && (
                <button
                  type="button"
                  disabled={resending}
                  onClick={() => void handleResendVerification()}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#f0c888] hover:text-[#f4efe6] underline underline-offset-4 disabled:opacity-60"
                >
                  <Send className="w-3.5 h-3.5" />
                  {resending ? 'Sending link…' : `Resend verification email to ${pendingVerifyEmail}`}
                </button>
              )}
            </div>
          )}

          {notice && (
            <div
              className={`mt-5 rounded-lg px-4 py-3 text-sm space-y-2 ${
                verifiedBanner
                  ? 'border border-[#5c8d67]/45 bg-[#26422c]/35 text-[#cdebd3]'
                  : 'border border-[#d4943a]/35 bg-[#d4943a]/12 text-[#f0c888]'
              }`}
            >
              <div className="flex items-start gap-2.5">
                {verifiedBanner ? (
                  <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
                ) : (
                  <MailCheck className="w-4 h-4 mt-0.5 shrink-0" />
                )}
                <span>{notice}</span>
              </div>
              {pendingVerifyEmail && !verifiedBanner && !error && (
                <button
                  type="button"
                  disabled={resending}
                  onClick={() => void handleResendVerification()}
                  className="ml-6 inline-flex items-center gap-1.5 text-xs font-semibold text-[#f4efe6] hover:text-[#f0c888] underline underline-offset-4 disabled:opacity-60"
                >
                  <Send className="w-3.5 h-3.5" />
                  {resending ? 'Sending link…' : 'Resend verification email'}
                </button>
              )}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            {(mode === 'setup' || mode === 'register') && (
              <div>
                <label className="block text-xs font-medium text-[#d8cfc0] mb-1.5" htmlFor="auth-name">
                  Display name
                </label>
                <input
                  id="auth-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex Mercer"
                  className="w-full min-h-[44px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3.5 text-sm text-[#f4efe6] placeholder:text-[#6f665a] focus:border-[#d4943a] focus:outline-none"
                />
              </div>
            )}

            {mode !== 'reset' && (
              <div>
                <label className="block text-xs font-medium text-[#d8cfc0] mb-1.5" htmlFor="auth-email">
                  Email address
                </label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full min-h-[44px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3.5 text-sm text-[#f4efe6] placeholder:text-[#6f665a] focus:border-[#d4943a] focus:outline-none"
                />
              </div>
            )}

            {mode === 'reset' && (
              <div>
                <label className="block text-xs font-medium text-[#d8cfc0] mb-1.5" htmlFor="auth-token">
                  Reset token
                </label>
                <input
                  id="auth-token"
                  type="text"
                  required
                  value={resetToken}
                  onChange={(e) => setResetToken(e.target.value)}
                  className="w-full min-h-[44px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3.5 font-mono text-xs text-[#f4efe6] focus:border-[#d4943a] focus:outline-none"
                />
              </div>
            )}

            {mode !== 'forgot' && (
              <div>
                <label className="block text-xs font-medium text-[#d8cfc0] mb-1.5" htmlFor="auth-password">
                  {mode === 'reset' ? 'New password' : 'Password'}
                </label>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full min-h-[44px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3.5 text-sm text-[#f4efe6] placeholder:text-[#6f665a] focus:border-[#d4943a] focus:outline-none"
                />
              </div>
            )}

            {mode === 'setup' && bootstrap.requiresSetupKey && (
              <div>
                <label className="block text-xs font-medium text-[#d8cfc0] mb-1.5" htmlFor="auth-setup-key">
                  Administrator setup key
                </label>
                <input
                  id="auth-setup-key"
                  type="password"
                  required
                  value={setupKey}
                  onChange={(e) => setSetupKey(e.target.value)}
                  placeholder="Enter DIRECTOR_ADMIN_SETUP_KEY"
                  className="w-full min-h-[44px] rounded-lg bg-[#14110f] border border-[#f4efe6]/14 px-3.5 text-sm text-[#f4efe6] placeholder:text-[#6f665a] focus:border-[#d4943a] focus:outline-none"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[46px] mt-2 rounded-lg bg-[#d4943a] text-[#14110f] text-sm font-semibold hover:bg-[#e3a84f] transition-colors disabled:opacity-60 flex items-center justify-center gap-2"
            >
              {mode === 'setup' && <KeyRound className="w-4 h-4" />}
              {submitting
                ? 'Please wait…'
                : mode === 'setup'
                  ? 'Initialize Director'
                  : mode === 'login'
                    ? 'Sign In'
                    : mode === 'register'
                      ? 'Create Account'
                      : mode === 'forgot'
                        ? 'Send Reset Link'
                        : 'Update Password'}
            </button>
          </form>

          {mode === 'login' && (
            <div className="mt-6 pt-5 border-t border-[#f4efe6]/10 flex flex-wrap items-center justify-between gap-3 text-xs text-[#b8ae9e]">
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setNotice(null);
                  setVerifiedBanner(false);
                  setMode('forgot');
                }}
                className="hover:text-[#e3a84f] underline underline-offset-4 transition-colors"
              >
                Forgot password?
              </button>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setNotice(null);
                  setVerifiedBanner(false);
                  setMode('register');
                }}
                className="hover:text-[#e3a84f] underline underline-offset-4 transition-colors"
              >
                Create an account
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
