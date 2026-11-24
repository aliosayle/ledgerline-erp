import { useState } from 'react';
import { ChevronDown, ChevronRight, PanelLeftClose, PanelLeft, Search, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useTabs } from '../../contexts/TabContext';
import { useSidebar } from '../../contexts/SidebarContext';
import { mainNavItems, settingsNavItems, type NavItem } from '../../lib/navRegistry';
import { cn } from '../../lib/utils';
import { AtlasMark, AtlasWordmark } from '../brand/AtlasMark';

export function Sidebar() {
  const { hasAnyPermission, isAdmin, user, logout } = useAuth();
  const { addTab, activeTabId, tabs } = useTabs();
  const { isCollapsed, toggleSidebar } = useSidebar();
  const [settingsOpen, setSettingsOpen] = useState(true);
  const [navQuery, setNavQuery] = useState('');

  const activeTab = tabs.find((t) => t.id === activeTabId);
  const q = navQuery.trim().toLowerCase();
  const searching = q.length > 0;

  const visible = (item: NavItem) => {
    if (item.adminOnly && !isAdmin()) return false;
    if (!item.requiredPermissions?.length) return true;
    return hasAnyPermission(item.requiredPermissions) || isAdmin();
  };

  const matchesQuery = (item: NavItem) =>
    !searching || item.label.toLowerCase().includes(q) || item.path.toLowerCase().includes(q);

  const mainItems = mainNavItems.filter((item) => visible(item) && matchesQuery(item));
  const adminItems = settingsNavItems.filter((item) => visible(item) && matchesQuery(item));
  const showAdminSection = searching ? adminItems.length > 0 : true;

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
        'bg-brand-ink',
        isCollapsed ? 'w-16' : 'w-64'
      )}
    >
      <div
        className={cn(
          'flex items-center gap-3 border-b border-white/10 px-3 py-3.5',
          isCollapsed && 'justify-center px-2'
        )}
      >
        <AtlasMark size={isCollapsed ? 28 : 36} />
        {!isCollapsed && <AtlasWordmark compact tone="light" />}
      </div>

      {!isCollapsed && (
        <div className="px-2 pt-3 pb-1">
          <label className="relative block">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/35" />
            <input
              type="search"
              value={navQuery}
              onChange={(e) => setNavQuery(e.target.value)}
              placeholder="Search menu…"
              className="w-full rounded-brand border border-white/10 bg-white/[0.04] py-1.5 pl-8 pr-8 text-sm text-white placeholder:text-white/35 outline-none focus:border-brand-steel/60"
              aria-label="Search sidebar menu"
            />
            {searching && (
              <button
                type="button"
                onClick={() => setNavQuery('')}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 text-white/45 hover:bg-white/10 hover:text-white"
                title="Clear search"
                aria-label="Clear search"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </label>
        </div>
      )}

      <nav className="flex-1 overflow-y-auto px-2 py-3 space-y-0.5">
        {mainItems.map((item) => {
          const Icon = item.icon;
          const active = isActive(item.path);
          return (
            <button
              key={item.path}
              onClick={() => open(item)}
              title={item.label}
              className={cn(
                'relative w-full flex items-center gap-3 rounded-brand px-3 py-2 text-sm transition',
                active
                  ? 'bg-white/[0.08] text-white'
                  : 'text-white/70 hover:bg-white/[0.05] hover:text-white',
                isCollapsed && 'justify-center px-2'
              )}
            >
              {active && (
                <span className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-sm bg-brand-steel" />
              )}
              <Icon className="h-4 w-4 shrink-0" />
              {!isCollapsed && <span className="truncate">{item.label}</span>}
            </button>
          );
        })}

        {showAdminSection && (
          <div className="pt-3">
            <button
              onClick={() => setSettingsOpen((v) => !v)}
              className={cn(
                'w-full flex items-center gap-2 rounded-brand px-3 py-1.5 text-[10px] uppercase tracking-[0.14em] text-white/40',
                isCollapsed && 'justify-center'
              )}
            >
              {!isCollapsed && (
                <>
                  {searching || settingsOpen ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" />
                  )}
                  Administration
                </>
              )}
            </button>
            {(searching || settingsOpen) &&
              adminItems.map((item) => {
                const Icon = item.icon;
                const active = isActive(item.path);
                return (
                  <button
                    key={item.path}
                    onClick={() => open(item)}
                    title={item.label}
                    className={cn(
                      'relative w-full flex items-center gap-3 rounded-brand px-3 py-2 text-sm transition',
                      active
                        ? 'bg-white/[0.08] text-white'
                        : 'text-white/70 hover:bg-white/[0.05]',
                      isCollapsed && 'justify-center px-2'
                    )}
                  >
                    {active && (
                      <span className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-sm bg-brand-steel" />
                    )}
                    <Icon className="h-4 w-4 shrink-0" />
                    {!isCollapsed && <span className="truncate">{item.label}</span>}
                  </button>
                );
              })}
          </div>
        )}

        {!isCollapsed && searching && mainItems.length === 0 && adminItems.length === 0 && (
          <div className="px-3 py-4 text-xs text-white/40">No menu items match.</div>
        )}
      </nav>

      <div className="border-t border-white/10 p-3 space-y-2">
        {!isCollapsed && user && (
          <div className="px-1 text-xs text-white/55 truncate">
            {user.firstName || user.username}
            <span className="opacity-70"> · {user.role}</span>
          </div>
        )}
        <div className={cn('flex gap-2', isCollapsed && 'flex-col items-center')}>
          <button
            onClick={toggleSidebar}
            className="rounded-brand p-2 hover:bg-white/10 text-white/70"
            title="Toggle sidebar"
          >
            {isCollapsed ? <PanelLeft className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </button>
          {!isCollapsed && (
            <button
              onClick={logout}
              className="flex-1 rounded-brand border border-white/10 hover:border-white/20 hover:bg-white/[0.06] px-3 py-2 text-sm text-white/85"
            >
              Sign out
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
