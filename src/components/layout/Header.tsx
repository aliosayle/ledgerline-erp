import { useAuth } from '../../contexts/AuthContext';
import { useSidebar } from '../../contexts/SidebarContext';
import { cn } from '../../lib/utils';

export function Header() {
  const { user } = useAuth();
  const { isCollapsed } = useSidebar();

  return (
    <header
      className={cn(
        'fixed top-0 right-0 z-30 h-16 border-b border-slate-200/70 bg-white/75 backdrop-blur-md transition-all duration-300',
        isCollapsed ? 'left-16' : 'left-64'
      )}
    >
      <div className="h-full flex items-center justify-between px-6">
        <div>
          <div className="font-display text-sm font-semibold text-brand-navy tracking-tight">
            Ledgerline Workspace
          </div>
          <div className="text-xs text-brand-slate">
            DevExtreme grids · in-app tabs · corporate shell
          </div>
        </div>
        <div className="text-sm text-brand-slate">{user?.email}</div>
      </div>
    </header>
  );
}
