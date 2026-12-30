import { useEffect, useRef, useState } from 'react';
import { Building2, LogOut, RefreshCw, Settings, UserRound, X } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../contexts/AuthContext';
import { useActiveAccount } from '../../contexts/ActiveAccountContext';
import { useSidebar } from '../../contexts/SidebarContext';
import { useTabs } from '../../contexts/TabContext';
import { cn } from '../../lib/utils';
import apiService from '../../services/apiService';
import { AtlasMark, AtlasWordmark } from '../brand/AtlasMark';
import { CompanyInfoPage } from '../company/CompanyInfoPage';
import { SettingsPage } from '../settings/SettingsPage';

type SyncJob = {
  id: string;
  phase: 'queued' | 'running' | 'succeeded' | 'failed';
  slice: string;
  lastLine?: string | null;
  error?: string | null;
  finishedAt?: string | null;
};

function displayName(user: {
  firstName?: string | null;
  lastName?: string | null;
  username: string;
}) {
  const full = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
  return full || user.username;
}

function initials(user: {
  firstName?: string | null;
  lastName?: string | null;
  username: string;
}) {
  const a = (user.firstName || '').trim();
  const b = (user.lastName || '').trim();
  if (a || b) return `${a.charAt(0)}${b.charAt(0) || a.charAt(1) || ''}`.toUpperCase() || 'U';
  return user.username.slice(0, 2).toUpperCase();
}

