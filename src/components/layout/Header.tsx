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
        'fixed top-0 right-0 z-30 h-12 border-b border-brand-line bg-white/95 transition-all duration-300',
        isCollapsed ? 'left-16' : 'left-64'
      )}
    >
      <div className="h-full flex items-center justify-between px-4">
        <div className="flex items-center gap-2.5">
          <AtlasMark size={26} />
          <AtlasWordmark compact />
        </div>
        <div className="text-xs text-brand-slate truncate max-w-[50%] tracking-wide">
          {user?.username}
          {user?.role ? ` · ${user.role}` : ''}
        </div>
      </div>
    </header>
  );
}
