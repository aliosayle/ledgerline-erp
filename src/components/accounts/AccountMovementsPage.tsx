import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import DataGrid, {
  Column,
  LoadPanel,
  Toolbar,
  Item as GridItem,
} from 'devextreme-react/data-grid';
import type { DataGridRef } from 'devextreme-react/data-grid';
import CustomStore from 'devextreme/data/custom_store';
import DataSource from 'devextreme/data/data_source';
import { CheckBox } from 'devextreme-react/check-box';
import DateBox from 'devextreme-react/date-box';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import type { Account, AccountMovementSummary } from '../../types';
import {
  ErpGridChrome,
  erpGridProps,
  onErpGridExporting,
  useErpGridLayout,
} from '../../lib/erpDataGrid';

const STORAGE_KEY = 'ledgerline-account-movements-grid-v1';
const FORCE_VISIBLE = ['entryDate', 'debit', 'credit'];

function money(v: number | null | undefined) {
  if (v == null || Number.isNaN(Number(v))) return '';
  return Number(v).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** Local calendar date → YYYY-MM-DD (avoid UTC shift from toISOString). */
function toYmd(d: Date | null): string | null {
  if (!d || Number.isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function AccountMovementsPage({
  accountId,
  accountCode,
  accountName,
}: {
  accountId: string;
  accountCode?: string;
  accountName?: string;
}) {
  const [account, setAccount] = useState<Pick<Account, 'code' | 'name' | 'isHeader'> | null>(
    accountCode || accountName
      ? { code: accountCode || '', name: accountName || '', isHeader: false }
      : null
  );
  const [includeChildren, setIncludeChildren] = useState(false);
  const [from, setFrom] = useState<Date | null>(null);
  const [to, setTo] = useState<Date | null>(null);
  const [summary, setSummary] = useState<AccountMovementSummary | null>(null);
  const gridRef = useRef<DataGridRef>(null);
  const filtersRef = useRef({ includeChildren, from, to });
  filtersRef.current = { includeChildren, from, to };
  // Defer React updates out of CustomStore.load so DX can clear its loadPanel.
  const pendingMetaRef = useRef<{
    summary: AccountMovementSummary;
    account?: Pick<Account, 'code' | 'name' | 'isHeader'> | null;
  } | null>(null);
  const skipFilterReloadRef = useRef(true);

  const {
    layoutReady,
    stateStoringProps,
    saveToolbarOptions,
    resetToolbarOptions,
  } = useErpGridLayout(STORAGE_KEY, gridRef, false, { forceVisibleFields: FORCE_VISIBLE });

  const dataSource = useMemo(() => {
    const store = new CustomStore({
      key: 'id',
      load: async (loadOptions) => {
        const f = filtersRef.current;
        const sort = Array.isArray(loadOptions.sort) ? loadOptions.sort[0] : null;
        const sortField = sort?.selector ? String(sort.selector) : 'entryDate';
        const sortOrder = sort?.desc ? 'desc' : 'asc';
        const res = await apiService.getAccountMovements(accountId, {
          includeChildren: f.includeChildren,
          from: toYmd(f.from),
          to: toYmd(f.to),
          q: loadOptions.searchValue ? String(loadOptions.searchValue) : null,
          skip: Number(loadOptions.skip) || 0,
          take: Number(loadOptions.take) || 100,
          sortField,
          sortOrder,
        });
        pendingMetaRef.current = {
          summary: res.summary,
          account: res.account
            ? {
                code: res.account.code,
                name: res.account.name,
                isHeader: Boolean(res.account.isHeader),
              }
            : null,
        };
        // Shape DX expects for remote paging — do not setState here.
        return {
          data: res.rows,
          totalCount: res.totalCount,
        };
      },
      errorHandler: (err) => {
        const msg = err instanceof Error ? err.message : 'Failed to load movements';
        toast.error(msg);
      },
    });

    return new DataSource({
      store,
      paginate: true,
      pageSize: 100,
    });
  }, [accountId]);

  const reload = useCallback(() => {
    const ds = gridRef.current?.instance()?.getDataSource?.();
    if (ds) {
      void ds.reload();
      return;
    }
    gridRef.current?.instance()?.refresh();
  }, []);

  // Filter changes only — never on initial mount (grid already loads once).
  useEffect(() => {
    if (skipFilterReloadRef.current) {
      skipFilterReloadRef.current = false;
      return;
    }
    const t = window.setTimeout(() => reload(), 150);
    return () => window.clearTimeout(t);
  }, [includeChildren, from, to, reload]);

  const applyPendingMeta = useCallback(() => {
    const pending = pendingMetaRef.current;
    if (!pending) return;
    pendingMetaRef.current = null;
    setSummary(pending.summary);
    if (pending.account) setAccount(pending.account);
  }, []);

  const titleCode = account?.code || accountCode || '';
  const titleName = account?.name || accountName || '';
  const isHeader = Boolean(account?.isHeader);

  if (!layoutReady) {
    return <div className="h-full erp-grid-host" />;
  }

  return (
    <div className="h-full erp-grid-host flex flex-col">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-slate-200/80 bg-gradient-to-r from-slate-50 to-teal-50/40 px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="truncate text-[15px] font-semibold tracking-tight text-slate-800">
            <span className="tabular-nums text-teal-800">{titleCode}</span>
            {titleName ? (
              <span className="font-normal text-slate-600"> — {titleName}</span>
            ) : null}
          </div>
          <div className="mt-0.5 text-xs text-slate-500">
            Ledger movements
            {summary ? (
              <>
                {' '}
                · <span className="tabular-nums">{summary.count.toLocaleString()}</span> lines
              </>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <DateBox
            value={from}
            onValueChanged={(e) => setFrom(e.value ? new Date(e.value as Date) : null)}
            type="date"
            displayFormat="yyyy-MM-dd"
            placeholder="From"
            width={128}
            showClearButton
            stylingMode="outlined"
          />
          <span className="text-xs text-slate-400">→</span>
          <DateBox
            value={to}
            onValueChanged={(e) => setTo(e.value ? new Date(e.value as Date) : null)}
            type="date"
            displayFormat="yyyy-MM-dd"
            placeholder="To"
            width={128}
            showClearButton
            stylingMode="outlined"
          />
          {(isHeader || includeChildren) && (
            <CheckBox
              text="Include sub-accounts"
              value={includeChildren}
              onValueChanged={(e) => setIncludeChildren(Boolean(e.value))}
            />
          )}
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
            <strong className="text-teal-900">{summary ? money(summary.balance) : '—'}</strong>
          </span>
          <span className="text-slate-500">
            LC {summary ? money(summary.balanceLc) : '—'}
          </span>
        </div>
      </div>

      <div className="min-h-0 flex-1">
        <DataGrid
          ref={gridRef}
          {...erpGridProps}
          dataSource={dataSource}
          // No remote summary — page totals come from API header (avoids stuck loadPanel).
          remoteOperations={{ paging: true, sorting: true, filtering: false, summary: false }}
          height="100%"
          repaintChangesOnly
          onExporting={(e) =>
            void onErpGridExporting(e, `account-${titleCode || 'movements'}-ledger`)
          }
          onContentReady={() => {
            applyPendingMeta();
            // Belt-and-suspenders: force-hide load panel if DX left it up.
            try {
              const grid = gridRef.current?.instance();
              grid?.option('loadPanel.enabled', true);
              const el = grid?.element?.();
              el?.querySelectorAll?.('.dx-loadpanel, .dx-overlay-wrapper.dx-loadpanel-wrapper')?.forEach(
                (node) => {
                  const host = node as HTMLElement;
                  if (host.style) host.style.display = 'none';
                  host.classList?.add('dx-state-invisible');
                }
              );
            } catch {
              /* ignore */
            }
          }}
          onDataErrorOccurred={(e) => {
            toast.error(e.error?.message || 'Movements load failed');
          }}
        >
          <LoadPanel
            enabled
            showIndicator
            showPane
            shading={false}
            text="Loading movements…"
          />
          <ErpGridChrome
            storageKey={STORAGE_KEY}
            defaultPageSize={100}
            pageSizes={[50, 100, 200, 500]}
            searchPlaceholder="Search trans no, note, user…"
            stateStoringProps={stateStoringProps}
          />
          <Toolbar>
            <GridItem name="searchPanel" />
            <GridItem name="exportButton" />
            <GridItem name="columnChooserButton" />
            <GridItem widget="dxButton" location="after" options={saveToolbarOptions} />
            <GridItem widget="dxButton" location="after" options={resetToolbarOptions} />
            <GridItem
              widget="dxButton"
              location="after"
              options={{ icon: 'refresh', hint: 'Refresh', onClick: () => reload() }}
            />
          </Toolbar>

          <Column
            dataField="entryDate"
            caption="Date"
            dataType="date"
            format="yyyy-MM-dd"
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
          {/* Internal keys — never chooser/export */}
          <Column
            dataField="id"
            visible={false}
            showInColumnChooser={false}
            allowExporting={false}
            allowSearch={false}
          />
        </DataGrid>
      </div>
    </div>
  );
}
