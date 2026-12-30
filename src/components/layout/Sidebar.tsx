import { useMemo, useState, type ReactNode } from 'react';
import {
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
} from '../../lib/navRegistry';
import {
  getStockOpCloseGuard,
  requestStockOp,
  requestStockOpClose,
  stockOpFromPath,
} from '../../lib/stockOpBus';
import { requestCoaAction } from '../../lib/coaActionBus';
import { cn } from '../../lib/utils';
import { AtlasMark } from '../brand/AtlasMark';
import { StockItemsPage } from '../stock/StockItemsPage';
import { AccountsPage } from '../accounts/AccountsPage';
import { SidebarCustomizeModal } from './SidebarCustomizeModal';
import { ACCOUNT_OP_GROUPS } from '../../lib/accountOperations';
import { accountOpComponent, accountOpPath } from '../../lib/accountOpNav';
import { JournalsListPage } from '../journals/JournalsListPage';

const INVOICE_OPS = new Set([
  'sales_invoice',
  'sales_return',
  'purchase_invoice',
  'purchase_return',
]);

export function Sidebar() {
  const { hasAnyPermission, isAdmin } = useAuth();
  const { addTab, activeTabId, tabs } = useTabs();
  const { isCollapsed, toggleSidebar } = useSidebar();
  const { prefs } = useUserPreferences();
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const [navQuery, setNavQuery] = useState('');

  const activeTab = tabs.find((t) => t.id === activeTabId);
  const q = navQuery.trim().toLowerCase();
  const searching = q.length > 0;

  const visible = (perms?: string[], adminOnly?: boolean) => {
    if (adminOnly && !isAdmin()) return false;
    if (!perms?.length) return true;
    return hasAnyPermission(perms as any) || isAdmin();
  };

  const hidden = new Set((prefs.sidebar_nav?.hidden || []).filter((p) => p && p !== '/dashboard'));

  const matchesQuery = (label: string, path: string) =>
    !searching || label.toLowerCase().includes(q) || path.toLowerCase().includes(q);

  const openLink = (item: { path: string; label: string; component: ReactNode }) => {
    void (async () => {
      const stockOp = stockOpFromPath(item.path);
      if (stockOp) {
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
      const guard = getStockOpCloseGuard();
      if (guard && !(await guard.close())) return;
      requestStockOpClose();
      addTab({
        title: item.label,
        path: item.path,
        component: item.component,
        closable: item.path !== '/dashboard',
        remount: item.path.startsWith('/accounts/ops/'),
      });
    })();
  };

  const openCoa = (action?: 'new' | 'edit' | 'delete') => {
    openLink({
      path: '/accounts',
      label: 'Chart Of Accounts',
      component: <AccountsPage />,
    });
    if (action) {
      window.setTimeout(() => requestCoaAction(action), 80);
    }
  };

  const isActive = (path: string) => activeTab?.path === path;
  const accountsItem = mainNavItems.find((i) => i.path === '/accounts');
  const stockItem = mainNavItems.find((i) => i.path === '/stock');
  const journalsItem = mainNavItems.find((i) => i.path === '/journals');
  const homeItem = mainNavItems.find((i) => i.path === '/dashboard');

  const docLinks = useMemo(() => {
    return ACCOUNT_OP_GROUPS.flatMap((g) => g.items).map((op) => ({
      path: accountOpPath(op.id),
      label: op.label,
      component: accountOpComponent(op.id),
    }));
  }, []);

  const masterItems = mainNavItems.filter((item) =>
    ['/currencies', '/jobs', '/departments', '/contacts', '/transaction-scopes', '/categories'].includes(
      item.path
    )
  );

  const adminItems = settingsNavItems.filter(
    (item) => visible(item.requiredPermissions, item.adminOnly) && matchesQuery(item.label, item.path)
  );

  const renderItem = (
    label: string,
    path: string,
    onClick: () => void,
    opts?: { indent?: boolean; active?: boolean }
  ) => {
    if (!matchesQuery(label, path)) return null;
    return (
      <button
        key={path + label}
        type="button"
        onClick={onClick}
        title={label}
        className={cn(
          'atlas-sb-item relative w-full flex items-center px-2 py-[3px] text-[12px] text-left',
          opts?.indent && 'pl-5',
          (opts?.active ?? isActive(path)) && 'is-active',
          isCollapsed && 'justify-center px-1'
        )}
      >
        {!isCollapsed ? <span className="truncate">{label}</span> : <span>{label.slice(0, 1)}</span>}
      </button>
    );
  };

  const renderGroup = (
    id: string,
    label: string,
    children: ReactNode,
    visibleGroup = true
  ) => {
    if (!visibleGroup) return null;
    if (searching && !label.toLowerCase().includes(q) && !String(children).toLowerCase().includes(q)) {
      /* still show group when searching children via matchesQuery inside */
    }
    const open = searching || Boolean(openGroups[id]);
    return (
      <div key={id} className="atlas-sb-group">
        <button
          type="button"
          className={cn(
            'atlas-sb-item w-full flex items-center px-2 py-[3px] text-[12px]',
            isCollapsed && 'justify-center'
          )}
          onClick={() => setOpenGroups((prev) => ({ ...prev, [id]: !prev[id] }))}
        >
          {!isCollapsed ? (
            <>
              <span className="truncate">{label}</span>
              <span className="atlas-sb-plus">{open ? '−' : '+'}</span>
            </>
          ) : (
            <span>{label.slice(0, 1)}</span>
          )}
        </button>
        {!isCollapsed && open ? <div className="pb-0.5">{children}</div> : null}
      </div>
    );
  };

  const stockChildren = (stockItem?.children || []).filter(
    (c): c is Extract<NavChild, { kind: 'link' }> => c.kind === 'link' && visible(c.requiredPermissions)
  );

  return (
    <>
      <aside
        className={cn(
          'atlas-sidebar-minerva fixed inset-y-0 left-0 z-40 flex flex-col transition-all duration-300',
          isCollapsed ? 'w-16' : 'w-[13.5rem]'
        )}
      >
        <div className={cn('atlas-sb-brand flex items-center gap-2 px-2 py-2', isCollapsed && 'justify-center')}>
          <AtlasMark size={isCollapsed ? 22 : 26} />
          {!isCollapsed && (
            <div className="min-w-0">
              <div className="truncate text-[13px] font-semibold leading-tight">ATLAS ERP</div>
            </div>
          )}
        </div>

        {!isCollapsed && (
          <div className="px-2 pt-2 pb-1">
            <label className="relative block">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-500" />
              <input
                type="search"
                value={navQuery}
                onChange={(e) => setNavQuery(e.target.value)}
                placeholder="Search All"
                className="atlas-sb-search w-full py-1 pl-7 pr-7 text-[12px] outline-none"
                aria-label="Search sidebar menu"
              />
              {searching && (
                <button
                  type="button"
                  onClick={() => setNavQuery('')}
                  className="absolute right-1 top-1/2 -translate-y-1/2 p-0.5"
                  title="Clear search"
                  aria-label="Clear search"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </label>
            <button
              type="button"
              className="mt-1 w-full border border-[#7a766c] bg-[#d8d4c8] py-0.5 text-[11px]"
              onClick={() => setNavQuery('')}
            >
              Filter
            </button>
          </div>
        )}

        <nav className="flex-1 overflow-y-auto py-1">
          {homeItem && !hidden.has('/dashboard') && visible(homeItem.requiredPermissions)
            ? renderItem('Home', '/dashboard', () =>
                openLink({ path: '/dashboard', label: 'Home', component: homeItem.component })
              )
            : null}

          {accountsItem && !hidden.has('/accounts') && visible(accountsItem.requiredPermissions) ? (
            <>
              {renderItem('Chart Of Accounts', '/accounts', () => openCoa(), {
                active: isActive('/accounts'),
              })}
              {!isCollapsed && (
                <>
                  {renderItem('New', '/accounts/new', () => openCoa('new'), { indent: true, active: false })}
                  {renderItem('Edit', '/accounts/edit', () => openCoa('edit'), { indent: true, active: false })}
                  {renderItem('Delete', '/accounts/delete', () => openCoa('delete'), {
                    indent: true,
                    active: false,
                  })}
                  {docLinks.map((doc) =>
                    renderItem(doc.label, doc.path, () => openLink(doc), { indent: false })
                  )}
                </>
              )}
            </>
          ) : null}

          {stockItem && !hidden.has('/stock') && visible(stockItem.requiredPermissions)
            ? renderGroup(
                'stock',
                'Stock',
                stockChildren.map((child) =>
                  renderItem(child.label, child.path, () => openLink(child), { indent: true })
                )
              )
            : null}

          {journalsItem && !hidden.has('/journals') && visible(journalsItem.requiredPermissions)
            ? renderGroup(
                'journals',
                'Journals',
                renderItem('Journals', '/journals', () =>
                  openLink({
                    path: '/journals',
                    label: 'Journals',
                    component: <JournalsListPage />,
                  })
                , { indent: true })
              )
            : null}

          {accountsItem && !hidden.has('/accounts')
            ? renderGroup(
                'invoices',
                'Invoices',
                docLinks
                  .filter((d) => INVOICE_OPS.has(d.path.replace('/accounts/ops/', '')))
                  .map((doc) => renderItem(doc.label, `${doc.path}-inv`, () => openLink(doc), { indent: true }))
              )
            : null}

          {renderGroup(
            'assembly',
            'Assembly',
            <div className="px-5 py-1 text-[11px] text-[#444]">No ATLAS module yet</div>
          )}
          {renderGroup(
            'importation',
            'Importation',
            <div className="px-5 py-1 text-[11px] text-[#444]">No ATLAS module yet</div>
          )}
          {renderGroup(
            'assets',
            'Assets Manager',
            <div className="px-5 py-1 text-[11px] text-[#444]">No ATLAS module yet</div>
          )}

          {renderGroup(
            'masters',
            'Masters',
            masterItems
              .filter((item) => !hidden.has(item.path) && visible(item.requiredPermissions, item.adminOnly))
              .map((item) =>
                renderItem(item.label, item.path, () => openLink(item), { indent: true })
              )
          )}

          {!hidden.has(ADMIN_NAV_PATH) && adminItems.length
            ? renderGroup(
                'admin',
                'Administration',
                adminItems.map((item) =>
                  renderItem(item.label, item.path, () => openLink(item), { indent: true })
                )
              )
            : null}
        </nav>

        <div className="border-t border-[#6f6b60] p-2 space-y-1">
          <div className={cn('flex gap-1', isCollapsed && 'flex-col items-center')}>
            <button
              type="button"
              onClick={toggleSidebar}
              className="p-1 hover:bg-[#cfcbbe]"
              title="Toggle sidebar"
            >
              {isCollapsed ? <PanelLeft className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
            </button>
            {!isCollapsed ? (
              <button
                type="button"
                onClick={() => setCustomizeOpen(true)}
                className="flex flex-1 items-center justify-center gap-1 border border-[#7a766c] bg-[#d8d4c8] px-2 py-1 text-[11px]"
                title="Customize sidebar"
              >
                <SlidersHorizontal className="h-3 w-3" />
                Customize
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setCustomizeOpen(true)}
                className="p-1"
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
