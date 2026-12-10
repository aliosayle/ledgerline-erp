import { useCallback, useEffect, useMemo, useRef, useState, type HTMLAttributes } from 'react';
import DataGrid, {
  Column,
  Button as GridButton,
  Editing,
  Form,
  Lookup,
  Popup,
  Selection,
  Toolbar,
  Item as GridItem,
} from 'devextreme-react/data-grid';
import type { DataGridRef } from 'devextreme-react/data-grid';
import DxDataGrid from 'devextreme/ui/data_grid';
import { Item as FormItem, GroupItem, Label, RequiredRule } from 'devextreme-react/form';
import { CheckBox } from 'devextreme-react/check-box';
import DateBox from 'devextreme-react/date-box';
import TextBox from 'devextreme-react/text-box';
import DxPopup from 'devextreme-react/popup';
import CustomStore from 'devextreme/data/custom_store';
import query from 'devextreme/data/query';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import type { Account, Currency } from '../../types';
import { AccountMovementsPage } from './AccountMovementsPage';
import {
  ErpGridChrome,
  erpGridProps,
  onErpGridExporting,
  pinActionsToolbarOptions,
  useErpGridLayout,
} from '../../lib/erpDataGrid';
import { ErpPageSearchBar, useErpGridPageSearch } from '../../lib/erpGridPageSearch';
import { cn } from '../../lib/utils';
import { useActiveAccount } from '../../contexts/ActiveAccountContext';
import { useAuth } from '../../contexts/AuthContext';
import { useUserPreferences } from '../../contexts/UserPreferencesContext';
import {
  masterLookupDisplay,
  masterLookupStore,
  masterSelectInitialized,
} from '../../lib/masterLookups';

type AccountsView = 'accounts' | 'movements';

const STORAGE_KEY = 'ledgerline-accounts-grid-v8';
/** Filtered CoA account ids for Statement Prev/Next (same page + session backup). */
const STATEMENT_NAV_IDS_KEY = 'ledgerline-accounts-statement-nav-ids';

/** Apply CoA grid filter/sort to local rows → ordered ids (full set, not just current page). */
function snapshotFilteredAccountIds(
  grid: { getCombinedFilter?: (withFilterRow?: boolean) => unknown; getDataSource?: () => any } | null | undefined,
  allRows: Account[]
): string[] {
  if (!allRows.length) return [];
  try {
    const filter = grid?.getCombinedFilter?.(true);
    const sortOpts = grid?.getDataSource?.()?.sort?.() as
      | { selector?: string; desc?: boolean }[]
      | null
      | undefined;
    let q = query(allRows.slice());
    if (filter) q = q.filter(filter as any);
    if (Array.isArray(sortOpts)) {
      for (const s of sortOpts) {
        if (!s?.selector) continue;
        q = q.sortBy(s.selector, !!s.desc);
      }
    }
    return q
      .toArray()
      .map((r: Account) => String(r?.id || ''))
      .filter(Boolean);
  } catch {
    return allRows.map((r) => String(r.id)).filter(Boolean);
  }
}

