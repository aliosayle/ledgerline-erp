import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type HTMLAttributes,
  type RefObject,
} from 'react';
import DataGrid, {
  Button as GridButton,
  Column,
  Editing,
  Form,
  Lookup,
  Popup,
  Selection,
  Summary,
  TotalItem,
  Toolbar,
  Item as GridItem,
} from 'devextreme-react/data-grid';
import type { DataGridRef } from 'devextreme-react/data-grid';
import { Item as FormItem, Label, RequiredRule, EmptyItem, GroupItem } from 'devextreme-react/form';
import { Popup as DxPopup } from 'devextreme-react/popup';
import SelectBox from 'devextreme/ui/select_box';
import CustomStore from 'devextreme/data/custom_store';
import query from 'devextreme/data/query';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import type {
  StockItem,
  StockPosPriceHistoryEntry,
  StockSitePrice,
  StockSitePriceHistoryEntry,
} from '../../types';
import { cn } from '../../lib/utils';
import { useAuth } from '../../contexts/AuthContext';
import {
  ErpGridChrome,
  erpGridProps,
  onErpGridExporting,
  pinActionsToolbarOptions,
  useErpGridLayout,
} from '../../lib/erpDataGrid';
import { subscribeStockOp, subscribeStockOpClose } from '../../lib/stockOpBus';
import { canUpdateEntryDate, getUserTimeWindow } from '../../lib/timeWindows';
import { StockOpModal } from './StockOpModal';
import type { StockDocType } from './StockDocumentsPage';

type SiteOpt = { id?: string; code: string; name?: string | null };

function siteDisplay(s: SiteOpt | string | null | undefined) {
  if (!s) return '';
  if (typeof s === 'string') return s;
  const name = String(s.name || '').trim();
  const code = String(s.code || '').trim();
  if (name && code && name !== code) return `${name}`;
  return name || code;
}

function makeStatementSiteStore() {
  return new CustomStore({
    key: 'code',
    byKey: async (code: string) => {
      const rows = (await apiService.searchSites(code, 20)).data || [];
      const hit = rows.find((r) => r.code === code) || rows[0];
      return hit || { id: code, code, name: code };
    },
    load: async (opts) => {
      const q = String(opts.searchValue ?? '').trim();
      return (await apiService.searchSites(q, 80)).data || [];
    },
  });
}

const EDITABLE_STOCK_DOC_TYPES = new Set<string>([
  'stock_adjust_in',
  'stock_adjust_out',
  'stock_opening',
  'stock_transfer',
]);

function formatPrice(v: number | null | undefined) {
  if (v == null || Number.isNaN(Number(v))) return '—';
  return Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });
}

function formatChangedAt(v: string | Date | null | undefined) {
  if (!v) return '—';
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  return d.toLocaleString('en-GB', { timeZone: 'Africa/Lagos' });
}

function remountGridDims(ref: RefObject<DataGridRef | null>) {
  try {
    ref.current?.instance()?.updateDimensions?.();
  } catch {
    /* ignore */
  }
}

const LIST_STORAGE_KEY = 'ledgerline-stock-items-grid-v1';
/** v5 — Minerva columns (Account, Carton, bal C, …) + toolbar warehouse filter. */
const STATEMENT_STORAGE_KEY = 'ledgerline-stock-items-statement-grid-v5';
const SITES_STORAGE_KEY = 'ledgerline-stock-items-sites-grid-v1';
const SITE_PRICES_STORAGE_KEY = 'ledgerline-stock-items-site-prices-grid-v1';
const PENDING_STORAGE_KEY = 'ledgerline-stock-items-pending-grid-v1';
/** Filtered List item ids for Statement Prev/Next (same page + session backup). */
const STATEMENT_NAV_IDS_KEY = 'ledgerline-stock-statement-nav-ids';
/** Selected depot code for Statement; empty = all sites (no checkbox). */
const STATEMENT_WH_KEY = 'ledgerline-stock-statement-warehouse';
const FORCE_VISIBLE = ['itemCode', 'description', 'price', 'qty'];

function readStoredWarehouseSiteCode(): string {
  try {
    const raw = sessionStorage.getItem(STATEMENT_WH_KEY);
    if (!raw) {
      // Migrate prior { only, siteCode } shape if present.
      const legacy = sessionStorage.getItem('ledgerline-stock-statement-only-warehouse');
      if (!legacy) return '';
      const parsed = JSON.parse(legacy) as { only?: boolean; siteCode?: string };
      const code = parsed?.only ? String(parsed?.siteCode || '').trim() : '';
      if (code) sessionStorage.setItem(STATEMENT_WH_KEY, code);
      return code;
    }
    // Plain string or JSON string
    if (raw.startsWith('{')) {
      const parsed = JSON.parse(raw) as { siteCode?: string };
      return String(parsed?.siteCode || '').trim();
    }
    return String(raw || '').trim();
  } catch {
    return '';
  }
}

function writeStoredWarehouseSiteCode(siteCode: string) {
  try {
    const code = String(siteCode || '').trim();
    if (code) sessionStorage.setItem(STATEMENT_WH_KEY, code);
    else sessionStorage.removeItem(STATEMENT_WH_KEY);
  } catch {
    /* ignore */
  }
}

type StockTab = 'list' | 'statement' | 'sites' | 'sitePrices' | 'pending';

