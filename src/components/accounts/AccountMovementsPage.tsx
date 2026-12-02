import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { CheckBox } from 'devextreme-react/check-box';
import DateBox from 'devextreme-react/date-box';
import TextBox from 'devextreme-react/text-box';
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
  const [includeChildren, setIncludeChildren] = useState(false);
  const [from, setFrom] = useState<Date | null>(null);
  const [to, setTo] = useState<Date | null>(null);
  /** Server-side text filter (note / ref / doc / trans) — same `q` as statement PDF. */
  const [q, setQ] = useState('');
  const [qDraft, setQDraft] = useState('');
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
        from: toYmd(from),
        to: toYmd(to),
        q: q.trim() || null,
        skip: 0,
        take: FULL_TAKE,
        sortField: 'entryDate',
        sortOrder: 'asc',
      });
      if (seq !== loadSeq.current) return;
      if (res.totalCount > FULL_TAKE) {
        toast.warning(
          `Loaded ${FULL_TAKE.toLocaleString()} of ${res.totalCount.toLocaleString()} lines — narrow the date range`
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
        // Subsequent reloads: refresh without swapping dataSource (keeps search focus/state).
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
  }, [accountId, includeChildren, from, to, q]);

  useEffect(() => {
    if (includeSeededRef.current || !prefsReady) return;
    includeSeededRef.current = true;
    setIncludeChildren(Boolean(prefs.statement_include_children));
  }, [prefsReady, prefs.statement_include_children]);

  useEffect(() => {
    const debounceMs = from || to || q ? 200 : 0;
    const t = window.setTimeout(() => {
      void loadAll();
    }, debounceMs);
    return () => window.clearTimeout(t);
  }, [loadAll, from, to, q]);

  const generatePdf = useCallback(async () => {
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
      // Align PDF with the committed filter-bar value (Enter / blur), not only draft keystrokes.
      const textQ = (q.trim() || qDraft.trim() || null) as string | null;
      if (textQ && textQ !== q.trim()) {
        setQ(textQ);
        setQDraft(textQ);
      }
      const { blob, filename } = await apiService.downloadAccountStatementPdf(accountId, {
        from: toYmd(from),
        to: toYmd(to),
        includeChildren,
        q: textQ,
      });
      const safeCode = String(account?.code || accountCode || 'account').replace(/[^\w.-]+/g, '_');
      const fallbackName = `account-statement-${safeCode}-${toYmd(new Date()) || 'export'}.pdf`;
      const useName =
        filename && !filename.includes(accountId) ? filename : fallbackName;
      downloadBlob(blob, useName);
      toast.success(`Statement PDF ready — ${account?.code || accountCode || 'account'}`);
    } catch (e: any) {
      toast.error(e.message || 'Failed to generate statement');
    } finally {
      setPdfBusy(false);
    }
  }, [
    canStatement,
    accountId,
    from,
    to,
    includeChildren,
    q,
    qDraft,
    account?.code,
    accountCode,
  ]);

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
      hint: 'Download account statement PDF with current filters',
      disabled: !canStatement || pdfBusy || loading,
      onClick: () => void generatePdf(),
    }),
    [canStatement, pdfBusy, loading, generatePdf]
  );

  const titleCode = account?.code || accountCode || '';
  const titleName = account?.name || accountName || '';
  const isHeader = Boolean(account?.isHeader);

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

        <div className="flex flex-wrap items-center gap-2">
          <DateBox
            value={from}
            onValueChanged={(e) => setFrom(e.value ? new Date(e.value as Date) : null)}
            type="date"
            displayFormat={dateFmt}
            placeholder="From"
            width={128}
            showClearButton
            stylingMode="outlined"
            disabled={pdfBusy}
          />
          <span className="text-xs text-slate-400">→</span>
          <DateBox
            value={to}
            onValueChanged={(e) => setTo(e.value ? new Date(e.value as Date) : null)}
            type="date"
            displayFormat={dateFmt}
            placeholder="To"
            width={128}
            showClearButton
            stylingMode="outlined"
            disabled={pdfBusy}
          />
          <TextBox
            value={qDraft}
            onValueChanged={(e) => {
              const next = String(e.value ?? '');
              setQDraft(next);
              // Clear immediately so grid / PDF stay aligned when user hits X.
              if (!next.trim() && q) setQ('');
            }}
            onEnterKey={() => setQ(qDraft.trim())}
            onFocusOut={() => {
              const next = qDraft.trim();
              if (next !== q) setQ(next);
            }}
            placeholder="Text: note / ref / doc"
            width={200}
            showClearButton
            stylingMode="outlined"
            disabled={pdfBusy}
          />
          <CheckBox
            text={isHeader ? 'Include child accounts' : 'Include sub-accounts'}
            value={includeChildren}
            onValueChanged={(e) => setIncludeChildren(Boolean(e.value))}
            disabled={pdfBusy}
          />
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
            // Fully client-side — search / filter row / sort stay focused on the loaded set.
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
              searchPlaceholder="Search trans no, note, user…"
              stateStoringProps={stateStoringProps}
            />
            <Toolbar>
              <GridItem name="searchPanel" />
              <GridItem name="exportButton" />
              <GridItem name="columnChooserButton" />
              <GridItem widget="dxButton" location="after" options={saveToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={resetToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={refreshToolbarOptions} />
              {canStatement ? (
                <GridItem widget="dxButton" location="after" options={pdfToolbarOptions} />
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
