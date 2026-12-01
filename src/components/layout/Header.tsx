import { useEffect, useRef, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../contexts/AuthContext';
import { useActiveAccount } from '../../contexts/ActiveAccountContext';
import { useSidebar } from '../../contexts/SidebarContext';
import { cn } from '../../lib/utils';
import apiService from '../../services/apiService';
import { AtlasMark, AtlasWordmark } from '../brand/AtlasMark';

type SyncJob = {
  id: string;
  phase: 'queued' | 'running' | 'succeeded' | 'failed';
  slice: string;
  lastLine?: string | null;
  error?: string | null;
  finishedAt?: string | null;
};

export function Header() {
  const { user, isAdmin } = useAuth();
  const { isCollapsed } = useSidebar();
  const { account, clearActiveAccount } = useActiveAccount();
  const [syncing, setSyncing] = useState(false);
  const [progressLine, setProgressLine] = useState<string | null>(null);
  const pollRef = useRef<number | null>(null);
  const toastIdRef = useRef<string | number | null>(null);

  const stopPoll = () => {
    if (pollRef.current != null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  useEffect(() => () => stopPoll(), []);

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
      const res = await apiService.startMinervaSync({ slice: 'movements,docs' });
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

  return (
    <header
      className={cn(
        'fixed top-0 right-0 z-30 h-12 border-b border-brand-line bg-white/95 transition-all duration-300',
        isCollapsed ? 'left-16' : 'left-64'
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
                title="Sync Minerva → ATLAS (movements + docs, ALIOSS read-only)"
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
          <div className="truncate text-xs tracking-wide text-brand-slate">
            {user?.username}
            {user?.role ? ` · ${user.role}` : ''}
          </div>
        </div>
      </div>
    </header>
  );
}