/** Apply List grid filter/sort to local rows → ordered ids (full set, not just current page). */
function snapshotFilteredStockItemIds(
  grid: { getCombinedFilter?: (withFilterRow?: boolean) => unknown; getDataSource?: () => any } | null | undefined,
  allRows: StockItem[]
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
      .map((r: StockItem) => String(r?.id || ''))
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

export function StockItemsPage() {
  const { hasAnyPermission, user } = useAuth();
  const stockTw = getUserTimeWindow(user, 'stock');
  const canViewStatement = hasAnyPermission([
    'stock_movements:view_list',
    'stock_movements:view_history',
  ] as any);
  const canViewPending = hasAnyPermission([
    'stock_ops:view_list',
    'stock_ops:transfer',
    'stock:write',
  ] as any);
  const canEditStock = hasAnyPermission([
    'stock:create',
    'stock:edit',
    'stock:write',
  ] as any);
  const canEditStockOps = hasAnyPermission([
    'stock_ops:edit',
    'stock_ops:create',
    'stock_ops:transfer',
    'stock_ops:adjust',
    'stock_ops:opening',
    'stock_ops:post',
    'stock:write',
  ] as any);

  const [rows, setRows] = useState<StockItem[]>([]);
  const [itemCategories, setItemCategories] = useState<
    { id: string; code?: string | null; name: string }[]
  >([]);
  const [subcategories, setSubcategories] = useState<
    { id: string; categoryId: string; categoryName?: string | null; code?: string | null; name: string }[]
  >([]);
  const itemCategoriesRef = useRef(itemCategories);
  const subcategoriesRef = useRef(subcategories);
  itemCategoriesRef.current = itemCategories;
  subcategoriesRef.current = subcategories;
  /** Warm masters cache — avoid setState (and 965-row Lookup remount) while the edit popup opens. */
  const mastersLoadedAtRef = useRef(0);
  const mastersInflightRef = useRef<Promise<{
    cats: { id: string; code?: string | null; name: string }[];
    subs: {
      id: string;
      categoryId: string;
      categoryName?: string | null;
      code?: string | null;
      name: string;
    }[];
  }> | null>(null);
  const MASTERS_TTL_MS = 120_000;

  const sameIdList = (
    a: { id: string }[] | null | undefined,
    b: { id: string }[] | null | undefined
  ) => {
    if (a === b) return true;
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (a[i]?.id !== b[i]?.id) return false;
    }
    return true;
  };
  const [tab, setTab] = useState<StockTab>('list');
  const [selected, setSelected] = useState<StockItem | null>(null);
  const [movements, setMovements] = useState<any[]>([]);
  const [sites, setSites] = useState<any[]>([]);
  const [sitePrices, setSitePrices] = useState<StockSitePrice[]>([]);
  const [pending, setPending] = useState<any[]>([]);
  const [opModal, setOpModal] = useState<StockDocType | null>(null);
  const [opDocId, setOpDocId] = useState<string | null>(null);
  const [priceHistorySite, setPriceHistorySite] = useState<StockSitePrice | null>(null);
  const [priceHistoryRows, setPriceHistoryRows] = useState<StockSitePriceHistoryEntry[]>([]);
  const [priceHistoryLoading, setPriceHistoryLoading] = useState(false);
  const [priceHistoryAll, setPriceHistoryAll] = useState(false);
  const [posPriceHistoryOpen, setPosPriceHistoryOpen] = useState(false);
  const [posPriceHistoryItemCode, setPosPriceHistoryItemCode] = useState('');
  const [posPriceHistoryRows, setPosPriceHistoryRows] = useState<StockPosPriceHistoryEntry[]>([]);
  const [posPriceHistoryLoading, setPosPriceHistoryLoading] = useState(false);
  /** Ordered item ids from the filtered List when Statement was opened (Prev/Next). */
  const [statementNavIds, setStatementNavIds] = useState<string[]>(() => readStoredStatementNavIds());
  const [warehouseSiteCode, setWarehouseSiteCode] = useState(() => readStoredWarehouseSiteCode());
  const statementSiteStore = useMemo(() => makeStatementSiteStore(), []);

  const listRef = useRef<DataGridRef>(null);
  const statementRef = useRef<DataGridRef>(null);
  const sitesRef = useRef<DataGridRef>(null);
  const sitePricesRef = useRef<DataGridRef>(null);
  const pendingRef = useRef<DataGridRef>(null);

  const listLayout = useErpGridLayout(LIST_STORAGE_KEY, listRef, true, {
    forceVisibleFields: FORCE_VISIBLE,
  });
  const statementLayout = useErpGridLayout(STATEMENT_STORAGE_KEY, statementRef, false);
  const sitesLayout = useErpGridLayout(SITES_STORAGE_KEY, sitesRef, false);
  const sitePricesLayout = useErpGridLayout(SITE_PRICES_STORAGE_KEY, sitePricesRef, false);
  const pendingLayout = useErpGridLayout(PENDING_STORAGE_KEY, pendingRef, false);

  const load = useCallback(async () => {
    try {
      const res = await apiService.getStockItems();
      setRows(res.data || []);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load stock');
    }
  }, []);

  const loadCategoryMasters = useCallback(async (opts?: { force?: boolean }) => {
    const warm =
      !opts?.force &&
      itemCategoriesRef.current.length > 0 &&
      Date.now() - mastersLoadedAtRef.current < MASTERS_TTL_MS;
    if (warm) {
      return { cats: itemCategoriesRef.current, subs: subcategoriesRef.current };
    }
    if (mastersInflightRef.current) return mastersInflightRef.current;

    const run = (async () => {
      try {
        const [cats, subs] = await Promise.all([
          apiService.getCategories({ kind: 'item', activeOnly: true }),
          apiService.getSubcategories({ activeOnly: true }),
        ]);
        const nextCats = (cats.data || []) as {
          id: string;
          code?: string | null;
          name: string;
        }[];
        const nextSubs = (subs.data || []) as {
          id: string;
          categoryId: string;
          categoryName?: string | null;
          code?: string | null;
          name: string;
        }[];
        // Skip setState when lists are unchanged — prevents DataGrid Lookup remount jank.
        if (!sameIdList(itemCategoriesRef.current, nextCats)) {
          setItemCategories(nextCats);
        }
        if (!sameIdList(subcategoriesRef.current, nextSubs)) {
          setSubcategories(nextSubs);
        }
        mastersLoadedAtRef.current = Date.now();
        return { cats: nextCats, subs: nextSubs };
      } catch (e: any) {
        toast.error(e.message || 'Failed to load categories');
        return { cats: itemCategoriesRef.current, subs: subcategoriesRef.current };
      } finally {
        mastersInflightRef.current = null;
      }
    })();
    mastersInflightRef.current = run;
    return run;
  }, []);

  const loadMovements = useCallback(
    async (itemCode: string, opts?: { siteCode?: string | null }) => {
      const siteCode =
        opts && 'siteCode' in opts
          ? String(opts.siteCode || '').trim()
          : String(warehouseSiteCode || '').trim();
      try {
        const res = await apiService.getStockItemMovements(itemCode, 2000, {
          siteCode: siteCode || null,
        });
        setMovements(res.data || []);
      } catch (e: any) {
        toast.error(e.message || 'Failed to load statement');
        setMovements([]);
      }
    },
    [warehouseSiteCode]
  );

  const applyWarehouseFilter = useCallback(
    (siteCode: string) => {
      const code = String(siteCode || '').trim();
      setWarehouseSiteCode(code);
      writeStoredWarehouseSiteCode(code);
      if (selected?.itemCode) {
        void loadMovements(selected.itemCode, { siteCode: code });
      }
    },
    [loadMovements, selected?.itemCode]
  );

  const loadSites = useCallback(async (itemCode: string) => {
    try {
      const res = await apiService.getStockItemSites(itemCode);
      setSites(res.data || []);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load sites');
      setSites([]);
    }
  }, []);

  const loadSitePrices = useCallback(async (itemCode: string) => {
    try {
      const res = await apiService.getStockItemSitePrices(itemCode);
      setSitePrices((res.data || []) as StockSitePrice[]);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load site prices');
      setSitePrices([]);
    }
  }, []);

  const openPriceHistory = useCallback(
    async (row: StockSitePrice | null, allSites = false) => {
      if (!selected?.itemCode) {
        toast.message('Select an item first');
        return;
      }
      setPriceHistorySite(row);
      setPriceHistoryAll(allSites || !row);
      setPriceHistoryLoading(true);
      setPriceHistoryRows([]);
      try {
        const res = await apiService.getStockItemSitePriceHistory(selected.itemCode, {
          siteCode: allSites || !row ? undefined : row.siteCode,
          limit: 500,
        });
        setPriceHistoryRows((res.data || []) as StockSitePriceHistoryEntry[]);
      } catch (e: any) {
        toast.error(e.message || 'Failed to load price history');
      } finally {
        setPriceHistoryLoading(false);
      }
    },
    [selected]
  );

  const openPosPriceHistory = useCallback(async (itemCode?: string | null) => {
    const code = String(itemCode || '').trim();
    if (!code) {
      toast.message('Select an item first');
      return;
    }
    setPosPriceHistoryItemCode(code);
    setPosPriceHistoryOpen(true);
    setPosPriceHistoryLoading(true);
    setPosPriceHistoryRows([]);
    try {
      const res = await apiService.getStockItemPosPriceHistory(code, { limit: 500 });
      setPosPriceHistoryRows((res.data || []) as StockPosPriceHistoryEntry[]);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load POS price history');
    } finally {
      setPosPriceHistoryLoading(false);
    }
  }, []);

  const loadPending = useCallback(async (itemCode: string) => {
    try {
      const res = await apiService.getStockItemPendingTransfers(itemCode, 500);
      setPending(res.data || []);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load transfers');
      setPending([]);
    }
  }, []);

  useEffect(() => {
    void load();
    void loadCategoryMasters();
  }, [load, loadCategoryMasters]);

  // Stable editorOptions — dataSource is applied in onEditorPreparing from refs.
  // Changing these objects on every masters fetch remounts the 47-field popup.
  const categoryEditorOptions = useMemo(
    () => ({
      dataSource: [] as { id: string; code?: string | null; name: string }[],
      valueExpr: 'id',
      displayExpr: 'name',
      searchEnabled: true,
      searchExpr: ['name', 'code'],
      showClearButton: true,
      placeholder: '',
    }),
    []
  );

  const subcategoryEditorOptions = useMemo(
    () => ({
      dataSource: [] as {
        id: string;
        categoryId: string;
        categoryName?: string | null;
        code?: string | null;
        name: string;
      }[],
      valueExpr: 'id',
      displayExpr: 'name',
      searchEnabled: true,
      searchExpr: ['name', 'code', 'categoryName'],
      showClearButton: true,
      placeholder: '',
    }),
    []
  );

  useEffect(
    () =>
      subscribeStockOp((docType) => {
        setTab('list');
        setOpDocId(null);
        setOpModal(docType);
      }),
    []
  );

  useEffect(
    () =>
      subscribeStockOpClose(() => {
        setOpModal(null);
        setOpDocId(null);
      }),
    []
  );

  const openStatementDocument = useCallback(
    async (row: any) => {
      if (!row) return;
      const docType = String(row.docType || '');
      if (!EDITABLE_STOCK_DOC_TYPES.has(docType)) {
        toast.message('Only Transfer / Adjust / Opening stock documents open here');
        return;
      }
      const docId = String(row.docId || '').trim();
      if (!docId) {
        toast.message('This movement has no linked ATLAS document (imported history)');
        return;
      }
      if (!canEditStockOps) {
        toast.error('No permission to edit stock documents');
        return;
      }
      // Outside update window: still open (StockOpModal switches to view-only).
      if (!canUpdateEntryDate(row.movedAt || row.docDate, stockTw.updateMaxAgeDays)) {
        toast.message('Outside update time window — opening view only');
      }
      setOpDocId(docId);
      setOpModal(docType as StockDocType);
    },
    [canEditStockOps, stockTw.updateMaxAgeDays]
  );

  const captureStatementNavFromList = useCallback(
    (preferId?: string | null) => {
      const grid = listRef.current?.instance?.() as
        | { getCombinedFilter?: (withFilterRow?: boolean) => unknown; getDataSource?: () => any }
        | undefined;
      let ids = snapshotFilteredStockItemIds(grid, rows);
      const prefer = preferId ? String(preferId) : '';
      if (prefer && !ids.includes(prefer)) {
        ids = [...ids, prefer];
      }
      setStatementNavIds(ids);
      writeStoredStatementNavIds(ids);
      return ids;
    },
    [rows]
  );

  /** List double-click → select item and open Statement (same pattern as Accounts → Movements). */
  const openItemStatement = useCallback(
    (row: StockItem | null | undefined) => {
      if (!row) return;
      if (!canViewStatement) {
        toast.error('No permission to view statement');
        return;
      }
      captureStatementNavFromList(row.id);
      setSelected(row);
      setTab('statement');
    },
    [canViewStatement, captureStatementNavFromList]
  );

  const goStatementNav = useCallback(
    (dir: -1 | 1) => {
      const ids = statementNavIds.length ? statementNavIds : readStoredStatementNavIds();
      if (!ids.length) {
        toast.message('Open Statement from the List (double-click) to navigate filtered items');
        return;
      }
      const curId = selected?.id ? String(selected.id) : '';
      let idx = curId ? ids.indexOf(curId) : -1;
      if (idx < 0) idx = 0;
      const nextIdx = idx + dir;
      if (nextIdx < 0 || nextIdx >= ids.length) return;
      const nextId = ids[nextIdx];
      const nextRow = rows.find((r) => String(r.id) === nextId) || null;
      if (!nextRow) {
        toast.message('Item no longer in the loaded list — refresh List');
        return;
      }
      setSelected(nextRow);
      try {
        listRef.current?.instance()?.selectRows?.([nextId], false);
      } catch {
        /* ignore */
      }
      // Stay on Statement; useEffect reloads movements for the new item.
      if (tab !== 'statement') setTab('statement');
    },
    [statementNavIds, selected, rows, tab]
  );

  useEffect(() => {
    listLayout.applyPinToGrid(listRef.current?.instance());
  }, [listLayout.pinned, listLayout.applyPinToGrid, rows]);

  useEffect(() => {
    if (!selected?.itemCode) return;
    if (tab === 'statement') void loadMovements(selected.itemCode);
    if (tab === 'sites') void loadSites(selected.itemCode);
    if (tab === 'sitePrices') void loadSitePrices(selected.itemCode);
    if (tab === 'pending') void loadPending(selected.itemCode);
  }, [tab, selected, loadMovements, loadSites, loadSitePrices, loadPending]);

  // Grids stay mounted under display:none — remeasure when the active pane shows.
  useEffect(() => {
    const ref =
      tab === 'list'
        ? listRef
        : tab === 'statement'
          ? statementRef
          : tab === 'sites'
            ? sitesRef
            : tab === 'sitePrices'
              ? sitePricesRef
              : pendingRef;
    const t = window.requestAnimationFrame(() => {
      remountGridDims(ref);
      window.setTimeout(() => remountGridDims(ref), 50);
    });
    return () => window.cancelAnimationFrame(t);
  }, [tab, movements, sites, sitePrices, pending, rows]);

  const requireSelect = (next: StockTab) => {
    if (!selected) {
      toast.message('Select an item on the List tab first');
      return;
    }
    // Entering Statement from the tab button: refresh nav from current List filters.
    if (next === 'statement') {
      captureStatementNavFromList(selected.id);
    }
    setTab(next);
  };

  const statementNavIndex = useMemo(() => {
    const ids = statementNavIds.length ? statementNavIds : readStoredStatementNavIds();
    if (!selected?.id || !ids.length) return -1;
    return ids.indexOf(String(selected.id));
  }, [statementNavIds, selected?.id]);

  const statementNavCount = statementNavIds.length || readStoredStatementNavIds().length;

  const pinToolbarOptions = useMemo(
    () => pinActionsToolbarOptions(listLayout.pinned, listLayout.togglePinned),
    [listLayout.pinned, listLayout.togglePinned]
  );

  const refreshListToolbar = useMemo(
    () => ({ icon: 'refresh', hint: 'Refresh', onClick: () => void load() }),
    [load]
  );

  const refreshStatementToolbar = useMemo(
    () => ({
      icon: 'refresh',
      hint: 'Refresh',
      onClick: () => selected?.itemCode && void loadMovements(selected.itemCode),
    }),
    [loadMovements, selected]
  );

  /** Depot filter on Statement toolbar — selecting a site = warehouse-only; clear = all. */
  const warehouseToolbarOptions = useMemo(
    () => ({
      dataSource: statementSiteStore,
      value: warehouseSiteCode || null,
      valueExpr: 'code',
      displayExpr: siteDisplay,
      searchEnabled: true,
      searchTimeout: 200,
      showClearButton: true,
      width: 220,
      height: 28,
      stylingMode: 'outlined' as const,
      placeholder: 'Warehouse…',
      elementAttr: { 'aria-label': 'Warehouse filter' },
      onValueChanged: (e: { value?: string | null }) => {
        applyWarehouseFilter(String(e.value || ''));
      },
    }),
    [statementSiteStore, warehouseSiteCode, applyWarehouseFilter]
  );

  const prevStatementToolbar = useMemo(
    () => ({
      icon: 'chevronprev',
      hint:
        statementNavCount > 0
          ? `Previous item (${Math.max(statementNavIndex, 0) + 1} of ${statementNavCount})`
          : 'Previous filtered item',
      disabled: statementNavIndex <= 0,
      onClick: () => goStatementNav(-1),
    }),
    [goStatementNav, statementNavIndex, statementNavCount]
  );

  const nextStatementToolbar = useMemo(
    () => ({
      icon: 'chevronnext',
      hint:
        statementNavCount > 0
          ? `Next item (${Math.max(statementNavIndex, 0) + 1} of ${statementNavCount})`
          : 'Next filtered item',
      disabled: statementNavIndex < 0 || statementNavIndex >= statementNavCount - 1,
      onClick: () => goStatementNav(1),
    }),
    [goStatementNav, statementNavIndex, statementNavCount]
  );

  const refreshSitesToolbar = useMemo(
    () => ({
      icon: 'refresh',
      hint: 'Refresh',
      onClick: () => selected?.itemCode && void loadSites(selected.itemCode),
    }),
    [loadSites, selected]
  );

  const refreshSitePricesToolbar = useMemo(
    () => ({
      icon: 'refresh',
      hint: 'Refresh',
      onClick: () => selected?.itemCode && void loadSitePrices(selected.itemCode),
    }),
    [loadSitePrices, selected]
  );

  const allPriceHistoryToolbar = useMemo(
    () => ({
      icon: 'clock',
      hint: 'All site price history',
      text: 'History',
      onClick: () => void openPriceHistory(null, true),
    }),
    [openPriceHistory]
  );

  const refreshPendingToolbar = useMemo(
    () => ({
      icon: 'refresh',
      hint: 'Refresh',
      onClick: () => selected?.itemCode && void loadPending(selected.itemCode),
    }),
    [loadPending, selected]
  );

  const showList = tab === 'list';
  const showStatement = tab === 'statement';
  const showSites = tab === 'sites';
  const showSitePrices = tab === 'sitePrices';
  const showPending = tab === 'pending';

  return (
    <div className="relative flex h-full min-h-0 flex-col erp-grid-host">
      <StockOpModal
        open={Boolean(opModal)}
        docType={opModal || 'stock_adjust_in'}
        documentId={opDocId}
        onClose={() => {
          setOpModal(null);
          setOpDocId(null);
        }}
        onPosted={() => {
          void load();
          if (selected?.itemCode) {
            void loadMovements(selected.itemCode);
            void loadSites(selected.itemCode);
            void loadPending(selected.itemCode);
          }
        }}
      />

      <div className="accounts-view-tabs flex shrink-0 flex-wrap items-center gap-1 border-b border-slate-200/80 bg-white px-2 py-1.5 text-sm">
        {(
          [
            ['list', 'List', true],
            [
              'statement',
              `Statement${selected ? ` · ${selected.itemCode}` : ''}`,
              canViewStatement,
            ],
            ['sites', `Qty Detailed${selected ? ` · ${selected.itemCode}` : ''}`, true],
            [
              'sitePrices',
              `Site Prices${selected ? ` · ${selected.itemCode}` : ''}`,
              true,
            ],
            [
              'pending',
              `Pending Transfer${selected ? ` · ${selected.itemCode}` : ''}`,
              canViewPending,
            ],
          ] as const
        )
          .filter(([, , visible]) => visible)
          .map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={cn(
              'rounded px-2 py-1',
              tab === key ? 'bg-slate-800 text-white' : 'text-slate-600 hover:bg-slate-100'
            )}
            onClick={() => (key === 'list' ? setTab('list') : requireSelect(key))}
          >
            {label}
          </button>
        ))}
      </div>

      {/* List — stay mounted so search/filters survive Statement/Qty/Pending switches */}
      <div
        className={cn('min-h-0 flex-1 flex flex-col', !showList && 'hidden')}
        hidden={!showList}
        {...(!showList ? ({ inert: '' } as HTMLAttributes<HTMLDivElement>) : {})}
        aria-hidden={!showList}
      >
        {!listLayout.layoutReady ? (
          <div className="min-h-0 flex-1" />
        ) : (
          <DataGrid
            ref={listRef}
            {...erpGridProps}
            dataSource={rows}
            keyExpr="id"
            height="100%"
            onExporting={(e) => void onErpGridExporting(e, 'stock-items')}
            onSelectionChanged={(e) => {
              const row = (e.selectedRowsData?.[0] as StockItem) || null;
              setSelected(row);
            }}
            onRowDblClick={(e) => openItemStatement(e.data as StockItem)}
            onCellDblClick={(e) => {
              if (e.column?.type === 'buttons') return;
              openItemStatement(e.data as StockItem);
            }}
            onContentReady={(e) => {
              listLayout.applyPinToGrid(e.component);
              try {
                e.component.columnOption('id', { visible: false, showInColumnChooser: false });
              } catch {
                /* ignore */
              }
            }}
            onEditingStart={(e) => {
              const row = e?.data as StockItem | undefined;
              if (row?.itemCode) setSelected(row);
              // Use warm cache for snappy open; soft-refresh after paint if TTL expired.
              window.setTimeout(() => {
                void loadCategoryMasters();
              }, 0);
            }}
            onInitNewRow={(e) => {
              e.data.isActive = true;
              e.data.qty = 0;
              e.data.freeQty = 0;
              e.data.reserveQty = 0;
              e.data.orderQty = 0;
              e.data.bQty = 0;
              e.data.pack = 1;
              window.setTimeout(() => {
                void loadCategoryMasters();
              }, 0);
            }}
            onEditorPreparing={(e) => {
              if (e.parentType !== 'dataRow' && e.parentType !== 'form') return;
              if (e.dataField === 'categoryId') {
                e.editorName = 'dxSelectBox';
                e.editorOptions = {
                  ...e.editorOptions,
                  dataSource: itemCategoriesRef.current,
                  valueExpr: 'id',
                  displayExpr: 'name',
                  searchEnabled: true,
                  searchExpr: ['name', 'code'],
                  showClearButton: true,
                  placeholder: '',
                  onOpened: () => {
                    // Dropdown open only — refresh list into this editor without grid remount.
                    void loadCategoryMasters().then((res) => {
                      if (!e.editorElement || !res?.cats) return;
                      const inst = SelectBox.getInstance(e.editorElement) as
                        | { option: (n: string, v: unknown) => void }
                        | undefined;
                      inst?.option('dataSource', res.cats);
                    });
                  },
                };
              }
              if (e.dataField === 'subcategoryId') {
                const catId = String(e.row?.data?.categoryId || '').trim();
                const filtered = catId
                  ? subcategoriesRef.current.filter((s) => s.categoryId === catId)
                  : subcategoriesRef.current;
                e.editorName = 'dxSelectBox';
                e.editorOptions = {
                  ...e.editorOptions,
                  dataSource: filtered,
                  valueExpr: 'id',
                  displayExpr: 'name',
                  searchEnabled: true,
                  searchExpr: ['name', 'code'],
                  showClearButton: true,
                  placeholder: '',
                  onOpened: () => {
                    void loadCategoryMasters().then((res) => {
                      const parentId = String(e.row?.data?.categoryId || '').trim();
                      const next = parentId
                        ? (res?.subs || []).filter((s) => s.categoryId === parentId)
                        : res?.subs || [];
                      if (!e.editorElement) return;
                      const inst = SelectBox.getInstance(e.editorElement) as
                        | { option: (n: string, v: unknown) => void }
                        | undefined;
                      inst?.option('dataSource', next);
                    });
                  },
                };
              }
            }}
            onRowInserting={async (e) => {
              try {
                const { id: _id, ...payload } = e.data as any;
                await apiService.createStockItem(payload);
                toast.success('Item created');
                await load();
              } catch (err: any) {
                e.cancel = true;
                toast.error(err.message || 'Create failed');
              }
            }}
            onRowUpdating={async (e) => {
              try {
                const { id: _id, ...payload } = e.newData as any;
                await apiService.updateStockItem(e.key, payload);
                toast.success('Item updated');
                await load();
              } catch (err: any) {
                e.cancel = true;
                toast.error(err.message || 'Update failed');
              }
            }}
            onRowRemoving={async (e) => {
              try {
                await apiService.deleteStockItem(e.key);
                toast.success('Item deleted');
                await load();
              } catch (err: any) {
                e.cancel = true;
                toast.error(err.message || 'Delete failed');
              }
            }}
          >
            <ErpGridChrome
              storageKey={LIST_STORAGE_KEY}
              defaultPageSize={50}
              pageSizes={[25, 50, 100, 200, 500]}
              searchPlaceholder="Search item or description…"
              stateStoringProps={listLayout.stateStoringProps}
            />
            <Selection mode="single" />
            <Editing mode="popup" allowAdding allowUpdating allowDeleting useIcons>
              <Popup
                title="Stock Item"
                showTitle
                width={1180}
                height="auto"
                maxHeight="94vh"
                dragEnabled
                showCloseButton
                animation={null}
                wrapperAttr={{ class: 'ledgerline-stock-item-popup atlas-stock-item-form atlas-stock-item-form--minerva' }}
              />
              <Form
                colCount={3}
                labelLocation="left"
                labelMode="outside"
                showRequiredMark
                showColonAfterLabel={false}
                alignItemLabels
                minColWidth={280}
              >
                {/* Col 1 — Identity (Minerva left column) */}
                <GroupItem caption="Identity" colCount={1} cssClass="atlas-stock-form-group">
                  <FormItem dataField="itemCode" isRequired editorOptions={{ maxLength: 64 }}>
                    <Label text="Item" />
                    <RequiredRule message="Required" />
                  </FormItem>
                  <FormItem dataField="description" isRequired editorOptions={{ maxLength: 500 }}>
                    <Label text="Description" />
                    <RequiredRule message="Required" />
                  </FormItem>
                  <FormItem dataField="description2" editorOptions={{ maxLength: 500 }}>
                    <Label text="Description 2" />
                  </FormItem>
                  <FormItem
                    dataField="categoryId"
                    editorType="dxSelectBox"
                    editorOptions={categoryEditorOptions}
                  >
                    <Label text="Category" />
                  </FormItem>
                  <FormItem
                    dataField="subcategoryId"
                    editorType="dxSelectBox"
                    editorOptions={subcategoryEditorOptions}
                  >
                    <Label text="Sub cat 1" />
                  </FormItem>
                  <FormItem dataField="subcat2" editorOptions={{ maxLength: 64 }}>
                    <Label text="Sub cat 2" />
                  </FormItem>
                  <FormItem dataField="warehouse" editorOptions={{ maxLength: 64 }}>
                    <Label text="Place" />
                  </FormItem>
                  <FormItem dataField="supplierCode" editorOptions={{ maxLength: 64 }}>
                    <Label text="Supplier" />
                  </FormItem>
                  <FormItem dataField="masdar" editorOptions={{ maxLength: 64 }}>
                    <Label text="Source" />
                  </FormItem>
                  <FormItem dataField="pack" editorType="dxNumberBox">
                    <Label text="Pack" />
                  </FormItem>
                  <FormItem dataField="minStock" editorType="dxNumberBox">
                    <Label text="Min stock" />
                  </FormItem>
                  <FormItem dataField="maxStock" editorType="dxNumberBox">
                    <Label text="Max stock" />
                  </FormItem>
                  <FormItem dataField="salesUnit" editorOptions={{ maxLength: 64 }}>
                    <Label text="Unit" />
                  </FormItem>
                  <FormItem dataField="vatPct" editorType="dxNumberBox">
                    <Label text="VAT" />
                  </FormItem>
                  <FormItem dataField="stockType" editorOptions={{ maxLength: 32 }}>
                    <Label text="Type" />
                  </FormItem>
                  <FormItem dataField="isActive" editorType="dxCheckBox">
                    <Label text="Active" />
                  </FormItem>
                  <FormItem
                    dataField="qty"
                    editorType="dxNumberBox"
                    editorOptions={{
                      format: '#,##0.###',
                      readOnly: true,
                      hint: 'Minerva STOCK.QTY (synced). Free = QTY − Reserve. Not editable — use stock ops / invoices.',
                    }}
                    cssClass="atlas-stock-qty-readonly"
                  >
                    <Label text="QTY" />
                  </FormItem>
                  <FormItem
                    dataField="freeQty"
                    editorType="dxNumberBox"
                    editorOptions={{ format: '#,##0.###', readOnly: true }}
                    cssClass="atlas-stock-qty-readonly"
                  >
                    <Label text="Free" />
                  </FormItem>
                  <FormItem
                    dataField="reserveQty"
                    editorType="dxNumberBox"
                    editorOptions={{ format: '#,##0.###', readOnly: true }}
                    cssClass="atlas-stock-qty-readonly"
                  >
                    <Label text="Reserve" />
                  </FormItem>
                  <FormItem
                    dataField="bQty"
                    editorType="dxNumberBox"
                    editorOptions={{ format: '#,##0.###', readOnly: true }}
                    cssClass="atlas-stock-qty-readonly"
                  >
                    <Label text="BQTY" />
                  </FormItem>
                </GroupItem>

                {/* Col 2 — Inv prices + cost (Minerva middle) */}
                <GroupItem caption="Inv. prices / cost" colCount={1} cssClass="atlas-stock-form-group">
                  <FormItem dataField="priceA" editorType="dxNumberBox" editorOptions={{ format: '#,##0.####' }}>
                    <Label text="PRICEA" />
                  </FormItem>
                  <FormItem dataField="priceB" editorType="dxNumberBox" editorOptions={{ format: '#,##0.####' }}>
                    <Label text="PRICEB" />
                  </FormItem>
                  <FormItem dataField="priceC" editorType="dxNumberBox" editorOptions={{ format: '#,##0.####' }}>
                    <Label text="PRICEC" />
                  </FormItem>
                  <FormItem dataField="priceD" editorType="dxNumberBox" editorOptions={{ format: '#,##0.####' }}>
                    <Label text="PRICED" />
                  </FormItem>
                  <FormItem dataField="priceE" editorType="dxNumberBox" editorOptions={{ format: '#,##0.####' }}>
                    <Label text="PRICEE" />
                  </FormItem>
                  <FormItem dataField="priceF" editorType="dxNumberBox" editorOptions={{ format: '#,##0.####' }}>
                    <Label text="PRICEF" />
                  </FormItem>
                  <FormItem dataField="costUs" editorType="dxNumberBox" editorOptions={{ format: '#,##0.####' }}>
                    <Label text="Avg cost US" />
                  </FormItem>
                  <FormItem dataField="costLc" editorType="dxNumberBox" editorOptions={{ format: '#,##0.####' }}>
                    <Label text="Avg cost LC" />
                  </FormItem>
                  <FormItem dataField="bcostUs" editorType="dxNumberBox" editorOptions={{ format: '#,##0.####' }}>
                    <Label text="Last cost US" />
                  </FormItem>
                  <FormItem dataField="bcostLc" editorType="dxNumberBox" editorOptions={{ format: '#,##0.####' }}>
                    <Label text="Last cost LC" />
                  </FormItem>
                  <FormItem dataField="price1" editorType="dxNumberBox" editorOptions={{ format: '#,##0.####' }}>
                    <Label text="PRICE1" />
                  </FormItem>
                  <FormItem dataField="pack1" editorType="dxNumberBox">
                    <Label text="PACK1" />
                  </FormItem>
                  <FormItem dataField="price2" editorType="dxNumberBox" editorOptions={{ format: '#,##0.####' }}>
                    <Label text="PRICE2" />
                  </FormItem>
                  <FormItem dataField="pack2" editorType="dxNumberBox">
                    <Label text="PACK2" />
                  </FormItem>
                  <FormItem dataField="price3" editorType="dxNumberBox" editorOptions={{ format: '#,##0.####' }}>
                    <Label text="PRICE3" />
                  </FormItem>
                  <FormItem dataField="pack3" editorType="dxNumberBox">
                    <Label text="PACK3" />
                  </FormItem>
                  <FormItem dataField="price4" editorType="dxNumberBox" editorOptions={{ format: '#,##0.####' }}>
                    <Label text="PRICE4" />
                  </FormItem>
                  <FormItem dataField="pack4" editorType="dxNumberBox">
                    <Label text="PACK4" />
                  </FormItem>
                </GroupItem>

                {/* Col 3 — POS + weights / discounts (Minerva right) */}
                <GroupItem caption="POS / physicals" colCount={1} cssClass="atlas-stock-form-group">
                  <FormItem dataField="price" editorType="dxNumberBox" editorOptions={{ format: '#,##0.####' }}>
                    <Label text="Pos price" />
                  </FormItem>
                  <FormItem dataField="oldPrice" editorType="dxNumberBox" editorOptions={{ format: '#,##0.####' }}>
                    <Label text="Old price" />
                  </FormItem>
                  <FormItem dataField="profitPct" editorType="dxNumberBox" editorOptions={{ format: '#0.##' }}>
                    <Label text="Profit %" />
                  </FormItem>
                  <FormItem dataField="gweight" editorType="dxNumberBox" editorOptions={{ format: '#,##0.####' }}>
                    <Label text="G. weight" />
                  </FormItem>
                  <FormItem dataField="nweight" editorType="dxNumberBox" editorOptions={{ format: '#,##0.####' }}>
                    <Label text="N. weight" />
                  </FormItem>
                  <FormItem dataField="volume" editorType="dxNumberBox" editorOptions={{ format: '#,##0.####' }}>
                    <Label text="Volume" />
                  </FormItem>
                  <FormItem dataField="salesDisc" editorType="dxNumberBox" editorOptions={{ format: '#0.##' }}>
                    <Label text="Sales disc %" />
                  </FormItem>
                  <FormItem dataField="purchDisc" editorType="dxNumberBox" editorOptions={{ format: '#0.##' }}>
                    <Label text="Purch disc %" />
                  </FormItem>
                  <FormItem dataField="maxDisc" editorType="dxNumberBox" editorOptions={{ format: '#0.##' }}>
                    <Label text="Max disc %" />
                  </FormItem>
                  <FormItem dataField="barcode" editorOptions={{ maxLength: 64 }}>
                    <Label text="Barcode 1" />
                  </FormItem>
                  <FormItem dataField="barcode2" editorOptions={{ maxLength: 64 }}>
                    <Label text="Barcode 2" />
                  </FormItem>
                  <FormItem dataField="barcode3" editorOptions={{ maxLength: 64 }}>
                    <Label text="Barcode 3" />
                  </FormItem>
                  <FormItem dataField="barcode4" editorOptions={{ maxLength: 64 }}>
                    <Label text="Barcode 4" />
                  </FormItem>
                  <FormItem dataField="vatRaison" editorOptions={{ maxLength: 64 }}>
                    <Label text="VAT raison" />
                  </FormItem>
                </GroupItem>
              </Form>
            </Editing>
            <Toolbar>
              <GridItem name="searchPanel" />
              <GridItem name="addRowButton" />
              <GridItem name="exportButton" />
              <GridItem name="columnChooserButton" />
              <GridItem widget="dxButton" location="after" options={listLayout.saveToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={listLayout.resetToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={pinToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={refreshListToolbar} />
            </Toolbar>
            <Column dataField="itemCode" caption="ITEM" width={100} fixed fixedPosition="left" allowSearch />
            <Column dataField="description" caption="Description" allowSearch minWidth={200} />
            <Column dataField="price" caption="Prix" dataType="number" width={90} format="#,##0.####" />
            <Column dataField="priceA" caption="PRICEA" dataType="number" width={90} format="#,##0.####" />
            <Column dataField="priceB" caption="PRICEB" dataType="number" width={90} format="#,##0.####" visible={false} />
            <Column dataField="priceC" caption="PRICEC" dataType="number" width={90} format="#,##0.####" visible={false} />
            <Column dataField="priceD" caption="PRICED" dataType="number" width={90} format="#,##0.####" visible={false} />
            <Column dataField="priceE" caption="PRICEE" dataType="number" width={90} format="#,##0.####" visible={false} />
            <Column dataField="priceF" caption="PRICEF" dataType="number" width={90} format="#,##0.####" visible={false} />
            <Column dataField="price1" caption="PRICE1" dataType="number" width={90} format="#,##0.####" visible={false} />
            <Column dataField="price2" caption="PRICE2" dataType="number" width={90} format="#,##0.####" visible={false} />
            <Column dataField="price3" caption="PRICE3" dataType="number" width={90} format="#,##0.####" visible={false} />
            <Column dataField="price4" caption="PRICE4" dataType="number" width={90} format="#,##0.####" visible={false} />
            <Column dataField="oldPrice" caption="Old" dataType="number" width={80} format="#,##0.####" visible={false} />
            <Column dataField="profitPct" caption="profit" dataType="number" width={80} format="#0.##'%'" />
            <Column dataField="freeQty" caption="Free" dataType="number" width={100} format="#,##0.###" />
            <Column dataField="reserveQty" caption="Reserve" dataType="number" width={90} format="#,##0.###" />
            <Column dataField="qty" caption="QTY" dataType="number" width={100} format="#,##0.###" />
            <Column dataField="vatPct" caption="VAT" dataType="number" width={70} />
            <Column dataField="orderQty" caption="ORDERQTY" dataType="number" width={90} format="#,##0.###" />
            <Column dataField="bQty" caption="BQTY" dataType="number" width={100} format="#,##0.###" />
            <Column dataField="salesUnit" caption="SUNIT" width={70} />
            <Column dataField="barcode" caption="Barcode" width={110} visible={false} />
            <Column dataField="costUs" caption="COSTUS" dataType="number" width={100} format="#,##0.####" visible={false} />
            <Column dataField="costLc" caption="COSTLC" dataType="number" width={100} format="#,##0.####" visible={false} />
            <Column dataField="warehouse" caption="WHEREIS" width={90} visible={false} />
            <Column
              dataField="categoryId"
              caption="CATEGORY"
              width={110}
              calculateDisplayValue={(row: StockItem) => row.categoryName || ''}
              setCellValue={(newData: any, value: string | null, currentRowData: any) => {
                newData.categoryId = value || null;
                const cat = itemCategoriesRef.current.find((c) => c.id === value);
                newData.categoryName = cat?.name || null;
                newData.categoryCode = cat?.code || null;
                const subId = currentRowData?.subcategoryId;
                if (subId) {
                  const ok = subcategoriesRef.current.some(
                    (s) => s.id === subId && s.categoryId === value
                  );
                  if (!ok) {
                    newData.subcategoryId = null;
                    newData.subcat1Name = null;
                    newData.subcat1 = null;
                  }
                }
              }}
            >
              <Lookup
                dataSource={itemCategories}
                valueExpr="id"
                displayExpr="name"
                allowClearing
              />
            </Column>
            <Column
              dataField="subcategoryId"
              caption="SUBCAT1"
              width={100}
              calculateDisplayValue={(row: StockItem) => row.subcat1Name || ''}
              setCellValue={(newData: any, value: string | null) => {
                newData.subcategoryId = value || null;
                const sub = subcategoriesRef.current.find((s) => s.id === value);
                newData.subcat1Name = sub?.name || null;
                newData.subcat1 = sub?.code || null;
              }}
            >
              <Lookup
                dataSource={subcategories}
                valueExpr="id"
                displayExpr="name"
                allowClearing
              />
            </Column>
            <Column dataField="minStock" caption="MINSTOCK" dataType="number" width={90} />
            <Column dataField="stockType" caption="STYPE" width={70} />
            <Column dataField="masdar" caption="MASDAR" width={80} />
            <Column dataField="isActive" caption="Active" dataType="boolean" width={70} />
            <Column dataField="id" visible={false} showInColumnChooser={false} />
            <Column
              type="buttons"
              name="actions"
              caption="Actions"
              width={120}
              fixed={listLayout.pinned}
              fixedPosition="right"
              allowReordering={false}
              allowResizing={false}
              allowHiding={false}
              showInColumnChooser={false}
              cssClass="atlas-stock-list-actions"
            >
              <GridButton name="edit" icon="edit" hint="Edit" text="" />
              <GridButton
                hint="POS / list price history"
                icon="clock"
                text=""
                onClick={(e) => void openPosPriceHistory((e.row?.data as StockItem | undefined)?.itemCode)}
              />
              <GridButton name="delete" icon="trash" hint="Delete" text="" />
            </Column>
          </DataGrid>
        )}
      </div>

      <div
        className={cn('min-h-0 flex-1 flex flex-col', !showStatement && 'hidden')}
        hidden={!showStatement}
        {...(!showStatement ? ({ inert: '' } as HTMLAttributes<HTMLDivElement>) : {})}
        aria-hidden={!showStatement}
      >
        {!statementLayout.layoutReady ? (
          <div className="min-h-0 flex-1" />
        ) : (
          <DataGrid
            ref={statementRef}
            {...erpGridProps}
            className="atlas-items-statement-grid"
            dataSource={movements}
            keyExpr="id"
            height="100%"
            onExporting={(e) => void onErpGridExporting(e, 'stock-item-statement')}
            onRowDblClick={(e) => void openStatementDocument(e.data)}
            onRowPrepared={(e) => {
              if (e.rowType !== 'data' || !e.data) return;
              const fam = String(e.data.docFamily || '');
              const dtype = String(e.data.docType || '');
              const label = String(e.data.typeLabel || '');
              let tone = 'neutral';
              if (fam === 'sales' || /sales/i.test(dtype) || /^sales$/i.test(label)) tone = 'sales';
              else if (fam === 'purchase' || /purchase/i.test(dtype)) tone = 'purchase';
              else if (dtype === 'stock_transfer' || /^transfer$/i.test(label)) tone = 'transfer';
              // Begining / Adjust In/Out stay white (neutral) like Minerva
              e.rowElement?.classList.add(`atlas-stmt-row-${tone}`);
            }}
          >
            <ErpGridChrome
              storageKey={STATEMENT_STORAGE_KEY}
              defaultPageSize={50}
              pageSizes={[25, 50, 100, 200, 500]}
              searchPlaceholder="Search statement…"
              stateStoringProps={statementLayout.stateStoringProps}
            />
            <Toolbar>
              <GridItem widget="dxButton" location="before" options={prevStatementToolbar} />
              <GridItem widget="dxButton" location="before" options={nextStatementToolbar} />
              <GridItem
                widget="dxSelectBox"
                location="before"
                locateInMenu="auto"
                options={warehouseToolbarOptions}
              />
              <GridItem name="searchPanel" />
              <GridItem name="exportButton" />
              <GridItem name="columnChooserButton" />
              <GridItem widget="dxButton" location="after" options={statementLayout.saveToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={statementLayout.resetToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={refreshStatementToolbar} />
            </Toolbar>
            <Column dataField="partyName" caption="Account" minWidth={150} allowSearch />
            <Column dataField="partyCode" caption="Party" width={90} allowSearch visible={false} />
            <Column dataField="partyAccountName" caption="Party Acc" width={120} allowSearch visible={false} />
            <Column dataField="typeLabel" caption="Type" width={100} allowSearch />
            <Column dataField="docType" caption="Doc Type" width={120} allowSearch visible={false} />
            <Column dataField="movedAt" caption="Date" dataType="datetime" width={140} allowSearch />
            <Column dataField="cartonQty" caption="Carton" dataType="number" format="#,##0.###" width={70} />
            <Column dataField="cartonBalance" caption="bal C" dataType="number" format="#,##0.###" width={70} />
            <Column dataField="qtyIn" caption="Debit" dataType="number" format="#,##0.###" width={90} />
            <Column dataField="qtyOut" caption="Credit" dataType="number" format="#,##0.###" width={90} />
            <Column dataField="balance" caption="Bal Qty" dataType="number" format="#,##0.###" width={100} />
            <Column dataField="unitPrice" caption="Price" dataType="number" format="#,##0.####" width={90} />
            <Column dataField="discountPct" caption="Disc%" dataType="number" format="#,##0.##" width={70} />
            <Column dataField="siteFrom" caption="Site" width={110} allowSearch />
            <Column dataField="siteTo" caption="To" width={110} allowSearch />
            <Column dataField="lotQty" caption="Lot" dataType="number" format="#,##0.###" width={60} />
            <Column dataField="packQty" caption="Pack" dataType="number" format="#,##0.###" width={60} />
            <Column dataField="vatPct" caption="Vat" dataType="number" format="#,##0.##" width={60} />
            <Column dataField="bone" caption="Bone" width={80} allowSearch />
            <Column dataField="invNote" caption="Inv+Note" minWidth={160} allowSearch />
            <Column dataField="docNo" caption="Doc" width={110} allowSearch visible={false} />
            <Column dataField="docId" caption="Doc Id" visible={false} showInColumnChooser={false} />
            <Column dataField="qtyDelta" caption="Δ Qty" dataType="number" format="#,##0.###" width={90} visible={false} />
            <Column dataField="reserveDelta" caption="Δ Reserve" dataType="number" format="#,##0.###" width={100} visible={false} />
            <Column dataField="orderDelta" caption="Δ Order" dataType="number" format="#,##0.###" width={90} visible={false} />
            <Column dataField="note" caption="Note" allowSearch visible={false} />
            <Column dataField="postedBy" caption="By" width={100} allowSearch visible={false} />
            <Column
              type="buttons"
              name="actions"
              caption=""
              width={56}
              fixed
              fixedPosition="right"
              allowReordering={false}
              allowResizing={false}
              allowHiding={false}
              showInColumnChooser={false}
            >
              <GridButton
                icon="edit"
                hint="Open stock document"
                disabled={!canEditStockOps}
                onClick={(e) => void openStatementDocument(e.row?.data)}
              />
            </Column>
            <Summary recalculateWhileEditing={false}>
              <TotalItem
                column="qtyIn"
                summaryType="sum"
                valueFormat="#,##0.###"
                displayFormat="{0}"
              />
              <TotalItem
                column="qtyOut"
                summaryType="sum"
                valueFormat="#,##0.###"
                displayFormat="{0}"
              />
            </Summary>
          </DataGrid>
        )}
      </div>

      <div
        className={cn('min-h-0 flex-1 flex flex-col', !showSites && 'hidden')}
        hidden={!showSites}
        {...(!showSites ? ({ inert: '' } as HTMLAttributes<HTMLDivElement>) : {})}
        aria-hidden={!showSites}
      >
        {!sitesLayout.layoutReady ? (
          <div className="min-h-0 flex-1" />
        ) : (
          <DataGrid
            ref={sitesRef}
            {...erpGridProps}
            dataSource={sites}
            keyExpr="id"
            height="100%"
            onExporting={(e) => void onErpGridExporting(e, 'stock-item-qty-detailed')}
          >
            <ErpGridChrome
              storageKey={SITES_STORAGE_KEY}
              defaultPageSize={50}
              pageSizes={[25, 50, 100, 200, 500]}
              searchPlaceholder="Search sites…"
              stateStoringProps={sitesLayout.stateStoringProps}
            />
            <Toolbar>
              <GridItem name="searchPanel" />
              <GridItem name="exportButton" />
              <GridItem name="columnChooserButton" />
              <GridItem widget="dxButton" location="after" options={sitesLayout.saveToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={sitesLayout.resetToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={refreshSitesToolbar} />
            </Toolbar>
            <Column
              dataField="siteName"
              caption="Site"
              minWidth={160}
              allowSearch
              calculateDisplayValue={(row: any) => row.siteName || row.siteCode || ''}
            />
            <Column dataField="siteCode" caption="Code" width={80} allowSearch visible={false} />
            <Column dataField="subItem" caption="Sub Item" width={100} allowSearch />
            <Column dataField="qty" caption="On Hand" dataType="number" format="#,##0.00" width={120} />
            <Column dataField="minQty" caption="MIN" dataType="number" format="#,##0.###" width={90} visible={false} />
            <Column dataField="maxQty" caption="MAX" dataType="number" format="#,##0.###" width={90} visible={false} />
            <Column dataField="note" caption="Note" allowSearch visible={false} />
            <Column dataField="updatedAt" caption="Updated" dataType="datetime" width={160} visible={false} />
            <Summary>
              <TotalItem
                column="qty"
                summaryType="sum"
                displayFormat="{0}"
                valueFormat="#,##0.00"
              />
            </Summary>
          </DataGrid>
        )}
      </div>

      <div
        className={cn('min-h-0 flex-1 flex flex-col', !showSitePrices && 'hidden')}
        hidden={!showSitePrices}
        {...(!showSitePrices ? ({ inert: '' } as HTMLAttributes<HTMLDivElement>) : {})}
        aria-hidden={!showSitePrices}
      >
        {!sitePricesLayout.layoutReady ? (
          <div className="min-h-0 flex-1" />
        ) : (
          <DataGrid
            ref={sitePricesRef}
            {...erpGridProps}
            dataSource={sitePrices}
            keyExpr="id"
            height="100%"
            onExporting={(e) => void onErpGridExporting(e, 'stock-item-site-prices')}
            onRowUpdating={async (e) => {
              if (!selected?.itemCode) {
                e.cancel = true;
                return;
              }
              try {
                const next = { ...(e.oldData as StockSitePrice), ...(e.newData as StockSitePrice) };
                await apiService.updateStockItemSitePrice(selected.itemCode, next.siteCode, {
                  price: Number(next.price),
                  note: next.note ?? null,
                });
                toast.success(`Price saved for ${next.siteName || next.siteCode}`);
                await loadSitePrices(selected.itemCode);
              } catch (err: any) {
                e.cancel = true;
                toast.error(err.message || 'Save failed');
              }
            }}
          >
            <ErpGridChrome
              storageKey={SITE_PRICES_STORAGE_KEY}
              defaultPageSize={50}
              pageSizes={[25, 50, 100, 200]}
              searchPlaceholder="Search site prices…"
              stateStoringProps={sitePricesLayout.stateStoringProps}
            />
            <Editing mode="cell" allowUpdating={canEditStock} useIcons={false} />
            <Toolbar>
              <GridItem name="searchPanel" />
              <GridItem name="exportButton" />
              <GridItem name="columnChooserButton" />
              <GridItem widget="dxButton" location="after" options={sitePricesLayout.saveToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={sitePricesLayout.resetToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={allPriceHistoryToolbar} />
              <GridItem widget="dxButton" location="after" options={refreshSitePricesToolbar} />
            </Toolbar>
            <Column dataField="siteCode" caption="SITE" width={80} allowEditing={false} allowSearch />
            <Column dataField="siteName" caption="Place" minWidth={140} allowEditing={false} allowSearch />
            <Column
              dataField="price"
              caption="Price"
              dataType="number"
              format="#,##0.####"
              width={120}
              allowEditing={canEditStock}
            />
            <Column dataField="note" caption="Note" allowEditing={canEditStock} allowSearch />
            <Column
              dataField="updatedByUsername"
              caption="By"
              width={110}
              allowEditing={false}
              allowSearch
            />
            <Column
              dataField="updatedAt"
              caption="Updated"
              dataType="datetime"
              width={160}
              allowEditing={false}
            />
            <Column
              type="buttons"
              name="actions"
              caption=""
              width={56}
              allowReordering={false}
              allowResizing={false}
              allowHiding={false}
              showInColumnChooser={false}
            >
              <GridButton
                hint="Price history"
                icon="clock"
                text=""
                onClick={(e) => void openPriceHistory(e.row?.data as StockSitePrice)}
              />
            </Column>
          </DataGrid>
        )}
      </div>

      <div
        className={cn('min-h-0 flex-1 flex flex-col', !showPending && 'hidden')}
        hidden={!showPending}
        {...(!showPending ? ({ inert: '' } as HTMLAttributes<HTMLDivElement>) : {})}
        aria-hidden={!showPending}
      >
        {!pendingLayout.layoutReady ? (
          <div className="min-h-0 flex-1" />
        ) : (
          <DataGrid
            ref={pendingRef}
            {...erpGridProps}
            dataSource={pending}
            keyExpr="id"
            height="100%"
            onExporting={(e) => void onErpGridExporting(e, 'stock-item-pending-transfer')}
          >
            <ErpGridChrome
              storageKey={PENDING_STORAGE_KEY}
              defaultPageSize={50}
              pageSizes={[25, 50, 100, 200, 500]}
              searchPlaceholder="Search transfers…"
              stateStoringProps={pendingLayout.stateStoringProps}
            />
            <Toolbar>
              <GridItem name="searchPanel" />
              <GridItem name="exportButton" />
              <GridItem name="columnChooserButton" />
              <GridItem widget="dxButton" location="after" options={pendingLayout.saveToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={pendingLayout.resetToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={refreshPendingToolbar} />
            </Toolbar>
            <Column dataField="movedAt" caption="Date" dataType="datetime" width={160} allowSearch />
            <Column dataField="docType" caption="Type" width={140} allowSearch />
            <Column dataField="docNo" caption="Doc" width={100} allowSearch />
            <Column dataField="qtyOut" caption="Out" dataType="number" format="#,##0.###" width={90} />
            <Column dataField="qtyIn" caption="In" dataType="number" format="#,##0.###" width={90} />
            <Column dataField="siteFrom" caption="From" width={120} allowSearch />
            <Column dataField="siteTo" caption="To" width={120} allowSearch />
            <Column dataField="note" caption="Note" allowSearch />
          </DataGrid>
        )}
      </div>

      <DxPopup
        visible={Boolean(priceHistorySite) || priceHistoryAll}
        onHiding={() => {
          setPriceHistorySite(null);
          setPriceHistoryAll(false);
          setPriceHistoryRows([]);
        }}
        dragEnabled
        showCloseButton
        showTitle
        title={
          priceHistoryAll || !priceHistorySite
            ? `Site price history — ${selected?.itemCode || ''}`
            : `Site price history — ${selected?.itemCode || ''} · ${
                priceHistorySite.siteName || priceHistorySite.siteCode
              }`
        }
        width={780}
        height={480}
        wrapperAttr={{ class: 'atlas-stock-site-price-history-popup' }}
      >
        <div className="flex h-full min-h-0 flex-col gap-2 p-1">
          {priceHistoryLoading ? (
            <div className="px-2 py-4 text-sm text-muted-foreground">Loading…</div>
          ) : priceHistoryRows.length === 0 ? (
            <div className="px-2 py-4 text-sm text-muted-foreground">No price changes recorded.</div>
          ) : (
            <DataGrid
              dataSource={priceHistoryRows}
              keyExpr="id"
              showBorders
              columnAutoWidth
              rowAlternationEnabled
              height="100%"
              paging={{ pageSize: 25 }}
              sorting={{ mode: 'none' }}
            >
              <Column
                dataField="changedAt"
                caption="Changed at"
                width={170}
                cellRender={(cell) => formatChangedAt(cell.value)}
              />
              <Column dataField="siteCode" caption="SITE" width={70} />
              <Column dataField="siteName" caption="Place" width={120} />
              <Column
                caption="Price"
                calculateCellValue={(row: StockSitePriceHistoryEntry) =>
                  `${formatPrice(row.oldPrice)} → ${formatPrice(row.newPrice)}`
                }
                width={180}
              />
              <Column
                dataField="changedByUsername"
                caption="Changed by"
                width={120}
                cellRender={(cell) => cell.value || '—'}
              />
              <Column dataField="note" caption="Note" />
            </DataGrid>
          )}
        </div>
      </DxPopup>

      <DxPopup
        visible={posPriceHistoryOpen}
        onHiding={() => {
          setPosPriceHistoryOpen(false);
          setPosPriceHistoryItemCode('');
          setPosPriceHistoryRows([]);
        }}
        dragEnabled
        showCloseButton
        showTitle
        title={`POS price history — ${posPriceHistoryItemCode || ''}`}
        width={720}
        height={480}
        wrapperAttr={{ class: 'atlas-stock-pos-price-history-popup' }}
      >
        <div className="flex h-full min-h-0 flex-col gap-2 p-1">
          {posPriceHistoryLoading ? (
            <div className="px-2 py-4 text-sm text-muted-foreground">Loading…</div>
          ) : posPriceHistoryRows.length === 0 ? (
            <div className="px-2 py-4 text-sm text-muted-foreground">No POS price changes recorded.</div>
          ) : (
            <DataGrid
              dataSource={posPriceHistoryRows}
              keyExpr="id"
              showBorders
              columnAutoWidth
              rowAlternationEnabled
              height="100%"
              paging={{ pageSize: 25 }}
              sorting={{ mode: 'none' }}
            >
              <Column
                dataField="changedAt"
                caption="Changed at"
                width={170}
                cellRender={(cell) => formatChangedAt(cell.value)}
              />
              <Column
                caption="Price"
                calculateCellValue={(row: StockPosPriceHistoryEntry) =>
                  `${formatPrice(row.oldPrice)} → ${formatPrice(row.newPrice)}`
                }
                width={200}
              />
              <Column
                dataField="changedByUsername"
                caption="Changed by"
                width={140}
                cellRender={(cell) => cell.value || '—'}
              />
              <Column dataField="note" caption="Note" />
            </DataGrid>
          )}
        </div>
      </DxPopup>
    </div>
  );
}