function readStoredStatementNavIds(): string[] {
  try {
    const raw = sessionStorage.getItem(STATEMENT_NAV_IDS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function writeStoredStatementNavIds(ids: string[]) {
  try {
    sessionStorage.setItem(STATEMENT_NAV_IDS_KEY, JSON.stringify(ids));
  } catch {
    /* ignore quota / private mode */
  }
}
const FORCE_VISIBLE = [
  'code',
  'name',
  'debit',
  'credit',
  'category',
  'contact',
  'phone',
  'paymentDays',
  'creditLimit',
];
const CONTROL_TYPES = [
  { value: 'receivable', text: 'Receivable' },
  { value: 'payable', text: 'Payable' },
];

function parentDisplay(item: Account | null | undefined) {
  if (!item) return '';
  return `${item.code} — ${item.name}`;
}

function parentLabel(row: Account) {
  if (!row?.parentCode) return '';
  return row.parentName ? `${row.parentCode} — ${row.parentName}` : row.parentCode;
}

/** Same notion as backend assertPostableAccount / isMainAccount: Header flag or has children. */
function isMainAccount(row: Account, parentIds: Set<string>) {
  return Boolean(row.isHeader) || parentIds.has(row.id);
}

function toYmd(d: Date | null): string | null {
  if (!d || Number.isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function AccountsPage() {
  const { hasAnyPermission, isAdmin } = useAuth();
  const { prefs, setPref } = useUserPreferences();
  const dateFmt = prefs.date_display_format;
  const canEditAccount =
    isAdmin() || hasAnyPermission(['accounts:edit', 'accounts:write', 'accounts:create', 'accounts:delete']);
  const canDeleteAccount =
    isAdmin() || hasAnyPermission(['accounts:delete', 'accounts:write']);
  const canStatement =
    isAdmin() ||
    hasAnyPermission([
      'reports:account_statement',
      'account_movements:view_history',
      'account_movements:view_list',
      'accounts:view_balance',
    ]);

  const [rows, setRows] = useState<Account[]>([]);
  const [currencies, setCurrencies] = useState<Currency[]>([]);
  const [accountCategories, setAccountCategories] = useState<{ id: string; name: string }[]>([]);
  const [priceCategories, setPriceCategories] = useState<{ id: string; name: string }[]>([]);
  const [contactOptions, setContactOptions] = useState<{ id: string; name: string }[]>([]);
  const [view, setView] = useState<AccountsView>('accounts');
  const [selectedAccount, setSelectedAccount] = useState<Account | null>(null);
  /** Ordered account ids from the filtered CoA when Statement was opened (Prev/Next). */
  const [statementNavIds, setStatementNavIds] = useState<string[]>(() => readStoredStatementNavIds());
  /** Prefer shared prefs context (Settings page + CoA toolbar). */
  const hideMainAccounts = prefs.coa_hide_main_accounts;
  const [statementAccount, setStatementAccount] = useState<Account | null>(null);
  const [statementFrom, setStatementFrom] = useState<Date | null>(null);
  const [statementTo, setStatementTo] = useState<Date | null>(null);
  const [statementIncludeChildren, setStatementIncludeChildren] = useState(false);
  const [statementQ, setStatementQ] = useState('');
  const [statementBusy, setStatementBusy] = useState(false);
  const editingRowIdRef = useRef<string | null>(null);
  const gridRef = useRef<DataGridRef>(null);
  const { setActiveAccount, clearActiveAccount } = useActiveAccount();

  const parentIds = useMemo(() => {
    const s = new Set<string>();
    for (const r of rows) {
      if (r.parentId) s.add(r.parentId);
    }
    return s;
  }, [rows]);

  const displayRows = useMemo(() => {
    if (!hideMainAccounts) return rows;
    return rows.filter((r) => !isMainAccount(r, parentIds));
  }, [rows, hideMainAccounts, parentIds]);

  const syncActiveFromRow = useCallback(
    (row: Account | null) => {
      if (!row?.id || !row.code) {
        clearActiveAccount();
        return;
      }
      // Main/header or inactive accounts are not postable — skip sticky ops context.
      if (isMainAccount(row, parentIds) || row.isActive === false) {
        clearActiveAccount();
        return;
      }
      setActiveAccount({ id: row.id, code: row.code, name: row.name || '' });
    },
    [setActiveAccount, clearActiveAccount, parentIds]
  );

  const openStatementForm = useCallback(
    (row: Account | undefined | null) => {
      if (!row?.id) {
        toast.message('Select an account first');
        return;
      }
      if (!canStatement) {
        toast.error('Insufficient permissions for account statement');
        return;
      }
      const now = new Date();
      const start = new Date(now.getFullYear(), 0, 1);
      setStatementAccount(row);
      setStatementFrom(start);
      setStatementTo(now);
      const isMain = Boolean(row.isHeader) || parentIds.has(row.id);
      setStatementIncludeChildren(isMain || prefs.statement_include_children);
      setStatementQ('');
    },
    [canStatement, parentIds, prefs.statement_include_children]
  );

  const generateStatementPdf = useCallback(async () => {
    if (!statementAccount?.id) return;
    setStatementBusy(true);
    try {
      const { blob, filename } = await apiService.downloadAccountStatementPdf(statementAccount.id, {
        from: toYmd(statementFrom),
        to: toYmd(statementTo),
        includeChildren: statementIncludeChildren,
        q: statementQ.trim() || null,
      });
      const safeCode = String(statementAccount.code || 'account').replace(/[^\w.-]+/g, '_');
      const fallbackName = `account-statement-${safeCode}-${toYmd(new Date()) || 'export'}.pdf`;
      // Prefer server Content-Disposition; fall back when cross-origin hides the header.
      const useName =
        filename && !filename.includes(statementAccount.id) ? filename : fallbackName;
      downloadBlob(blob, useName);
      toast.success(`Statement PDF ready — ${statementAccount.code}`);
      setStatementAccount(null);
    } catch (e: any) {
      toast.error(e.message || 'Failed to generate statement');
    } finally {
      setStatementBusy(false);
    }
  }, [
    statementAccount,
    statementFrom,
    statementTo,
    statementIncludeChildren,
    statementQ,
  ]);

  const captureStatementNavFromList = useCallback(
    (preferId?: string | null) => {
      const grid = gridRef.current?.instance?.() as
        | { getCombinedFilter?: (withFilterRow?: boolean) => unknown; getDataSource?: () => any }
        | undefined;
      let ids = snapshotFilteredAccountIds(grid, displayRows);
      const prefer = preferId ? String(preferId) : '';
      if (prefer && !ids.includes(prefer)) {
        ids = [...ids, prefer];
      }
      setStatementNavIds(ids);
      writeStoredStatementNavIds(ids);
      return ids;
    },
    [displayRows]
  );

  const openMovements = useCallback(
    (row: Account | undefined | null) => {
      if (!row?.id) {
        toast.message('Select an account first');
        return;
      }
      captureStatementNavFromList(row.id);
      setSelectedAccount(row);
      syncActiveFromRow(row);
      setView('movements');
    },
    [syncActiveFromRow, captureStatementNavFromList]
  );

  const goStatementNav = useCallback(
    (dir: -1 | 1) => {
      const ids = statementNavIds.length ? statementNavIds : readStoredStatementNavIds();
      if (!ids.length) {
        toast.message('Open Statement from the CoA list (double-click) to navigate filtered accounts');
        return;
      }
      const curId = selectedAccount?.id ? String(selectedAccount.id) : '';
      let idx = curId ? ids.indexOf(curId) : -1;
      if (idx < 0) idx = 0;
      const nextIdx = idx + dir;
      if (nextIdx < 0 || nextIdx >= ids.length) return;
      const nextId = ids[nextIdx];
      const nextRow = displayRows.find((r) => String(r.id) === nextId) || rows.find((r) => String(r.id) === nextId) || null;
      if (!nextRow) {
        toast.message('Account no longer in the loaded CoA — refresh Accounts');
        return;
      }
      setSelectedAccount(nextRow);
      syncActiveFromRow(nextRow);
      try {
        gridRef.current?.instance()?.selectRows?.([nextId], false);
      } catch {
        /* ignore */
      }
      if (view !== 'movements') setView('movements');
    },
    [statementNavIds, selectedAccount, displayRows, rows, syncActiveFromRow, view]
  );

  const statementNavIndex = useMemo(() => {
    const ids = statementNavIds.length ? statementNavIds : readStoredStatementNavIds();
    if (!selectedAccount?.id || !ids.length) return -1;
    return ids.indexOf(String(selectedAccount.id));
  }, [statementNavIds, selectedAccount?.id]);

  const statementNavCount = statementNavIds.length || readStoredStatementNavIds().length;

  const {
    layoutReady,
    pinned,
    togglePinned,
    applyPinToGrid,
    stateStoringProps,
    saveToolbarOptions,
    resetToolbarOptions,
  } = useErpGridLayout(STORAGE_KEY, gridRef, true, { forceVisibleFields: FORCE_VISIBLE });
  const pageSearch = useErpGridPageSearch(gridRef);

  const loadCategoryMasters = useCallback(async () => {
    try {
      const [acctCats, priceCats] = await Promise.all([
        apiService.getCategories({ kind: 'account', activeOnly: true }),
        apiService.getCategories({ kind: 'price', activeOnly: true }),
      ]);
      setAccountCategories(acctCats.data || []);
      setPriceCategories(priceCats.data || []);
    } catch {
      /* keep prior lists */
    }
  }, []);

  const loadContactMasters = useCallback(async () => {
    try {
      const res = await apiService.getMasters('contacts');
      const opts = (res.data || [])
        .filter((r: any) => r?.isActive !== false)
        .map((r: any) => {
          const id = String(r.sourceId || r.code || r.name || '').trim();
          const name = String(r.name || id).trim();
          return id ? { id, name: name && name !== id ? `${id} — ${name}` : name || id } : null;
        })
        .filter(Boolean) as { id: string; name: string }[];
      setContactOptions(opts);
    } catch {
      /* keep prior */
    }
  }, []);

  const load = useCallback(async () => {
    try {
      const [a, c, acctCats, priceCats, contacts] = await Promise.all([
        apiService.getAccounts(),
        apiService.getCurrencies(),
        apiService.getCategories({ kind: 'account', activeOnly: true }),
        apiService.getCategories({ kind: 'price', activeOnly: true }),
        apiService.getMasters('contacts'),
      ]);
      setRows(a.data);
      setCurrencies(c.data);
      setAccountCategories(acctCats.data || []);
      setPriceCategories(priceCats.data || []);
      const opts = (contacts.data || [])
        .filter((r: any) => r?.isActive !== false)
        .map((r: any) => {
          const id = String(r.sourceId || r.code || r.name || '').trim();
          const name = String(r.name || id).trim();
          return id ? { id, name: name && name !== id ? `${id} — ${name}` : name || id } : null;
        })
        .filter(Boolean) as { id: string; name: string }[];
      setContactOptions(opts);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load accounts');
    }
  }, []);

  const deactivateAccount = useCallback(
    async (row: Account | undefined | null) => {
      if (!row?.id) return;
      if (!canEditAccount) {
        toast.error('Insufficient permissions to deactivate accounts');
        return;
      }
      if (row.isActive === false) {
        toast.message('Account is already inactive');
        return;
      }
      if (
        !window.confirm(
          `Deactivate account ${row.code} — ${row.name}?\nIt will stay in the CoA but be hidden from pickers and blocked from posting.`
        )
      ) {
        return;
      }
      try {
        await apiService.deactivateAccount(row.id);
        toast.success(`Deactivated ${row.code}`);
        if (selectedAccount?.id === row.id) {
          clearActiveAccount();
        }
        await load();
      } catch (e: any) {
        toast.error(e.message || 'Deactivate failed');
      }
    },
    [canEditAccount, selectedAccount?.id, clearActiveAccount, load]
  );

  const activateAccount = useCallback(
    async (row: Account | undefined | null) => {
      if (!row?.id) return;
      if (!canEditAccount) {
        toast.error('Insufficient permissions to activate accounts');
        return;
      }
      try {
        await apiService.activateAccount(row.id);
        toast.success(`Activated ${row.code}`);
        await load();
      } catch (e: any) {
        toast.error(e.message || 'Activate failed');
      }
    },
    [canEditAccount, load]
  );

  useEffect(() => {
    void load();
  }, [load]);

  const toggleHideMainAccounts = useCallback(async () => {
    const next = !hideMainAccounts;
    if (next && selectedAccount && isMainAccount(selectedAccount, parentIds)) {
      setSelectedAccount(null);
      clearActiveAccount();
    }
    try {
      await setPref('coa_hide_main_accounts', next);
    } catch (e: any) {
      toast.error(e.message || 'Failed to save preference');
    }
  }, [hideMainAccounts, selectedAccount, parentIds, clearActiveAccount, setPref]);

  useEffect(() => {
    if (view !== 'accounts') return;
    applyPinToGrid(gridRef.current?.instance());
  }, [pinned, applyPinToGrid, rows, view]);

  // display:none on the inactive nested pane breaks DX sizes — remeasure the visible one.
  useEffect(() => {
    const id = window.requestAnimationFrame(() => {
      const root = document.querySelector('.accounts-form-compact');
      if (!root) return;
      root.querySelectorAll('.dx-datagrid').forEach((node) => {
        const el = node as HTMLElement;
        if (el.offsetParent == null && el.getClientRects().length === 0) return;
        try {
          (DxDataGrid.getInstance(el) as { updateDimensions?: () => void } | undefined)?.updateDimensions?.();
        } catch {
          /* ignore */
        }
      });
      if (view === 'accounts') {
        try {
          gridRef.current?.instance()?.updateDimensions?.();
        } catch {
          /* ignore */
        }
      }
    });
    const t = window.setTimeout(() => {
      try {
        gridRef.current?.instance()?.updateDimensions?.();
      } catch {
        /* ignore */
      }
    }, 50);
    return () => {
      window.cancelAnimationFrame(id);
      window.clearTimeout(t);
    };
  }, [view]);

  const parentStore = useMemo(
    () =>
      new CustomStore({
        key: 'id',
        useDefaultSearch: false,
        byKey: async (key: string) => {
          const res = await apiService.getAccount(String(key));
          return res.data;
        },
        load: async (loadOptions) => {
          const q = String(loadOptions.searchValue ?? '').trim();
          const res = await apiService.searchAccounts(q, {
            limit: 40,
            excludeId: editingRowIdRef.current,
            // Parent picker may still target inactive parents for hierarchy edits.
            activeOnly: false,
          });
          return res.data;
        },
      }),
    []
  );

  const parentEditorOptions = useMemo(
    () => ({
      dataSource: parentStore,
      valueExpr: 'id',
      displayExpr: parentDisplay,
      searchEnabled: true,
      searchTimeout: 200,
      minSearchLength: 0,
      showDataBeforeSearch: true,
      showClearButton: true,
      wrapItemText: true,
      placeholder: '',
      noDataText: 'No accounts found',
      dropDownOptions: { width: 460, maxHeight: 300 },
    }),
    [parentStore]
  );

  const currencyEditorOptions = useMemo(
    () => ({
      dataSource: currencies,
      valueExpr: 'id',
      displayExpr: (c: Currency) => (c ? `${c.code} — ${c.name}` : ''),
      searchEnabled: true,
      searchExpr: ['code', 'name', 'sourceCode'],
      showClearButton: true,
      placeholder: '',
    }),
    [currencies]
  );

  const accountCategoryEditorOptions = useMemo(
    () => ({
      dataSource: accountCategories,
      valueExpr: 'name',
      displayExpr: 'name',
      searchEnabled: true,
      searchExpr: ['name', 'code'],
      showClearButton: true,
      placeholder: '',
      onFocusIn: () => {
        void loadCategoryMasters();
      },
      onOpened: () => {
        void loadCategoryMasters();
      },
    }),
    [accountCategories, loadCategoryMasters]
  );

  const jobStore = useMemo(() => masterLookupStore('jobs'), []);
  const departStore = useMemo(() => masterLookupStore('departments'), []);

  const jobEditorOptions = useMemo(
    () => ({
      dataSource: jobStore,
      valueExpr: 'id',
      displayExpr: masterLookupDisplay,
      searchEnabled: true,
      showClearButton: true,
      placeholder: '',
      onInitialized: masterSelectInitialized,
    }),
    [jobStore]
  );

  const departEditorOptions = useMemo(
    () => ({
      dataSource: departStore,
      valueExpr: 'id',
      displayExpr: masterLookupDisplay,
      searchEnabled: true,
      showClearButton: true,
      placeholder: '',
      onInitialized: masterSelectInitialized,
    }),
    [departStore]
  );

  const contactEditorOptions = useMemo(
    () => ({
      dataSource: contactOptions,
      valueExpr: 'id',
      displayExpr: 'name',
      searchEnabled: true,
      searchExpr: ['id', 'name'],
      showClearButton: true,
      placeholder: '',
      onInitialized: masterSelectInitialized,
      onFocusIn: () => {
        void loadContactMasters();
      },
      onOpened: () => {
        void loadContactMasters();
      },
    }),
    [contactOptions, loadContactMasters]
  );

  const priceCategoryEditorOptions = useMemo(
    () => ({
      dataSource: priceCategories,
      valueExpr: 'name',
      displayExpr: 'name',
      searchEnabled: true,
      searchExpr: ['name', 'code'],
      showClearButton: true,
      placeholder: '',
      onFocusIn: () => {
        void loadCategoryMasters();
      },
      onOpened: () => {
        void loadCategoryMasters();
      },
    }),
    [priceCategories, loadCategoryMasters]
  );

  const statementTabLabel = selectedAccount
    ? `Statement · ${selectedAccount.code}`
    : 'Statement';

  const refreshToolbarOptions = useMemo(
    () => ({
      icon: 'refresh',
      hint: 'Refresh',
      onClick: () => void load(),
    }),
    [load]
  );

  const pinToolbarOptions = useMemo(
    () => pinActionsToolbarOptions(pinned, togglePinned),
    [pinned, togglePinned]
  );

  const hideMainToolbarOptions = useMemo(
    () => ({
      text: hideMainAccounts ? 'Show main accounts' : 'Hide main accounts',
      hint: hideMainAccounts
        ? 'Show header/parent (main) accounts in the grid'
        : 'Hide header/parent (main) accounts from the grid',
      onClick: () => void toggleHideMainAccounts(),
    }),
    [hideMainAccounts, toggleHideMainAccounts]
  );

  const tabStrip = (
    <div className="accounts-view-tabs flex shrink-0 flex-wrap items-center gap-1 border-b border-slate-200/80 bg-white px-2 py-1.5 text-sm">
      <button
        type="button"
        onClick={() => setView('accounts')}
        className={cn(
          'rounded px-2 py-1',
          view === 'accounts' ? 'bg-slate-800 text-white' : 'text-slate-600 hover:bg-slate-100'
        )}
      >
        Accounts
      </button>
      <button
        type="button"
        onClick={() => openMovements(selectedAccount)}
        title={
          selectedAccount
            ? `Statement for ${selectedAccount.code}`
            : 'Select an account (or double-click a row)'
        }
        className={cn(
          'max-w-[min(28rem,55vw)] truncate rounded px-2 py-1',
          view === 'movements'
            ? 'bg-slate-800 text-white'
            : selectedAccount
              ? 'text-slate-600 hover:bg-slate-100'
              : 'cursor-not-allowed text-slate-400'
        )}
      >
        {statementTabLabel}
      </button>
    </div>
  );

  const showAccounts = view === 'accounts';
  const showMovements = view === 'movements' && Boolean(selectedAccount);

  // Nested keep-alive: CoA grid stays mounted when opening movements so DX search/filters
  // remain the live session — not a remount that reloads a stale stateStoring snapshot.
  return (
    <div className="flex h-full min-h-0 flex-col erp-grid-host accounts-form-compact">
      {tabStrip}

      <div
        className={cn('min-h-0 flex-1 flex flex-col', !showAccounts && 'hidden')}
        hidden={!showAccounts}
        {...(!showAccounts ? ({ inert: '' } as HTMLAttributes<HTMLDivElement>) : {})}
        aria-hidden={!showAccounts}
      >
        {!layoutReady ? (
          <div className="min-h-0 flex-1" />
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            <ErpPageSearchBar api={pageSearch} placeholder="Search code or name…" />
            <DataGrid
            ref={gridRef}
            {...erpGridProps}
            dataSource={displayRows}
            keyExpr="id"
            height="100%"
            selectedRowKeys={selectedAccount?.id ? [selectedAccount.id] : []}
            onExporting={(e) => void onErpGridExporting(e, 'chart-of-accounts')}
            onSelectionChanged={(e) => {
              const row = (e.selectedRowsData?.[0] as Account | undefined) || null;
              setSelectedAccount(row);
              syncActiveFromRow(row);
            }}
            onRowDblClick={(e) => openMovements(e.data as Account)}
            onCellDblClick={(e) => {
              if (e.column?.type === 'buttons') return;
              openMovements(e.data as Account);
            }}
            onContentReady={(e) => {
              applyPinToGrid(e.component);
              pageSearch.onGridContentReady();
              try {
                e.component.columnOption('code', { visible: true });
                e.component.columnOption('id', { visible: false, showInColumnChooser: false });
                e.component.columnOption('parentId', { visible: false, showInColumnChooser: false });
                e.component.columnOption('currencyId', { visible: false, showInColumnChooser: false });
              } catch {
                /* ignore */
              }
            }}
            onEditingStart={(e) => {
              editingRowIdRef.current = (e.data as Account | undefined)?.id ?? null;
              void loadCategoryMasters();
            }}
            onInitNewRow={(e) => {
              editingRowIdRef.current = null;
              e.data.isActive = true;
              e.data.isHeader = false;
              e.data.level = 1;
              e.data.sortOrder = 0;
              e.data.autoBillingActive = false;
              e.data.jobObligatory = false;
              e.data.departObligatory = false;
              e.data.contactObligatory = false;
              void loadCategoryMasters();
            }}
            onEditCanceled={() => {
              editingRowIdRef.current = null;
            }}
            onSaved={() => {
              editingRowIdRef.current = null;
            }}
            onRowInserting={async (e) => {
              try {
                const { parentCode: _pc, currencyCode: _cc, ...payload } = e.data as any;
                await apiService.createAccount(payload);
                toast.success('Account created');
                await load();
              } catch (err: any) {
                e.cancel = true;
                toast.error(err.message || 'Create failed');
              }
            }}
            onRowUpdating={async (e) => {
              try {
                const { parentCode: _pc, currencyCode: _cc, ...payload } = e.newData as any;
                await apiService.updateAccount(e.key, payload);
                toast.success('Account updated');
                await load();
              } catch (err: any) {
                e.cancel = true;
                toast.error(err.message || 'Update failed');
              }
            }}
            onRowRemoving={async (e) => {
              try {
                await apiService.deleteAccount(e.key);
                toast.success('Account deleted');
                await load();
              } catch (err: any) {
                e.cancel = true;
                toast.error(err.message || 'Delete failed');
              }
            }}
          >
            <ErpGridChrome
              storageKey={STORAGE_KEY}
              defaultPageSize={50}
              pageSizes={[25, 50, 100, 200, 500]}
              searchPlaceholder="Search code or name…"
              searchPanelVisible={false}
              stateStoringProps={stateStoringProps}
            />
            <Selection mode="single" />
            <Editing
              mode="popup"
              allowAdding={canEditAccount}
              allowUpdating={canEditAccount}
              allowDeleting={canDeleteAccount}
              useIcons
            >
              <Popup
                title="New/Edit Account Info"
                showTitle
                width={900}
                height="auto"
                dragEnabled
                showCloseButton
                wrapperAttr={{ class: 'ledgerline-account-popup atlas-account-form' }}
              />
              <Form
                colCount={2}
                labelLocation="left"
                labelMode="outside"
                showRequiredMark
                showColonAfterLabel={false}
                alignItemLabels
                minColWidth={280}
              >
                {/* Left column — primary account / commercial terms */}
                <GroupItem colCount={1} cssClass="atlas-acct-col atlas-acct-col-left">
                  <FormItem dataField="isHeader" editorType="dxCheckBox">
                    <Label text="Main" />
                  </FormItem>
                  <FormItem dataField="parentId" editorType="dxSelectBox" editorOptions={parentEditorOptions}>
                    <Label text="Main Acc#" />
                  </FormItem>
                  <FormItem
                    dataField="code"
                    isRequired
                    editorOptions={{ maxLength: 32, placeholder: '' }}
                  >
                    <Label text="ACC #" />
                    <RequiredRule message="Required" />
                  </FormItem>
                  <FormItem
                    dataField="name"
                    isRequired
                    editorOptions={{ maxLength: 255, placeholder: '' }}
                  >
                    <Label text="Name" />
                    <RequiredRule message="Required" />
                  </FormItem>
                  <FormItem dataField="currencyId" editorType="dxSelectBox" editorOptions={currencyEditorOptions}>
                    <Label text="Currency" />
                  </FormItem>
                  <FormItem
                    dataField="priceCategory"
                    editorType="dxSelectBox"
                    editorOptions={priceCategoryEditorOptions}
                  >
                    <Label text="Price Category" />
                  </FormItem>
                  <FormItem
                    dataField="paymentDays"
                    editorType="dxNumberBox"
                    editorOptions={{ min: 0, max: 9999, showSpinButtons: false, width: '100%' }}
                  >
                    <Label text="Days" />
                  </FormItem>
                  <FormItem
                    dataField="creditLimit"
                    editorType="dxNumberBox"
                    editorOptions={{ min: 0, format: '#,##0.00', showSpinButtons: false, width: '100%' }}
                  >
                    <Label text="C. Limit/Salary" />
                  </FormItem>
                  <FormItem
                    dataField="discountPct"
                    editorType="dxNumberBox"
                    editorOptions={{ min: 0, max: 100, format: '#0.####', showSpinButtons: false, width: '100%' }}
                  >
                    <Label text="Disc %" />
                  </FormItem>
                  <FormItem
                    dataField="specialDiscountPct"
                    editorType="dxNumberBox"
                    editorOptions={{ min: 0, max: 100, format: '#0.####', showSpinButtons: false, width: '100%' }}
                  >
                    <Label text="Special Disc %" />
                  </FormItem>
                  <FormItem
                    dataField="startDate"
                    editorType="dxDateBox"
                    editorOptions={{
                      displayFormat: dateFmt,
                      openOnFieldClick: true,
                      showClearButton: true,
                      width: '100%',
                      stylingMode: 'outlined',
                    }}
                  >
                    <Label text="Starting Date" />
                  </FormItem>
                  <FormItem
                    dataField="endDate"
                    editorType="dxDateBox"
                    editorOptions={{
                      displayFormat: dateFmt,
                      openOnFieldClick: true,
                      showClearButton: true,
                      width: '100%',
                      stylingMode: 'outlined',
                    }}
                  >
                    <Label text="Closing Date" />
                  </FormItem>
                </GroupItem>

                {/* Right column — defaults / contact / bank */}
                <GroupItem colCount={1} cssClass="atlas-acct-col atlas-acct-col-right">
                  <FormItem
                    dataField="defaultJob"
                    editorType="dxSelectBox"
                    editorOptions={jobEditorOptions}
                  >
                    <Label text="Default Job" />
                  </FormItem>
                  <FormItem
                    dataField="defaultDepartment"
                    editorType="dxSelectBox"
                    editorOptions={departEditorOptions}
                  >
                    <Label text="Default Depart." />
                  </FormItem>
                  <FormItem
                    dataField="contact"
                    editorType="dxSelectBox"
                    editorOptions={contactEditorOptions}
                  >
                    <Label text="Contact" />
                  </FormItem>
                  <FormItem
                    dataField="category"
                    editorType="dxSelectBox"
                    editorOptions={accountCategoryEditorOptions}
                  >
                    <Label text="Category" />
                  </FormItem>
                  <FormItem dataField="refNo" editorOptions={{ maxLength: 100 }}>
                    <Label text="Ref" />
                  </FormItem>
                  <FormItem dataField="address" editorOptions={{ maxLength: 500 }}>
                    <Label text="Address 1" />
                  </FormItem>
                  <FormItem dataField="link" editorOptions={{ maxLength: 500 }}>
                    <Label text="Link" />
                  </FormItem>
                  <FormItem dataField="phone" editorOptions={{ maxLength: 50 }}>
                    <Label text="Tel 1" />
                  </FormItem>
                  <FormItem dataField="regNo" editorOptions={{ maxLength: 100 }}>
                    <Label text="Reg. No" />
                  </FormItem>
                  <FormItem dataField="email" editorOptions={{ maxLength: 255 }}>
                    <Label text="E-MAIL" />
                  </FormItem>
                  <FormItem dataField="attention" editorOptions={{ maxLength: 255 }}>
                    <Label text="Attention" />
                  </FormItem>
                  <FormItem dataField="fax" editorOptions={{ maxLength: 50 }}>
                    <Label text="FAX" />
                  </FormItem>
                  <FormItem dataField="transactionType" editorOptions={{ maxLength: 64 }}>
                    <Label text="Transaction" />
                  </FormItem>
                  <FormItem dataField="bankInfo" editorOptions={{ maxLength: 255 }}>
                    <Label text="Bank Info" />
                  </FormItem>
                  <FormItem dataField="defaultBank" editorOptions={{ maxLength: 255 }}>
                    <Label text="Default Bank" />
                  </FormItem>
                </GroupItem>

                {/* Bottom row: Auto Billing | Obligatory — one spanning group so tops stay aligned */}
                <GroupItem colCount={2} colSpan={2} cssClass="atlas-acct-bottom-row">
                  <GroupItem colCount={1} caption="Auto Billing" cssClass="atlas-acct-autobill">
                    <FormItem dataField="autoBillingActive" editorType="dxCheckBox">
                      <Label text="Active" />
                    </FormItem>
                    <FormItem
                      dataField="autoBillingJob"
                      editorType="dxSelectBox"
                      editorOptions={jobEditorOptions}
                    >
                      <Label text="Job" />
                    </FormItem>
                    <FormItem dataField="autoBillingLines" editorOptions={{ maxLength: 100 }}>
                      <Label text="Lines" />
                    </FormItem>
                    <FormItem
                      dataField="autoBillingContact"
                      editorType="dxSelectBox"
                      editorOptions={contactEditorOptions}
                    >
                      <Label text="Contact" />
                    </FormItem>
                    <FormItem dataField="autoBillingBox" editorOptions={{ maxLength: 100 }}>
                      <Label text="Box" />
                    </FormItem>
                    <FormItem dataField="autoBillingItem" editorOptions={{ maxLength: 100 }}>
                      <Label text="Item" />
                    </FormItem>
                    <FormItem
                      dataField="autoBillingStartDate"
                      editorType="dxDateBox"
                      editorOptions={{
                        displayFormat: dateFmt,
                        openOnFieldClick: true,
                        showClearButton: true,
                        width: '100%',
                      }}
                    >
                      <Label text="Start Date" />
                    </FormItem>
                    <FormItem
                      dataField="autoBillingBegCounter"
                      editorType="dxNumberBox"
                      editorOptions={{ format: '#,##0.####', showSpinButtons: false, width: '100%' }}
                    >
                      <Label text="Beg Counter" />
                    </FormItem>
                  </GroupItem>

                  <GroupItem colCount={1} cssClass="atlas-acct-flags" caption=" ">
                    <FormItem
                      dataField="jobObligatory"
                      editorType="dxCheckBox"
                      label={{ visible: false }}
                      editorOptions={{ text: 'Job Obligatory' }}
                    />
                    <FormItem
                      dataField="departObligatory"
                      editorType="dxCheckBox"
                      label={{ visible: false }}
                      editorOptions={{ text: 'Dpart. Obligatory' }}
                    />
                    <FormItem
                      dataField="contactObligatory"
                      editorType="dxCheckBox"
                      label={{ visible: false }}
                      editorOptions={{ text: 'Contact Obligatory' }}
                    />
                    <FormItem
                      dataField="isActive"
                      editorType="dxCheckBox"
                      label={{ visible: false }}
                      editorOptions={{ text: 'Account Active' }}
                    />
                  </GroupItem>
                </GroupItem>
              </Form>
            </Editing>
            <Toolbar>
              <GridItem name="addRowButton" />
              <GridItem name="exportButton" />
              <GridItem name="columnChooserButton" />
              <GridItem widget="dxButton" location="after" options={hideMainToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={saveToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={resetToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={pinToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={refreshToolbarOptions} />
            </Toolbar>
            <Column
              dataField="code"
              caption="Account code"
              width={130}
              fixed
              fixedPosition="left"
              allowHeaderFiltering
              allowSearch
              allowHiding={false}
              showInColumnChooser
            />
            <Column dataField="name" caption="Account name" allowHeaderFiltering allowSearch />
            <Column
              dataField="parentCode"
              caption="Parent code"
              width={120}
              allowEditing={false}
              allowHeaderFiltering
              allowSearch
            />
            <Column
              caption="Parent"
              width={220}
              allowEditing={false}
              allowSorting={false}
              allowFiltering={false}
              allowHeaderFiltering={false}
              calculateCellValue={parentLabel}
              allowExporting
            />
            <Column dataField="currencyCode" caption="Currency" width={90} allowEditing={false} allowSearch />
            <Column
              dataField="debit"
              caption="Debit"
              dataType="number"
              width={120}
              format="#,##0.00"
              allowEditing={false}
              allowHiding={false}
              allowSearch={false}
            />
            <Column
              dataField="credit"
              caption="Credit"
              dataType="number"
              width={120}
              format="#,##0.00"
              allowEditing={false}
              allowHiding={false}
              allowSearch={false}
            />
            <Column
              dataField="balance"
              caption="Balance"
              dataType="number"
              width={120}
              format="#,##0.00"
              allowEditing={false}
              allowSearch={false}
              visible={false}
              showInColumnChooser
            />
            <Column
              dataField="parentId"
              visible={false}
              showInColumnChooser={false}
              allowExporting={false}
              allowSearch={false}
              allowEditing
            />
            <Column
              dataField="currencyId"
              visible={false}
              showInColumnChooser={false}
              allowExporting={false}
              allowSearch={false}
              allowEditing
            >
              <Lookup dataSource={currencies} valueExpr="id" displayExpr="code" allowClearing />
            </Column>
            <Column dataField="id" visible={false} showInColumnChooser={false} allowExporting={false} allowSearch={false} />
            <Column dataField="level" caption="Level" dataType="number" width={70} visible={false} />
            <Column dataField="isHeader" caption="Header" dataType="boolean" width={80} />
            <Column dataField="isActive" caption="Active" dataType="boolean" width={80} />
            <Column dataField="controlType" caption="Control" width={110} visible={false}>
              <Lookup dataSource={CONTROL_TYPES} valueExpr="value" displayExpr="text" allowClearing />
            </Column>
            <Column dataField="category" caption="Category" width={100} allowHeaderFiltering>
              <Lookup
                dataSource={accountCategories}
                valueExpr="name"
                displayExpr="name"
                allowClearing
              />
            </Column>
            <Column dataField="contact" caption="Contact" width={120} allowSearch />
            <Column dataField="phone" caption="Tel 1" width={110} allowSearch />
            <Column dataField="paymentDays" caption="Days" dataType="number" width={70} />
            <Column
              dataField="creditLimit"
              caption="C. Limit"
              dataType="number"
              width={110}
              format="#,##0.00"
            />
            <Column dataField="email" caption="E-MAIL" visible={false} showInColumnChooser allowSearch />
            <Column dataField="address" caption="Address 1" visible={false} showInColumnChooser allowSearch={false} />
            <Column dataField="priceCategory" caption="Price Category" visible={false} showInColumnChooser>
              <Lookup
                dataSource={priceCategories}
                valueExpr="name"
                displayExpr="name"
                allowClearing
              />
            </Column>
            <Column dataField="discountPct" caption="Disc %" dataType="number" visible={false} showInColumnChooser />
            <Column dataField="specialDiscountPct" caption="Special Disc %" dataType="number" visible={false} showInColumnChooser />
            <Column dataField="startDate" caption="Starting Date" dataType="date" visible={false} showInColumnChooser />
            <Column dataField="endDate" caption="Closing Date" dataType="date" visible={false} showInColumnChooser />
            <Column dataField="defaultJob" caption="Default Job" visible={false} showInColumnChooser />
            <Column dataField="defaultDepartment" caption="Default Depart." visible={false} showInColumnChooser />
            <Column dataField="refNo" caption="Ref" visible={false} showInColumnChooser />
            <Column dataField="link" caption="Link" visible={false} showInColumnChooser allowSearch={false} />
            <Column dataField="regNo" caption="Reg. No" visible={false} showInColumnChooser />
            <Column dataField="attention" caption="Attention" visible={false} showInColumnChooser allowSearch={false} />
            <Column dataField="fax" caption="FAX" visible={false} showInColumnChooser allowSearch={false} />
            <Column dataField="transactionType" caption="Transaction" visible={false} showInColumnChooser />
            <Column dataField="bankInfo" caption="Bank Info" visible={false} showInColumnChooser allowSearch={false} />
            <Column dataField="defaultBank" caption="Default Bank" visible={false} showInColumnChooser />
            <Column dataField="autoBillingActive" caption="Auto Bill Active" dataType="boolean" visible={false} showInColumnChooser />
            <Column dataField="autoBillingJob" caption="Auto Bill Job" visible={false} showInColumnChooser />
            <Column dataField="autoBillingLines" caption="Auto Bill Lines" visible={false} showInColumnChooser />
            <Column dataField="autoBillingContact" caption="Auto Bill Contact" visible={false} showInColumnChooser />
            <Column dataField="autoBillingBox" caption="Auto Bill Box" visible={false} showInColumnChooser />
            <Column dataField="autoBillingItem" caption="Auto Bill Item" visible={false} showInColumnChooser />
            <Column dataField="autoBillingStartDate" caption="Auto Bill Start" dataType="date" visible={false} showInColumnChooser />
            <Column dataField="autoBillingBegCounter" caption="Auto Bill Beg Counter" dataType="number" visible={false} showInColumnChooser />
            <Column dataField="jobObligatory" caption="Job Obligatory" dataType="boolean" visible={false} showInColumnChooser />
            <Column dataField="departObligatory" caption="Dpart. Obligatory" dataType="boolean" visible={false} showInColumnChooser />
            <Column dataField="contactObligatory" caption="Contact Obligatory" dataType="boolean" visible={false} showInColumnChooser />
            <Column
              dataField="sortOrder"
              caption="Sort"
              dataType="number"
              visible={false}
              allowSearch={false}
              allowExporting={false}
            />
            <Column dataField="description" caption="Notes" visible={false} />
            <Column
              type="buttons"
              name="actions"
              caption="Actions"
              width={canStatement || canEditAccount ? 148 : canDeleteAccount ? 88 : 52}
              fixed={pinned}
              fixedPosition="right"
              allowReordering={false}
              allowResizing={false}
              allowHiding={false}
              showInColumnChooser={false}
            >
              {canEditAccount ? <GridButton name="edit" icon="edit" hint="Edit" text="" /> : null}
              {canDeleteAccount ? <GridButton name="delete" icon="trash" hint="Delete" text="" /> : null}
              {canEditAccount ? (
                <GridButton
                  hint="Deactivate account"
                  icon="close"
                  text=""
                  visible={(e) => Boolean((e.row?.data as Account | undefined)?.isActive !== false)}
                  onClick={(e) => void deactivateAccount(e.row?.data as Account)}
                />
              ) : null}
              {canEditAccount ? (
                <GridButton
                  hint="Activate account"
                  icon="check"
                  text=""
                  visible={(e) => (e.row?.data as Account | undefined)?.isActive === false}
                  onClick={(e) => void activateAccount(e.row?.data as Account)}
                />
              ) : null}
              {canStatement ? (
                <GridButton
                  hint="Generate statement PDF"
                  icon="exportpdf"
                  text=""
                  onClick={(e) => openStatementForm(e.row?.data as Account)}
                />
              ) : null}
            </Column>
          </DataGrid>
          </div>
        )}
      </div>

      {selectedAccount ? (
        <div
          className={cn('min-h-0 flex-1 flex flex-col', !showMovements && 'hidden')}
          hidden={!showMovements}
          {...(!showMovements ? ({ inert: '' } as HTMLAttributes<HTMLDivElement>) : {})}
          aria-hidden={!showMovements}
        >
          <AccountMovementsPage
            embedded
            accountId={selectedAccount.id}
            accountCode={selectedAccount.code}
            accountName={selectedAccount.name}
            onPrevAccount={() => goStatementNav(-1)}
            onNextAccount={() => goStatementNav(1)}
            prevAccountDisabled={statementNavIndex <= 0}
            nextAccountDisabled={statementNavIndex < 0 || statementNavIndex >= statementNavCount - 1}
            accountNavHint={
              statementNavCount > 0
                ? `${Math.max(statementNavIndex, 0) + 1} of ${statementNavCount}`
                : undefined
            }
          />
        </div>
      ) : null}

      <DxPopup
        visible={Boolean(statementAccount)}
        onHiding={() => {
          if (!statementBusy) setStatementAccount(null);
        }}
        dragEnabled
        showCloseButton={!statementBusy}
        showTitle
        title={
          statementAccount
            ? `Account statement — ${statementAccount.code}`
            : 'Account statement'
        }
        width={460}
        height="auto"
        wrapperAttr={{ class: 'atlas-account-statement-popup' }}
      >
        <div className="flex flex-col gap-3 px-1 pb-1 pt-0.5">
          <div className="text-xs text-slate-600">
            {statementAccount
              ? `${statementAccount.code} — ${statementAccount.name}`
              : ''}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                From
              </div>
              <DateBox
                value={statementFrom}
                onValueChanged={(e) => setStatementFrom(e.value ?? null)}
                displayFormat={dateFmt}
                openOnFieldClick
                showClearButton
                width="100%"
                disabled={statementBusy}
              />
            </div>
            <div>
              <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                To
              </div>
              <DateBox
                value={statementTo}
                onValueChanged={(e) => setStatementTo(e.value ?? null)}
                displayFormat={dateFmt}
                openOnFieldClick
                showClearButton
                width="100%"
                disabled={statementBusy}
              />
            </div>
          </div>
          <div>
            <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Text note / ref / doc
            </div>
            <TextBox
              value={statementQ}
              onValueChanged={(e) => setStatementQ(String(e.value ?? ''))}
              showClearButton
              width="100%"
              disabled={statementBusy}
              placeholder="Optional filter"
            />
          </div>
          <CheckBox
            value={statementIncludeChildren}
            onValueChanged={(e) => setStatementIncludeChildren(Boolean(e.value))}
            text="Include child accounts"
            disabled={statementBusy}
          />
          <div className="mt-1 flex justify-end gap-2">
            <button
              type="button"
              className="rounded-md px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50"
              disabled={statementBusy}
              onClick={() => setStatementAccount(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="rounded-md bg-brand-ink px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-ink/90 disabled:opacity-50"
              disabled={statementBusy || !statementAccount}
              onClick={() => void generateStatementPdf()}
            >
              {statementBusy ? 'Generating…' : 'Generate PDF'}
            </button>
          </div>
        </div>
      </DxPopup>
    </div>
  );
}
