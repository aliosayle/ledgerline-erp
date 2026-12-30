import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import DataGrid, {
  Button as GridButton,
  Column,
  LoadPanel,
  Summary,
  TotalItem,
  Toolbar,
  Item as GridItem,
} from 'devextreme-react/data-grid';
import type { DataGridRef } from 'devextreme-react/data-grid';
import ArrayStore from 'devextreme/data/array_store';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import type { Account, AccountMovement, AccountMovementSummary } from '../../types';
import {
  ErpGridChrome,
  erpGridProps,
  onErpGridExporting,
  useErpGridLayout,
} from '../../lib/erpDataGrid';
import { useTabs } from '../../contexts/TabContext';
import { useTabWeight } from '../../contexts/TabPanelContext';
import { useAuth } from '../../contexts/AuthContext';
import { useUserPreferences } from '../../contexts/UserPreferencesContext';
import { cn } from '../../lib/utils';
import {
  journalDocumentComponent,
  journalDocumentTabMeta,
} from '../../lib/openJournalDocument';
import type { CoaViewId } from '../../lib/coaCategories';

/** v2: Edit action column fixed on the right (open linked ATLAS doc). */
const STORAGE_KEY = 'ledgerline-account-movements-grid-v2';
const MINERVA_STORAGE_KEY = 'ledgerline-account-movements-grid-v4-minerva';
const FORCE_VISIBLE = ['entryDate', 'debit', 'credit'];
/** Cap for one-shot account ledger fetch (matches API max). */
const FULL_TAKE = 250_000;
/** Rows above this mark the shell tab heavy for keep-alive LRU. */
const HEAVY_ROWS = 5_000;

