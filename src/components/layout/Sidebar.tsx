import { useState } from 'react';
import { ChevronDown, ChevronRight, PanelLeftClose, PanelLeft } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useTabs } from '../../contexts/TabContext';
import { useSidebar } from '../../contexts/SidebarContext';
import { mainNavItems, settingsNavItems, type NavItem } from '../../lib/navRegistry';
import { cn } from '../../lib/utils';

export function Sidebar() {
  const { hasAnyPermission, isAdmin, user, logout } = useAuth();
  const { addTab, activeTabId, tabs } = useTabs();
  const { isCollapsed, toggleSidebar } = useSidebar();
  const [settingsOpen, setSettingsOpen] = useState(true);

  const activeTab = tabs.find((t) => t.id === activeTabId);

  const visible = (item: NavItem) => {
    if (item.adminOnly && !isAdmin()) return false;
    if (!item.requiredPermissions?.length) return true;
    return hasAnyPermission(item.requiredPermissions) || isAdmin();
  };

  const open = (item: NavItem) => {
    addTab({
      title: item.label,
      path: item.path,
      component: item.component,
      closable: item.path !== '/dashboard',
    });
  };

  const isActive = (path: string) => activeTab?.path === path;

  return (
    <aside
      className={cn(
        'fixed inset-y-0 left-0 z-40 flex flex-col border-r border-white/10 text-white transition-all duration-300',
        'bg-gradient-to-b from-brand-navy via-[#0c2f4a] to-[#0a3d3a]',
        isCollapsed ? 'w-16' : 'w-64'
      )}
    >
      <div className={cn('flex items-center gap-3 px-4 py-5 border-b border-white/10', isCollapsed && 'justify-center px-2')}>
        <div className="h-9 w-9 shrink-0 rounded-lg brand-mark flex items-center justify-center shadow">
          <span className="font-display font-bold">L</span>
        </div>
        {!isCollapsed && (
          <div className="min-w-0 animate-fade-up">
            <div className="font-display font-semibold tracking-tight truncate">Ledgerline</div>
            <div className="text-[11px] text-teal-100/80 truncate">ERP Template</div>
          </div>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto px-2 py-3 space-y-1">
        {mainNavItems.filter(visible).map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.path}
              onClick={() => open(item)}
              title={item.label}
              className={cn(
                'w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition',
                isActive(item.path)
                  ? 'bg-white/15 text-white shadow-inner'
                  : 'text-slate-200 hover:bg-white/10 hover:text-white',
                isCollapsed && 'justify-center px-2'
              )}
            >
              <Icon className="h-4 w-4 shrink-0" />
              {!isCollapsed && <span className="truncate">{item.label}</span>}
            </button>
          );
        })}

        <div className="pt-3">
          <button
            onClick={() => setSettingsOpen((v) => !v)}
            className={cn(
              'w-full flex items-center gap-2 rounded-lg px-3 py-2 text-xs uppercase tracking-wide text-teal-100/70',
              isCollapsed && 'justify-center'
            )}
          >
            {!isCollapsed && (
              <>
                {settingsOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                Administration
              </>
            )}
          </button>
          {settingsOpen &&
            settingsNavItems.filter(visible).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.path}
                  onClick={() => open(item)}
                  title={item.label}
                  className={cn(
                    'w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition',
                    isActive(item.path)
                      ? 'bg-white/15 text-white'
                      : 'text-slate-200 hover:bg-white/10',
                    isCollapsed && 'justify-center px-2'
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  {!isCollapsed && <span className="truncate">{item.label}</span>}
                </button>
              );
            })}
        </div>
      </nav>

      <div className="border-t border-white/10 p-3 space-y-2">
        {!isCollapsed && user && (
          <div className="px-1 text-xs text-teal-100/80 truncate">
            {user.firstName || user.username}
            <span className="opacity-70"> · {user.role}</span>
          </div>
        )}
        <div className={cn('flex gap-2', isCollapsed && 'flex-col items-center')}>
          <button
            onClick={toggleSidebar}
            className="rounded-lg p-2 hover:bg-white/10 text-slate-200"
            title="Toggle sidebar"
          >
            {isCollapsed ? <PanelLeft className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </button>
          {!isCollapsed && (
            <button
              onClick={logout}
              className="flex-1 rounded-lg bg-white/10 hover:bg-white/15 px-3 py-2 text-sm"
            >
              Sign out
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
