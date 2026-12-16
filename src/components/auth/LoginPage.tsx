import React, { useEffect, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { AtlasMark } from '../brand/AtlasMark';

export function LoginPage() {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const { login, isLoading, user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    if (user) {
      const from = (location.state as any)?.from?.pathname || '/dashboard';
      navigate(from, { replace: true });
    }
  }, [user, navigate, location]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const ok = await login(username, password);
    if (!ok) setError('Invalid credentials. Try admin / admin123');
  };

  if (user) return null;

  return (
    <div className="ledger-login-bg relative flex min-h-screen items-center justify-center px-5 py-10 sm:px-8">
      {/* Soft steel wash — atmosphere without a boxed dashboard shell */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        <div className="ledger-login-orb ledger-login-orb--a" />
        <div className="ledger-login-orb ledger-login-orb--b" />
      </div>

      <div className="relative z-10 flex w-full max-w-[400px] flex-col items-center animate-fade-up">
        {/* Brand hero — first viewport signal */}
        <header className="flex flex-col items-center text-center">
          <AtlasMark size={72} className="ledger-login-mark mb-7 shadow-shell" />
          <h1 className="font-display text-[2.75rem] font-semibold leading-none tracking-[0.08em] text-brand-ink sm:text-5xl">
            ATLAS
          </h1>
          <p className="mt-2.5 font-display text-sm font-medium uppercase tracking-[0.32em] text-brand-steel">
            ERP
          </p>
          <p className="mt-4 text-[11px] font-medium uppercase tracking-[0.22em] text-brand-slate/80">
            AFRI-FOOD
          </p>
        </header>

        <div className="mt-8 mb-8 h-px w-12 bg-brand-steel/50" aria-hidden />

        <section className="w-full">
          <h2 className="font-display text-lg font-semibold tracking-tight text-brand-ink">
            Sign in
          </h2>
          <p className="mt-1 text-sm text-brand-slate">Enter your credentials to continue</p>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-brand-ink" htmlFor="username">
                Username
              </label>
              <input
                id="username"
                className="ledger-login-field w-full rounded-brand border border-brand-line bg-white/90 px-3 py-2.5 text-brand-ink outline-none transition focus:border-brand-steel focus:bg-white"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoFocus
                autoComplete="username"
                required
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-brand-ink" htmlFor="password">
                Password
              </label>
              <input
                id="password"
                type="password"
                className="ledger-login-field w-full rounded-brand border border-brand-line bg-white/90 px-3 py-2.5 text-brand-ink outline-none transition focus:border-brand-steel focus:bg-white"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
              />
            </div>
            {error && (
              <div
                role="alert"
                className="rounded-brand border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
              >
                {error}
              </div>
            )}
            <button
              type="submit"
              disabled={isLoading}
              className="mt-1 w-full rounded-brand bg-brand-ink py-2.5 font-medium text-white transition hover:bg-brand-panel disabled:opacity-60 flex items-center justify-center gap-2"
            >
              {isLoading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> Signing in…
                </>
              ) : (
                'Sign in'
              )}
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
