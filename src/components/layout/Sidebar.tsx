import { useMemo, useState, type ReactNode } from 'react';
import {
  ChevronDown,
  ChevronRight,
  PanelLeftClose,
  PanelLeft,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useTabs } from '../../contexts/TabContext';
import { useSidebar } from '../../contexts/SidebarContext';
import { useUserPreferences } from '../../contexts/UserPreferencesContext';
import {
  ADMIN_NAV_PATH,
  mainNavItems,
  settingsNavItems,
  type NavChild,
  type NavItem,
} from '../../lib/navRegistry';
import {
  getStockOpCloseGuard,
  requestStockOp,
  requestStockOpClose,
  stockOpFromPath,
} from '../../lib/stockOpBus';
import { cn } from '../../lib/utils';
import { AtlasMark, AtlasWordmark } from '../brand/AtlasMark';
import { StockItemsPage } from '../stock/StockItemsPage';
import { SidebarCustomizeModal } from './SidebarCustomizeModal';

export function Sidebar() {
  const { hasAnyPermission, isAdmin } = useAuth();
  const { addTab, activeTabId, tabs } = useTabs();
  const { isCollapsed, toggleSidebar } = useSidebar();
  const { prefs } = useUserPreferences();
  const [settingsOpen, setSettingsOpen] = useState(true);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    '/accounts': true,
    '/stock': true,
  });
  const [navQuery, setNavQuery] = useState('');

  const activeTab = tabs.find((t) => t.id === activeTabId);
  const q = navQuery.trim().toLowerCase();
  const searching = q.length > 0;

  const visible = (perms?: string[], adminOnly?: boolean) => {
    if (adminOnly && !isAdmin()) return false;
    if (!perms?.length) return true;
    return hasAnyPermission(perms as any) || isAdmin();
  };

  const matchesQuery = (label: string, path: string) =>
    !searching || label.toLowerCase().includes(q) || path.toLowerCase().includes(q);

  const openLink = (item: { path: string; label: string; component: ReactNode }) => {
    void (async () => {
      // Stock ops: keep Items grid tab and open a draggable modal over it.
      const stockOp = stockOpFromPath(item.path);
      if (stockOp) {
        // Switching Adjust In ↔ Out / Transfer replaces the open form — confirm if dirty.
        const guard = getStockOpCloseGuard();
        if (guard && !(await guard.confirmDiscard())) return;
        addTab({
          title: 'Items',
          path: '/stock',
          component: <StockItemsPage />,
          closable: true,
        });
        window.setTimeout(() => requestStockOp(stockOp), 60);
        return;
      }
      // Leaving for another form/page auto-closes the stock modal — confirm if dirty.
      const guard = getStockOpCloseGuard();
      if (guard && !(await guard.close())) return;
      requestStockOpClose();
      addTab({
        title: item.label,
        path: item.path,
        component: item.component,
        closable: item.path !== '/dashboard',
        // Sidebar document ops remount so startNewForm shows again.
        remount: item.path.startsWith('/accounts/ops/'),
      });
    })();
  };

  const isActive = (path: string) => activeTab?.path === path;
  const isBranchActive = (rootPath: string) =>
    Boolean(activeTab?.path === rootPath || activeTab?.path?.startsWith(`${rootPath}/`));
  const isSectionOpen = (rootPath: string) => searching || openSections[rootPath] !== false;

  const mainFlat = useMemo(() => {
    const permitted = mainNavItems.filter((item) =>
      visible(item.requiredPermissions, item.adminOnly)
    );
    const hidden = new Set(
      (prefs.sidebar_nav?.hidden || []).filter((p) => p && p !== '/dashboard')
    );
    const visibleItems = permitted.filter((item) => !hidden.has(item.path));
    const order = prefs.sidebar_nav?.order || [];
    if (!order.length) return visibleItems;

    const byPath = new Map(visibleItems.map((item) => [item.path, item]));
    const ordered: NavItem[] = [];
    for (const path of order) {
      if (path === ADMIN_NAV_PATH) continue;
      const item = byPath.get(path);
      if (item) {
        ordered.push(item);
        byPath.delete(path);
      }
    }
    for (const item of visibleItems) {
      if (byPath.has(item.path)) ordered.push(item);
    }
    return ordered;
  }, [hasAnyPermission, isAdmin, prefs.sidebar_nav]);

  const adminHidden = (prefs.sidebar_nav?.hidden || []).includes(ADMIN_NAV_PATH);

  const adminItems = settingsNavItems.filter(
    (item) => visible(item.requiredPermissions, item.adminOnly) && matchesQuery(item.label, item.path)
  );
  const showAdminSection = !adminHidden && adminItems.length > 0;

  /** Place Administration according to saved order when present. */
  const adminOrderIndex = useMemo(() => {
    const order = prefs.sidebar_nav?.order || [];
    const idx = order.indexOf(ADMIN_NAV_PATH);
    if (idx < 0) return null;
    let beforeCount = 0;
    for (let i = 0; i < idx; i++) {
      if (order[i] !== ADMIN_NAV_PATH && mainFlat.some((m) => m.path === order[i])) {
        beforeCount += 1;
      }
    }
    return beforeCount;
  }, [prefs.sidebar_nav, mainFlat]);

  const renderChild = (child: NavChild, depth = 0) => {
    if (child.kind === 'section') {
      if (searching) return null;
      return (
        <div
          key={`sec-${child.id}`}
          className="px-3 pt-2 pb-0.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-white/35"
        >
          — {child.label} —
        </div>
      );
    }
    if (child.kind === 'group') {
      if (searching || !child.label) {
        return child.label ? null : <div key={`gap-${child.id}`} className="h-1" />;
      }
      return (
        <div
          key={`grp-${child.id}`}
          className="px-3 pt-1.5 pb-0.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-brand-steel/80"
        >
          — {child.label} —
        </div>
      );
    }
    if (!visible(child.requiredPermissions)) return null;
    if (!matchesQuery(child.label, child.path) && !matchesQuery('accounts', child.path)) return null;
    const Icon = child.icon;
    const active = isActive(child.path);
    return (
      <button
        key={child.path}
        type="button"
        onClick={() => openLink(child)}
        title={child.label}
        className={cn(
          'relative w-full flex items-center gap-2.5 rounded-brand py-1.5 text-[13px] transition',
          depth > 0 ? 'pl-8 pr-3' : 'px-3',
          active
            ? 'bg-white/[0.08] text-white'
            : 'text-white/65 hover:bg-white/[0.05] hover:text-white'
        )}
      >
        {active && (
          <span className="absolute left-0 top-1 bottom-1 w-0.5 rounded-sm bg-brand-steel" />
        )}
        {Icon ? <Icon className="h-3.5 w-3.5 shrink-0 opacity-80" /> : null}
        <span className="truncate">{child.label}</span>
      </button>
    );
  };

  const renderExpandable = (item: NavItem) => {
    const Icon = item.icon;
    const expanded = isSectionOpen(item.path);
    const branchActive = isBranchActive(item.path);
    const childLinks =
      item.children?.filter((c) => c.kind === 'link' && visible(c.requiredPermissions)) || [];
    const matchingChildren = searching
      ? childLinks.filter((c) => c.kind === 'link' && matchesQuery(c.label, c.path))
      : item.children || [];

    if (searching && matchingChildren.length === 0 && !matchesQuery(item.label, item.path)) {
      return null;
    }

    return (
      <div key={item.path} className="space-y-0.5">
        <button
          type="button"
          onClick={() => {
            if (isCollapsed) {
              openLink(item);
              return;
            }
            if (searching) {
              openLink(item);
              return;
            }
            setOpenSections((prev) => ({
              ...prev,
              [item.path]: !(prev[item.path] !== false),
            }));
          }}
          onDoubleClick={() => openLink(item)}
          title={item.label}
          className={cn(
            'relative w-full flex items-center gap-3 rounded-brand px-3 py-2 text-sm transition',
            branchActive
              ? 'bg-white/[0.08] text-white'
              : 'text-white/70 hover:bg-white/[0.05] hover:text-white',
            isCollapsed && 'justify-center px-2'
          )}
        >
          {branchActive && (
            <span className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-sm bg-brand-steel" />
          )}
          <Icon className="h-4 w-4 shrink-0" />
          {!isCollapsed && (
            <>
              <span className="min-w-0 flex-1 truncate text-left">{item.label}</span>
              {expanded ? (
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-white/45" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-white/45" />
              )}
            </>
          )}
        </button>
        {!isCollapsed && expanded && (
          <div className="pb-1">
            {(searching ? matchingChildren : item.children || []).map((child) =>
              child.kind === 'link'
                ? renderChild(child, 1)
                : searching
                  ? null
                  : renderChild(child, 1)
            )}
          </div>
        )}
      </div>
    );
  };

  const renderSimple = (item: NavItem) => {
    if (!matchesQuery(item.label, item.path)) return null;
    const Icon = item.icon;
    const active = isActive(item.path);
    return (
      <button
        key={item.path}
        type="button"
        onClick={() => openLink(item)}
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
  };

  const renderAdminSection = () => {
    if (!showAdminSection) return null;
    return (
      <div key={ADMIN_NAV_PATH} className="pt-3">
        <button
          type="button"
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
                type="button"
                onClick={() => openLink(item)}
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
    );
  };

  const navNodes: ReactNode[] = [];
  mainFlat.forEach((item, index) => {
    if (adminOrderIndex != null && index === adminOrderIndex) {
      navNodes.push(renderAdminSection());
    }
    navNodes.push(item.children?.length ? renderExpandable(item) : renderSimple(item));
  });
  if (adminOrderIndex == null || adminOrderIndex >= mainFlat.length) {
    navNodes.push(renderAdminSection());
  }

  return (
    <>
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

        <nav className="flex-1 overflow-y-auto px-2 py-3 space-y-0.5">{navNodes}</nav>

        <div className="border-t border-white/10 p-3 space-y-2">
          <div className={cn('flex gap-2', isCollapsed && 'flex-col items-center')}>
            <button
              type="button"
              onClick={toggleSidebar}
              className="rounded-brand p-2 hover:bg-white/10 text-white/70"
              title="Toggle sidebar"
            >
              {isCollapsed ? (
                <PanelLeft className="h-4 w-4" />
              ) : (
                <PanelLeftClose className="h-4 w-4" />
              )}
            </button>
            {!isCollapsed ? (
              <button
                type="button"
                onClick={() => setCustomizeOpen(true)}
                className="flex flex-1 items-center justify-center gap-2 rounded-brand border border-white/10 hover:border-white/20 hover:bg-white/[0.06] px-3 py-2 text-sm text-white/85"
                title="Customize sidebar"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 opacity-80" />
                Customize
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setCustomizeOpen(true)}
                className="rounded-brand p-2 hover:bg-white/10 text-white/70"
                title="Customize sidebar"
                aria-label="Customize sidebar"
              >
                <SlidersHorizontal className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </aside>

      <SidebarCustomizeModal open={customizeOpen} onClose={() => setCustomizeOpen(false)} />
    </>
  );
}
