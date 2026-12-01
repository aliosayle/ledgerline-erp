import { X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useActiveAccount } from '../../contexts/ActiveAccountContext';
import { useSidebar } from '../../contexts/SidebarContext';
import { cn } from '../../lib/utils';
import { AtlasMark, AtlasWordmark } from '../brand/AtlasMark';

export function Header() {
  const { user } = useAuth();
  const { isCollapsed } = useSidebar();
  const { account, clearActiveAccount } = useActiveAccount();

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
        <div className="max-w-[40%] truncate text-xs tracking-wide text-brand-slate">
          {user?.username}
          {user?.role ? ` · ${user.role}` : ''}
        </div>
      </div>
    </header>
  );
}
