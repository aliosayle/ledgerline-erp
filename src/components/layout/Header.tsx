import { useAuth } from '../../contexts/AuthContext';
import { useSidebar } from '../../contexts/SidebarContext';
import { cn } from '../../lib/utils';
import { AtlasMark, AtlasWordmark } from '../brand/AtlasMark';

export function Header() {
  const { user } = useAuth();
  const { isCollapsed } = useSidebar();

  return (
    <header
      className={cn(
        'fixed top-0 right-0 z-30 h-12 border-b border-slate-200/80 bg-white/90 backdrop-blur-sm transition-all duration-300',
        isCollapsed ? 'left-16' : 'left-64'
      )}
    >
      <div className="h-full flex items-center justify-between px-4">
        <div className="flex items-center gap-2 text-brand-navy">
          <AtlasMark size={24} className="rounded-md" />
          <AtlasWordmark compact />
        </div>
        <div className="text-xs text-brand-slate truncate max-w-[50%]">
          {user?.username}
          {user?.role ? ` · ${user.role}` : ''}
        </div>
      </div>
    </header>
  );
}
