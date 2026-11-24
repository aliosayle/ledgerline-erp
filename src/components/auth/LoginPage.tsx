import React, { useEffect, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { AtlasMark, AtlasWordmark } from '../brand/AtlasMark';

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
    <div className="min-h-screen ledger-login-bg flex items-stretch justify-center">
      <div className="mx-auto flex w-full max-w-5xl flex-col md:flex-row md:min-h-[560px] md:my-10 md:rounded-brand md:overflow-hidden md:border md:border-white/10 md:shadow-shell animate-fade-up">
        {/* Brand plane — first viewport signal */}
        <section className="relative flex flex-1 flex-col justify-between px-8 py-10 md:px-12 md:py-14 text-white">
          <div>
            <AtlasMark size={88} className="mb-8" />
            <h1 className="font-display text-4xl md:text-5xl font-semibold tracking-[0.06em]">
              ATLAS
            </h1>
            <p className="mt-2 font-display text-lg tracking-[0.28em] text-brand-steel uppercase">
              ERP
            </p>
            <div className="mt-6 h-0.5 w-16 bg-brand-steel" />
            <p className="mt-6 max-w-sm text-sm leading-relaxed text-white/65">
              Enterprise ledgers, charts of accounts, and operational control — built for teams that
              live in the numbers.
            </p>
          </div>
          <p className="text-[11px] uppercase tracking-[0.18em] text-white/35">Secure sign-in</p>
        </section>

        {/* Form plane */}
        <section className="flex w-full md:w-[380px] flex-col justify-center bg-brand-paper px-8 py-10 md:px-10">
          <div className="mb-6 md:hidden">
            <AtlasWordmark />
          </div>
          <h2 className="font-display text-xl font-semibold text-brand-ink tracking-tight">
            Sign in
          </h2>
          <p className="mt-1 text-sm text-brand-slate">Use your ATLAS ERP credentials</p>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-brand-ink" htmlFor="username">
                Username
              </label>
              <input
                id="username"
                className="w-full rounded-brand border border-brand-line bg-white px-3 py-2.5 outline-none focus:border-brand-steel"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoFocus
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
                className="w-full rounded-brand border border-brand-line bg-white px-3 py-2.5 outline-none focus:border-brand-steel"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
            {error && (
              <div className="rounded-brand border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                {error}
              </div>
            )}
            <button
              type="submit"
              disabled={isLoading}
              className="w-full rounded-brand bg-brand-ink hover:bg-brand-panel text-white font-medium py-2.5 transition disabled:opacity-60 flex items-center justify-center gap-2"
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
