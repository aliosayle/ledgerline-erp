import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import DataGrid, {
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
import { useTabWeight } from '../../contexts/TabPanelContext';
import { useAuth } from '../../contexts/AuthContext';
import { useUserPreferences } from '../../contexts/UserPreferencesContext';

const STORAGE_KEY = 'ledgerline-account-movements-grid-v1';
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

function withRunningBalance(rows: AccountMovement[]): AccountMovement[] {
  let bal = 0;
  return rows.map((r) => {
    bal = round4(bal + Number(r.debit || 0) - Number(r.credit || 0));
    return { ...r, balance: bal, amount: round4(Number(r.debit || 0) - Number(r.credit || 0)) };
  });
}

async function loadGridFilteredRows(
  gridRef: RefObject<DataGridRef | null>,
  allRows: AccountMovement[]
): Promise<{ rows: AccountMovement[]; hasFilter: boolean }> {
  const grid = gridRef.current?.instance?.();
  if (!grid) return { rows: allRows.slice(), hasFilter: false };
  let filter: unknown = null;
  try {
    filter = grid.getCombinedFilter?.(true) ?? null;
  } catch {
    filter = null;
  }
  if (!filter) return { rows: allRows.slice(), hasFilter: false };
  try {
    const store = grid.getDataSource()?.store?.();
    if (!store?.load) return { rows: allRows.slice(), hasFilter: true };
    const result = await store.load({ filter });
    const rows = Array.isArray(result)
      ? result
      : Array.isArray((result as { data?: AccountMovement[] })?.data)
        ? (result as { data: AccountMovement[] }).data
        : [];
    return { rows: rows as AccountMovement[], hasFilter: true };
  } catch {
    return { rows: allRows.slice(), hasFilter: true };
  }
}

export function AccountMovementsPage({
  accountId,
  accountCode,
  accountName,
  embedded = false,
}: {
  accountId: string;
  accountCode?: string;
  accountName?: string;
  /** When true, title is slim — parent Accounts page already shows the account tab. */
  embedded?: boolean;
}) {
  const { hasAnyPermission, isAdmin } = useAuth();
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
  /** From user Settings — no dedicated strip toggle on this page. */
  const [includeChildren, setIncludeChildren] = useState(false);
  const [rowCount, setRowCount] = useState(0);
  const [summary, setSummary] = useState<AccountMovementSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [gridSeeded, setGridSeeded] = useState(false);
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
  } = useErpGridLayout(STORAGE_KEY, gridRef, false, { forceVisibleFields: FORCE_VISIBLE });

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
      const next = withRunningBalance(res.rows || []);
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
  }, [accountId, includeChildren]);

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
          const { rows, hasFilter } = await loadGridFilteredRows(gridRef, storeDataRef.current);
          if (hasFilter) {
            if (!rows.length) {
              toast.message('No rows match the current grid filters');
              return;
            }
            ids = rows.map((r) => String(r.id)).filter(Boolean);
            filterNote = `Grid filters applied (${ids.length.toLocaleString()} lines)`;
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

  const refreshToolbarOptions = useMemo(
    () => ({
      icon: 'refresh',
      hint: 'Reload ledger',
      disabled: loading || pdfBusy,
      onClick: () => void loadAll(),
    }),
    [loadAll, loading, pdfBusy]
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
    <div className="h-full erp-grid-host flex flex-col">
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
            repaintChangesOnly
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

            <Column
              dataField="entryDate"
              caption="Date"
              dataType="date"
              format={dateFmt}
              width={110}
              sortOrder="asc"
              allowHiding={false}
            />
            <Column dataField="transNo" caption="Trans no" width={140} />
            <Column dataField="docTypeLabel" caption="Type" width={120} />
            <Column dataField="journalId" caption="Journal" width={100} visible={false} />
            <Column dataField="refNo" caption="Ref" width={90} visible={false} />
            <Column
              dataField="accountCode"
              caption="Account"
              width={110}
              visible={includeChildren}
            />
            <Column dataField="note" caption="Narration" minWidth={180} />
            <Column dataField="currencyCode" caption="CCY" width={64} />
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
            <Column dataField="postedBy" caption="Posted by" width={100} />
            <Column dataField="note2" caption="Note 2" visible={false} />
            <Column dataField="qty" caption="Qty" dataType="number" visible={false} />
            <Column dataField="autoNo" caption="Auto no" visible={false} />
            <Column dataField="jobId" caption="Job" visible={false} />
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