export function Header() {
  const { user, isAdmin, logout } = useAuth();
  const { isCollapsed } = useSidebar();
  const { account, clearActiveAccount } = useActiveAccount();
  const { addTab } = useTabs();
  const [syncing, setSyncing] = useState(false);
  const [progressLine, setProgressLine] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const pollRef = useRef<number | null>(null);
  const toastIdRef = useRef<string | number | null>(null);

  const stopPoll = () => {
    if (pollRef.current != null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  useEffect(() => () => stopPoll(), []);

  useEffect(() => {
    if (!menuOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const watchJob = (jobId: string) => {
    stopPoll();
    pollRef.current = window.setInterval(async () => {
      try {
        const res = await apiService.getMinervaSyncJob(jobId);
        const job = res.data as SyncJob;
        if (job?.lastLine) setProgressLine(job.lastLine);
        if (toastIdRef.current != null && job?.lastLine) {
          toast.loading(job.lastLine.slice(0, 120), { id: toastIdRef.current });
        }
        if (job.phase === 'succeeded' || job.phase === 'failed') {
          stopPoll();
          setSyncing(false);
          if (job.phase === 'succeeded') {
            toast.success(job.lastLine || 'Minerva sync finished', {
              id: toastIdRef.current ?? undefined,
            });
          } else {
            toast.error(job.error || job.lastLine || 'Minerva sync failed', {
              id: toastIdRef.current ?? undefined,
            });
          }
          toastIdRef.current = null;
          setTimeout(() => setProgressLine(null), 4000);
        }
      } catch (e: any) {
        stopPoll();
        setSyncing(false);
        toast.error(e?.message || 'Lost sync progress', {
          id: toastIdRef.current ?? undefined,
        });
        toastIdRef.current = null;
      }
    }, 1500);
  };

  const onSyncClick = async () => {
    if (!isAdmin() || syncing) return;
    setSyncing(true);
    setProgressLine('Starting Minerva→ATLAS sync…');
    toastIdRef.current = toast.loading('Starting Minerva→ATLAS sync…');
    try {
      // depots first: ALLSTOCK → stock_sites + rematch SI warehouse from Minerva SITE
      const res = await apiService.startMinervaSync({
        slice: 'depots,movements,docs',
      });
      const job = res.data as SyncJob;
      if (job?.lastLine) setProgressLine(job.lastLine);
      watchJob(job.id);
    } catch (e: any) {
      const msg = e?.message || 'Failed to start sync';
      if (/already running/i.test(msg)) {
        try {
          const active = await apiService.getActiveMinervaSyncJob();
          if (active.data?.id) {
            setProgressLine(active.data.lastLine || 'Sync already running…');
            toast.loading(active.data.lastLine || 'Sync already running…', {
              id: toastIdRef.current ?? undefined,
            });
            watchJob(active.data.id);
            return;
          }
        } catch {
          /* fall through */
        }
      }
      setSyncing(false);
      setProgressLine(null);
      toast.error(msg, { id: toastIdRef.current ?? undefined });
      toastIdRef.current = null;
    }
  };

  const openSettings = () => {
    setMenuOpen(false);
    addTab({
      title: 'Settings',
      path: '/settings',
      component: <SettingsPage />,
      closable: true,
    });
  };

  const openCompanyInfo = () => {
    setMenuOpen(false);
    addTab({
      title: 'Company Info',
      path: '/company-info',
      component: <CompanyInfoPage />,
      closable: true,
    });
  };

  return (
    <header
      className={cn(
        'fixed top-0 right-0 z-30 h-12 border-b border-brand-line bg-white/95 transition-all duration-300',
        isCollapsed ? 'left-16' : 'left-[13.5rem]'
      )}
    >
      <div className="flex h-full items-center justify-between gap-3 px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <AtlasMark size={26} />
          <AtlasWordmark compact />
          {account ? (
            <div
              className="ml-2 flex max-w-[min(420px,42vw)] items-center gap-1.5 rounded border border-brand-steel/25 bg-slate-50 px-2 py-0.5 text-[11px] text-brand-ink"
              title="Active account from Chart of Accounts (create/post party only if in your create/post scope)"
            >
              <span className="shrink-0 font-medium text-brand-slate">Account:</span>
              <span className="truncate font-semibold tracking-wide">
                {account.code}
                <span className="font-normal text-brand-slate"> — {account.name}</span>
              </span>
              <button
                type="button"
                className="ml-0.5 rounded p-0.5 text-brand-slate hover:bg-slate-200 hover:text-brand-ink"
                aria-label="Clear active account"
                onClick={clearActiveAccount}
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ) : null}
        </div>
        <div className="flex max-w-[55%] items-center gap-2">
          {isAdmin() ? (
            <div className="flex min-w-0 items-center gap-2">
              {progressLine ? (
                <span
                  className="hidden max-w-[220px] truncate text-[10px] text-brand-slate sm:inline"
                  title={progressLine}
                >
                  {progressLine}
                </span>
              ) : null}
              <button
                type="button"
                onClick={onSyncClick}
                disabled={syncing}
                title="Sync Minerva → ATLAS (depots + movements + docs, ALIOSS read-only)"
                className={cn(
                  'inline-flex h-7 items-center gap-1.5 rounded border border-brand-steel/30 bg-slate-50 px-2.5 text-[11px] font-medium tracking-wide text-brand-ink',
                  'hover:bg-slate-100 disabled:cursor-wait disabled:opacity-70'
                )}
              >
                <RefreshCw className={cn('h-3.5 w-3.5', syncing && 'animate-spin')} />
                Sync
              </button>
            </div>
          ) : null}

          {user ? (
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                className={cn(
                  'inline-flex h-8 items-center gap-2 rounded-full border border-slate-200 bg-slate-50 pl-1 pr-2.5 text-left transition',
                  'hover:border-slate-300 hover:bg-white',
                  menuOpen && 'border-brand-steel/40 bg-white shadow-sm'
                )}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                title="Account menu"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-brand-ink text-[10px] font-semibold tracking-wide text-white">
                  {user.avatar ? (
                    <img src={user.avatar} alt="" className="h-6 w-6 rounded-full object-cover" />
                  ) : (
                    initials(user)
                  )}
                </span>
                <span className="hidden max-w-[140px] truncate text-[11px] font-medium text-brand-ink sm:inline">
                  {displayName(user)}
                </span>
              </button>

              {menuOpen ? (
                <div
                  role="menu"
                  className="absolute right-0 top-[calc(100%+6px)] z-50 w-56 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-lg"
                >
                  <div className="border-b border-slate-100 px-3 py-2.5">
                    <div className="truncate text-sm font-semibold text-slate-900">
                      {displayName(user)}
                    </div>
                    <div className="truncate text-[11px] text-slate-500">
                      @{user.username}
                      {user.role ? ` · ${user.role}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={openSettings}
                    className="flex w-full items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
                  >
                    <Settings className="h-4 w-4 text-slate-500" />
                    Settings
                  </button>
                  {isAdmin() ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={openCompanyInfo}
                      className="flex w-full items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
                    >
                      <Building2 className="h-4 w-4 text-slate-500" />
                      Company Info
                    </button>
                  ) : null}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      logout();
                    }}
                    className="flex w-full items-center gap-2.5 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
                  >
                    <LogOut className="h-4 w-4 text-slate-500" />
                    Sign out
                  </button>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 text-slate-400">
              <UserRound className="h-4 w-4" />
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