function money(v: number | null | undefined) {
  if (v == null || Number.isNaN(Number(v))) return '';
  return Number(v).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function toYmd(d: Date | null): string | null {
  if (!d || Number.isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function round4(n: number) {
  return Math.round(n * 10000) / 10000;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function ymdOf(value: string | null | undefined): string {
  return String(value || '').slice(0, 10);
}

function filterMovementsForView(rows: AccountMovement[], view: CoaViewId): AccountMovement[] {
  if (view === 'monthly') {
    const now = new Date();
    const prefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    return rows.filter((r) => ymdOf(r.entryDate).startsWith(prefix));
  }
  if (view === 'dues') {
    return rows.filter((r) => Boolean(r.valueDate));
  }
  if (view === 'items') {
    return rows.filter((r) => r.qty != null && Number(r.qty) !== 0);
  }
  if (view === 'orders') {
    return rows.filter((r) => r.docType === 12 || r.docType === 13);
  }
  if (view === 'open_invoices') {
    return rows.filter((r) => r.docType === 1 || r.docType === 3);
  }
  return rows;
}

function withRunningBalance(rows: AccountMovement[]): AccountMovement[] {
  let bal = 0;
  return rows.map((r) => {
    bal = round4(bal + Number(r.debit || 0) - Number(r.credit || 0));
    return { ...r, balance: bal, amount: round4(Number(r.debit || 0) - Number(r.credit || 0)) };
  });
}

const DX_OP_LABELS: Record<string, string> = {
  '=': 'equals',
  '<>': 'does not equal',
  '!=': 'does not equal',
  '<': 'is less than',
  '>': 'is greater than',
  '<=': 'is less than or equal to',
  '>=': 'is greater than or equal to',
  contains: 'contains',
  notcontains: 'does not contain',
  startswith: 'starts with',
  endswith: 'ends with',
  between: 'is between',
  anyof: 'is any of',
  noneof: 'is none of',
};

function formatFilterOperand(v: unknown): string {
  if (v == null) return '(blank)';
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    return toYmd(v) || String(v);
  }
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
    return String(v);
  }
  if (Array.isArray(v)) return v.map(formatFilterOperand).join(', ');
  return String(v);
}

/** Best-effort humanization of a DevExtreme filter expression (FilterBuilder / combined). */
function humanizeDxFilter(
  expr: unknown,
  captionOf: (field: string) => string
): string {
  if (expr == null || expr === '' || expr === false) return '';
  if (!Array.isArray(expr)) return String(expr);

  // Unary NOT: ['!', nested]
  if (expr[0] === '!' && expr.length === 2) {
    const inner = humanizeDxFilter(expr[1], captionOf);
    return inner ? `Not (${inner})` : '';
  }

  // Condition: [field, op, value] or [field, 'between', from, to]
  if (
    typeof expr[0] === 'string' &&
    expr.length >= 2 &&
    typeof expr[1] === 'string' &&
    !['and', 'or', '!'].includes(String(expr[1]).toLowerCase())
  ) {
    const field = captionOf(String(expr[0]));
    const opRaw = String(expr[1]).toLowerCase();
    const op = DX_OP_LABELS[opRaw] || DX_OP_LABELS[String(expr[1])] || String(expr[1]);
    if (opRaw === 'between' && expr.length >= 4) {
      return `${field} ${op} ${formatFilterOperand(expr[2])} and ${formatFilterOperand(expr[3])}`;
    }
    if (opRaw === 'isblank' || opRaw === 'isnull') return `${field} is blank`;
    if (opRaw === 'isnotblank' || opRaw === 'isnotnull') return `${field} is not blank`;
    if (expr.length >= 3) return `${field} ${op} '${formatFilterOperand(expr[2])}'`;
    return `${field} ${op}`;
  }

  // Group: [cond, 'and'|'or', cond, ...]
  const parts: string[] = [];
  let joiner = 'And';
  for (const item of expr) {
    if (typeof item === 'string' && ['and', 'or'].includes(item.toLowerCase())) {
      joiner = item.toLowerCase() === 'or' ? 'Or' : 'And';
      continue;
    }
    const piece = humanizeDxFilter(item, captionOf);
    if (piece) parts.push(piece);
  }
  if (!parts.length) return '';
  if (parts.length === 1) return parts[0];
  return parts.join(` ${joiner} `);
}

function awaitDx<T>(value: unknown): Promise<T | null> {
  if (value == null) return Promise.resolve(null);
  if (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  ) {
    return Promise.resolve(value as Promise<T>).catch(() => null);
  }
  if (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { done?: unknown }).done === 'function'
  ) {
    return new Promise((resolve) => {
      try {
        (value as { done: (fn: (v: T) => void) => { fail?: (fn: () => void) => void } })
          .done((v) => resolve(v))
          .fail?.(() => resolve(null));
      } catch {
        resolve(null);
      }
    });
  }
  return Promise.resolve(value as T);
}

/**
 * Readable filter text as shown under the grid (Filter Panel / FilterBuilder),
 * with a humanized fallback for combined column/header filters.
 */
async function describeActiveGridFilters(grid: {
  element?: () => unknown;
  option?: (name: string) => unknown;
  getCombinedFilter?: (withFilterRow?: boolean) => unknown;
  getController?: (name: string) => any;
  getVisibleColumns?: () => Array<{ dataField?: string; caption?: string; name?: string }>;
}): Promise<string | null> {
  const rootRaw = grid.element?.();
  const root: HTMLElement | null =
    rootRaw instanceof HTMLElement
      ? rootRaw
      : Array.isArray(rootRaw) && rootRaw[0] instanceof HTMLElement
        ? (rootRaw[0] as HTMLElement)
        : rootRaw &&
            typeof rootRaw === 'object' &&
            typeof (rootRaw as { get?: unknown }).get === 'function'
          ? (((rootRaw as { get: (i: number) => HTMLElement }).get(0) as HTMLElement) ?? null)
          : null;

  const panelText = root
    ?.querySelector?.('.dx-datagrid-filter-panel-text')
    ?.textContent?.replace(/\s+/g, ' ')
    .trim();
  if (panelText && !/create\s+filter/i.test(panelText)) {
    return panelText;
  }

  const captionOf = (field: string) => {
    try {
      const cols = grid.getVisibleColumns?.() || [];
      const hit = cols.find(
        (c) => c.dataField === field || c.name === field || c.caption === field
      );
      if (hit?.caption) return hit.caption;
      const all = grid.getController?.('columns')?.getFilteringColumns?.() || [];
      const hit2 = (all as Array<{ dataField?: string; caption?: string }>).find(
        (c) => c.dataField === field
      );
      if (hit2?.caption) return hit2.caption;
    } catch {
      /* ignore */
    }
    return field;
  };

  const filterValue = grid.option?.('filterValue');
  const combined = (() => {
    try {
      return grid.getCombinedFilter?.(true) ?? null;
    } catch {
      return null;
    }
  })();
  const expr = filterValue || combined;
  if (!expr) return null;

  try {
    const panel = grid.getController?.('filterPanel');
    const sync = grid.getController?.('filterSync');
    if (panel?.getFilterText) {
      const customOps = sync?.getCustomFilterOperations?.() ?? [];
      const text = await awaitDx<string>(panel.getFilterText(expr, customOps));
      if (text && String(text).trim()) return String(text).trim();
    }
  } catch {
    /* fall through */
  }

  const human = humanizeDxFilter(expr, captionOf).trim();
  return human || null;
}

async function loadGridFilteredRows(
  gridRef: RefObject<DataGridRef | null>,
  allRows: AccountMovement[]
): Promise<{ rows: AccountMovement[]; hasFilter: boolean; filterDescription: string | null }> {
  const grid = gridRef.current?.instance?.();
  if (!grid) return { rows: allRows.slice(), hasFilter: false, filterDescription: null };
  let filter: unknown = null;
  try {
    filter = grid.getCombinedFilter?.(true) ?? null;
  } catch {
    filter = null;
  }
  if (!filter) return { rows: allRows.slice(), hasFilter: false, filterDescription: null };
  const filterDescription = await describeActiveGridFilters(grid);
  try {
    const store = grid.getDataSource()?.store?.();
    if (!store?.load) {
      return { rows: allRows.slice(), hasFilter: true, filterDescription };
    }
    const result = await store.load({ filter });
    const rows = Array.isArray(result)
      ? result
      : Array.isArray((result as { data?: AccountMovement[] })?.data)
        ? (result as { data: AccountMovement[] }).data
        : [];
    return { rows: rows as AccountMovement[], hasFilter: true, filterDescription };
  } catch {
    return { rows: allRows.slice(), hasFilter: true, filterDescription };
  }
}

export function AccountMovementsPage({
  accountId,
  accountCode,
  accountName,
  embedded = false,
  onPrevAccount,
  onNextAccount,
  prevAccountDisabled = false,
  nextAccountDisabled = false,
  accountNavHint,
  minerva = false,
  viewFilter = 'statement',
}: {
  accountId: string;
  accountCode?: string;
  accountName?: string;
  /** When true, title is slim — parent Accounts page already shows the account tab. */
  embedded?: boolean;
  /** CoA-filtered Prev/Next (parent Accounts page). */
  onPrevAccount?: () => void;
  onNextAccount?: () => void;
  prevAccountDisabled?: boolean;
  nextAccountDisabled?: boolean;
  accountNavHint?: string;
  /** Minerva CoA statement columns and empty text. */
  minerva?: boolean;
  viewFilter?: CoaViewId;
}) {
  const { hasAnyPermission, isAdmin } = useAuth();
  const { addTab } = useTabs();
  const { prefs, ready: prefsReady } = useUserPreferences();
  const dateFmt = prefs.date_display_format;
  const includeSeededRef = useRef(false);
  const canStatement =
    isAdmin() ||
    hasAnyPermission([
      'reports:account_statement',
      'account_movements:view_history',
      'account_movements:view_list',
      'accounts:view_balance',
    ]);

  const [account, setAccount] = useState<Pick<Account, 'code' | 'name' | 'isHeader'> | null>(
    accountCode || accountName
      ? { code: accountCode || '', name: accountName || '', isHeader: false }
      : null
  );

  // Keep header labels in sync when parent Prev/Next changes account without remounting.
  useEffect(() => {
    if (!accountCode && !accountName) return;
    setAccount((prev) => ({
      code: accountCode || prev?.code || '',
      name: accountName || prev?.name || '',
      isHeader: prev?.isHeader ?? false,
    }));
  }, [accountId, accountCode, accountName]);
  /** From user Settings — no dedicated strip toggle on this page. */
  const [includeChildren, setIncludeChildren] = useState(false);
  const [rowCount, setRowCount] = useState(0);
  const [summary, setSummary] = useState<AccountMovementSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [gridSeeded, setGridSeeded] = useState(false);
  const [opening, setOpening] = useState(false);
  const gridRef = useRef<DataGridRef>(null);
  const loadSeq = useRef(0);
  const seededRef = useRef(false);

  // Stable store identity: mutate contents on reload instead of replacing dataSource
  // (replacing the array remounts DX search/filter UI and steals focus).
  const storeDataRef = useRef<AccountMovement[]>([]);
  const storeRef = useRef<ArrayStore | null>(null);
  if (!storeRef.current) {
    storeRef.current = new ArrayStore({
      key: 'id',
      data: storeDataRef.current,
    });
  }
  const dataSource = useMemo(() => storeRef.current!, []);

  useTabWeight(rowCount >= HEAVY_ROWS ? 'heavy' : 'light');

  const {
    layoutReady,
    stateStoringProps,
    saveToolbarOptions,
    resetToolbarOptions,
  } = useErpGridLayout(minerva ? MINERVA_STORAGE_KEY : STORAGE_KEY, gridRef, false, {
    forceVisibleFields: FORCE_VISIBLE,
  });

  const loadAll = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoading(true);
    try {
      const res = await apiService.getAccountMovements(accountId, {
        includeChildren,
        skip: 0,
        take: FULL_TAKE,
        sortField: 'entryDate',
        sortOrder: 'asc',
      });
      if (seq !== loadSeq.current) return;
      if (res.totalCount > FULL_TAKE) {
        toast.warning(
          `Loaded ${FULL_TAKE.toLocaleString()} of ${res.totalCount.toLocaleString()} lines — narrow with grid filters`
        );
      }
      const next = filterMovementsForView(withRunningBalance(res.rows || []), viewFilter);
      // In-place replace so ArrayStore / DataGrid keep the same dataSource identity.
      storeDataRef.current.splice(0, storeDataRef.current.length, ...next);
      setRowCount(next.length);
      setSummary(res.summary);
      if (res.account) {
        setAccount({
          code: res.account.code,
          name: res.account.name,
          isHeader: Boolean(res.account.isHeader),
        });
      }
      if (seededRef.current) {
        requestAnimationFrame(() => {
          try {
            gridRef.current?.instance()?.refresh?.();
          } catch {
            /* ignore */
          }
        });
      } else {
        seededRef.current = true;
        setGridSeeded(true);
      }
    } catch (e: any) {
      if (seq !== loadSeq.current) return;
      toast.error(e.message || 'Failed to load movements');
      storeDataRef.current.splice(0, storeDataRef.current.length);
      setRowCount(0);
      setSummary(null);
      seededRef.current = true;
      setGridSeeded(true);
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [accountId, includeChildren, viewFilter]);

  useEffect(() => {
    if (includeSeededRef.current || !prefsReady) return;
    includeSeededRef.current = true;
    setIncludeChildren(Boolean(prefs.statement_include_children));
  }, [prefsReady, prefs.statement_include_children]);

  useEffect(() => {
    if (!prefsReady || !includeSeededRef.current) return;
    void loadAll();
  }, [loadAll, prefsReady]);

  const generatePdf = useCallback(
    async (mode: 'default' | 'gridFilters') => {
      if (!canStatement) {
        toast.error('Insufficient permissions for account statement');
        return;
      }
      if (!accountId) {
        toast.message('Select an account first');
        return;
      }
      setPdfBusy(true);
      try {
        let ids: string[] | null = null;
        let filterNote: string | null = null;
        if (mode === 'gridFilters') {
          const { rows, hasFilter, filterDescription } = await loadGridFilteredRows(
            gridRef,
            storeDataRef.current
          );
          if (hasFilter) {
            if (!rows.length) {
              toast.message('No rows match the current grid filters');
              return;
            }
            ids = rows.map((r) => String(r.id)).filter(Boolean);
            filterNote = filterDescription
              ? `Query builder: ${filterDescription}`
              : `Active grid filters (${ids.length.toLocaleString()} matching lines)`;
          }
        }
        const { blob, filename } = await apiService.downloadAccountStatementPdf(accountId, {
          includeChildren,
          ids,
          filterNote,
        });
        const safeCode = String(account?.code || accountCode || 'account').replace(/[^\w.-]+/g, '_');
        const fallbackName = `account-statement-${safeCode}-${toYmd(new Date()) || 'export'}.pdf`;
        const useName =
          filename && !filename.includes(accountId) ? filename : fallbackName;
        downloadBlob(blob, useName);
        toast.success(
          mode === 'gridFilters' && ids
            ? `Filtered statement PDF ready — ${account?.code || accountCode || 'account'}`
            : `Statement PDF ready — ${account?.code || accountCode || 'account'}`
        );
      } catch (e: any) {
        toast.error(e.message || 'Failed to generate statement');
      } finally {
        setPdfBusy(false);
      }
    },
    [canStatement, accountId, includeChildren, account?.code, accountCode]
  );

  /** Open linked ATLAS document (JE / SO / voucher…); Minerva-only lines → read-only details. */
  const openDocument = useCallback(
    async (row: AccountMovement | null | undefined) => {
      if (!row?.journalId || opening) return;
      setOpening(true);
      try {
        const res = await apiService.resolveJournalDocument({
          journalId: String(row.journalId),
          transNo: row.transNo || null,
          docType: row.docType ?? null,
        });
        const doc = res.data || null;
        const meta = journalDocumentTabMeta(doc, {
          journalId: String(row.journalId),
          transNo: row.transNo || null,
        });
        addTab({
          title: meta.title,
          path: meta.path,
          component: journalDocumentComponent(doc, {
            journalId: String(row.journalId),
            transNo: row.transNo || null,
          }),
          closable: true,
        });
      } catch (e: any) {
        toast.error(e.message || 'Could not open document');
      } finally {
        setOpening(false);
      }
    },
    [addTab, opening]
  );

  const refreshToolbarOptions = useMemo(
    () => ({
      icon: 'refresh',
      hint: 'Reload ledger',
      disabled: loading || pdfBusy,
      onClick: () => void loadAll(),
    }),
    [loadAll, loading, pdfBusy]
  );

  const prevAccountToolbar = useMemo(
    () => ({
      icon: 'chevronprev',
      hint: accountNavHint ? `Previous account (${accountNavHint})` : 'Previous filtered account',
      disabled: prevAccountDisabled || loading || pdfBusy || !onPrevAccount,
      onClick: () => onPrevAccount?.(),
    }),
    [onPrevAccount, prevAccountDisabled, accountNavHint, loading, pdfBusy]
  );

  const nextAccountToolbar = useMemo(
    () => ({
      icon: 'chevronnext',
      hint: accountNavHint ? `Next account (${accountNavHint})` : 'Next filtered account',
      disabled: nextAccountDisabled || loading || pdfBusy || !onNextAccount,
      onClick: () => onNextAccount?.(),
    }),
    [onNextAccount, nextAccountDisabled, accountNavHint, loading, pdfBusy]
  );

  const pdfToolbarOptions = useMemo(
    () => ({
      icon: 'exportpdf',
      text: pdfBusy ? 'Generating…' : 'Generate PDF',
      hint: 'Account statement PDF',
      disabled: !canStatement || pdfBusy || loading,
      stylingMode: 'outlined',
      // Split: main click = Generate (default); arrow opens both options.
      splitButton: true,
      displayExpr: 'text',
      keyExpr: 'id',
      items: [
        {
          id: 'default',
          text: 'Generate',
          hint: 'Default account statement (ignores grid column filters)',
        },
        {
          id: 'gridFilters',
          text: 'Generate with grid filters',
          hint: 'Apply current DataGrid column filters to the PDF',
        },
      ],
      dropDownOptions: { width: 260 },
      onButtonClick: () => void generatePdf('default'),
      onItemClick: (e: { itemData?: { id?: string } }) => {
        const id = String(e.itemData?.id || '');
        if (id === 'gridFilters') void generatePdf('gridFilters');
        else void generatePdf('default');
      },
    }),
    [canStatement, pdfBusy, loading, generatePdf]
  );

  const titleCode = account?.code || accountCode || '';
  const titleName = account?.name || accountName || '';

  if (!layoutReady) {
    return <div className="h-full erp-grid-host" />;
  }

  return (
    <div className={cn('h-full erp-grid-host flex flex-col', minerva && 'coa-minerva-stmt-grid')}>
      {!minerva ? (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-brand-line bg-brand-mist/50 px-3 py-1.5">
        <div className="min-w-0 flex-1">
          {!embedded && (
            <div className="truncate text-[15px] font-semibold tracking-tight text-brand-ink">
              <span className="tabular-nums text-brand-steel">{titleCode}</span>
              {titleName ? (
                <span className="font-normal text-brand-slate"> — {titleName}</span>
              ) : null}
            </div>
          )}
          <div className={embedded ? 'text-xs text-slate-500' : 'mt-0.5 text-xs text-slate-500'}>
            {embedded ? 'Ledger' : 'Ledger movements'}
            {summary ? (
              <>
                {' '}
                · <span className="tabular-nums">{summary.count.toLocaleString()}</span> lines
                {loading ? ' · refreshing…' : ''}
              </>
            ) : loading ? (
              ' · loading…'
            ) : null}
          </div>
        </div>

        <div className="flex min-w-[16rem] flex-wrap justify-end gap-x-4 gap-y-1 text-xs tabular-nums text-slate-700">
          <span>
            Debit{' '}
            <strong className="text-slate-900">{summary ? money(summary.debit) : '—'}</strong>
          </span>
          <span>
            Credit{' '}
            <strong className="text-slate-900">{summary ? money(summary.credit) : '—'}</strong>
          </span>
          <span>
            Balance{' '}
            <strong className="text-brand-ink">{summary ? money(summary.balance) : '—'}</strong>
          </span>
          <span className="text-slate-500">LC {summary ? money(summary.balanceLc) : '—'}</span>
        </div>
      </div>
      ) : null}

      <div className="min-h-0 flex-1">
        {/* Mount grid once after first fetch so the initial dataSource bind is the full set
            (avoids [] → 117k prop swap that rebuilds search/filter editors). */}
        {!gridSeeded ? (
          <div className="flex h-full items-center justify-center text-sm text-slate-500">
            {loading ? 'Loading movements…' : 'No data'}
          </div>
        ) : (
          <DataGrid
            ref={gridRef}
            {...erpGridProps}
            dataSource={dataSource}
            // Fully client-side — filter row / header filter / sort stay on the loaded set.
            remoteOperations={false}
            height="100%"
            noDataText="<No data to display>"
            repaintChangesOnly
            onRowDblClick={(e) => void openDocument(e.data as AccountMovement)}
            onExporting={(e) =>
              void onErpGridExporting(e, `account-${titleCode || 'movements'}-ledger`)
            }
          >
            <LoadPanel
              enabled={loading}
              showIndicator
              showPane
              shading={false}
              text="Loading movements…"
            />
            <ErpGridChrome
              storageKey={STORAGE_KEY}
              defaultPageSize={100}
              pageSizes={[50, 100, 200, 500, 1000]}
              searchPanelVisible={false}
              stateStoringProps={stateStoringProps}
            />
            <Toolbar>
              {onPrevAccount || onNextAccount ? (
                <>
                  <GridItem widget="dxButton" location="before" options={prevAccountToolbar} />
                  <GridItem widget="dxButton" location="before" options={nextAccountToolbar} />
                </>
              ) : null}
              <GridItem name="exportButton" />
              <GridItem name="columnChooserButton" />
              <GridItem widget="dxButton" location="after" options={saveToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={resetToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={refreshToolbarOptions} />
              {canStatement ? (
                <GridItem
                  widget="dxDropDownButton"
                  location="after"
                  options={pdfToolbarOptions}
                />
              ) : null}
            </Toolbar>

            {minerva ? <Column dataField="docTypeLabel" caption="Type" width={110} /> : null}
            <Column
              dataField="entryDate"
              caption="Date"
              dataType="date"
              format={dateFmt}
              width={110}
              sortOrder="asc"
              allowHiding={false}
            />
            {minerva ? (
              <Column
                dataField="valueDate"
                caption="Due"
                dataType="date"
                format={dateFmt}
                width={100}
              />
            ) : null}
            <Column dataField="transNo" caption={minerva ? 'No.' : 'Trans no'} width={140} />
            {!minerva ? <Column dataField="docTypeLabel" caption="Type" width={120} /> : null}
            <Column dataField="journalId" caption="Journal" width={100} visible={false} />
            <Column dataField="refNo" caption={minerva ? 'Ref.' : 'Ref'} width={90} visible={!minerva ? false : true} />
            <Column
              dataField="accountCode"
              caption="Account"
              width={110}
              visible={includeChildren}
            />
            {!minerva ? <Column dataField="note" caption="Narration" minWidth={180} /> : null}
            <Column dataField="currencyCode" caption="CCY" width={64} visible={!minerva} />
            <Column
              dataField="debit"
              caption="Debit"
              dataType="number"
              format="#,##0.00"
              width={110}
              allowHiding={false}
            />
            <Column
              dataField="credit"
              caption="Credit"
              dataType="number"
              format="#,##0.00"
              width={110}
              allowHiding={false}
            />
            <Column
              dataField="balance"
              caption="Balance"
              dataType="number"
              format="#,##0.00"
              width={120}
              allowSorting={false}
              allowFiltering={false}
              allowHeaderFiltering={false}
              allowSearch={false}
            />
            {minerva ? <Column dataField="note" caption="Note" minWidth={180} /> : null}
            <Column
              dataField="debitLc"
              caption="Debit LC"
              dataType="number"
              format="#,##0.00"
              width={110}
              visible={false}
            />
            <Column
              dataField="creditLc"
              caption="Credit LC"
              dataType="number"
              format="#,##0.00"
              width={110}
              visible={false}
            />
            <Column
              dataField="exchangeRate"
              caption="Rate"
              dataType="number"
              format="#,##0.####"
              width={90}
              visible={false}
            />
            {minerva ? <Column dataField="jobId" caption="Job" width={90} /> : null}
            <Column dataField="postedBy" caption={minerva ? 'User' : 'Posted by'} width={100} />
            <Column dataField="note2" caption="Note 2" visible={false} />
            <Column dataField="qty" caption="Qty" dataType="number" visible={minerva} />
            {minerva ? <Column dataField="depart" caption="Depart" width={80} /> : null}
            {minerva ? <Column dataField="contactId" caption="Contact" width={90} /> : null}
            {minerva ? (
              <Column dataField="transactionType" caption="Trans." width={80} />
            ) : null}
            <Column dataField="autoNo" caption="Auto no" visible={false} />
            {!minerva ? <Column dataField="jobId" caption="Job" visible={false} /> : null}
            <Column
              dataField="isClosing"
              caption="Closing"
              dataType="boolean"
              width={80}
              visible={false}
            />
            <Column dataField="serverAt" caption="Server time" dataType="datetime" visible={false} />
            <Column
              dataField="id"
              visible={false}
              showInColumnChooser={false}
              allowExporting={false}
              allowSearch={false}
            />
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
                hint="Open document"
                disabled={opening}
                onClick={(e) => void openDocument(e.row?.data as AccountMovement)}
              />
            </Column>

            <Summary recalculateWhileEditing={false}>
              <TotalItem
                column="debit"
                summaryType="sum"
                valueFormat="#,##0.00"
                displayFormat="{0}"
              />
              <TotalItem
                column="credit"
                summaryType="sum"
                valueFormat="#,##0.00"
                displayFormat="{0}"
              />
              <TotalItem
                column="balance"
                summaryType="sum"
                valueFormat="#,##0.00"
                displayFormat="{0}"
              />
              <TotalItem
                column="debitLc"
                summaryType="sum"
                valueFormat="#,##0.00"
                displayFormat="{0}"
              />
              <TotalItem
                column="creditLc"
                summaryType="sum"
                valueFormat="#,##0.00"
                displayFormat="{0}"
              />
              <TotalItem
                column="qty"
                summaryType="sum"
                valueFormat="#,##0.####"
                displayFormat="{0}"
              />
            </Summary>
          </DataGrid>
        )}
      </div>
    </div>
  );
}
