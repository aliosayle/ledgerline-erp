import React, { useEffect, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';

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
    <div className="min-h-screen ledger-login-bg flex items-center justify-center p-6">
      <div className="w-full max-w-md animate-fade-up rounded-2xl bg-white/95 shadow-shell border border-white/40 overflow-hidden">
        <div className="px-8 pt-8 pb-4 text-center">
          <div className="mx-auto mb-5 h-14 w-14 rounded-xl brand-mark flex items-center justify-center shadow-lg">
            <span className="font-display text-white text-xl font-bold tracking-tight">L</span>
          </div>
          <h1 className="font-display text-3xl font-semibold text-brand-navy tracking-tight">
            Ledgerline
          </h1>
          <p className="mt-2 text-sm text-brand-slate">Corporate ERP skeleton — sign in to continue</p>
        </div>
        <form onSubmit={handleSubmit} className="px-8 pb-8 space-y-4">
          <div className="space-y-1.5">
            <label className="text-sm font-medium text-brand-ink" htmlFor="username">
              Username
            </label>
            <input
              id="username"
              className="w-full rounded-lg border border-slate-200 bg-brand-paper px-3 py-2.5 outline-none focus:border-brand-teal focus:ring-2 focus:ring-brand-teal/20"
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
              className="w-full rounded-lg border border-slate-200 bg-brand-paper px-3 py-2.5 outline-none focus:border-brand-teal focus:ring-2 focus:ring-brand-teal/20"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>
          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </div>
          )}
          <button
            type="submit"
            disabled={isLoading}
            className="w-full rounded-lg bg-brand-navy hover:bg-brand-ink text-white font-medium py-2.5 transition disabled:opacity-60 flex items-center justify-center gap-2"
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
      </div>
    </div>
  );
}
