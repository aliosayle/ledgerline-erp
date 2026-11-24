import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import DataGrid, {
  Column,
  Summary,
  TotalItem,
  Toolbar,
  Item as GridItem,
} from 'devextreme-react/data-grid';
import type { DataGridRef } from 'devextreme-react/data-grid';
import CustomStore from 'devextreme/data/custom_store';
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

export function AccountMovementsPage({
  accountId,
  accountCode,
  accountName,
}: {
  accountId: string;
  accountCode?: string;
  accountName?: string;
}) {
  const [account, setAccount] = useState<Account | null>(null);
  const [includeChildren, setIncludeChildren] = useState(false);
  const [from, setFrom] = useState<Date | null>(null);
  const [to, setTo] = useState<Date | null>(null);
  const [summary, setSummary] = useState<AccountMovementSummary | null>(null);
  const gridRef = useRef<DataGridRef>(null);
  const {
    layoutReady,
    stateStoringProps,
    saveToolbarOptions,
    resetToolbarOptions,
  } = useErpGridLayout(STORAGE_KEY, gridRef, false, { forceVisibleFields: FORCE_VISIBLE });

  const filtersRef = useRef({ includeChildren, from, to });
  filtersRef.current = { includeChildren, from, to };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiService.getAccount(accountId);
        if (!cancelled) setAccount(res.data);
      } catch (e: any) {
        if (!cancelled) toast.error(e.message || 'Failed to load account');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  const store = useMemo(
    () =>
      new CustomStore({
        key: 'id',
        load: async (loadOptions) => {
          const f = filtersRef.current;
          const sort = Array.isArray(loadOptions.sort) ? loadOptions.sort[0] : null;
          const sortField = sort?.selector ? String(sort.selector) : 'entryDate';
          const sortOrder = sort?.desc ? 'desc' : 'asc';
          try {
            const res = await apiService.getAccountMovements(accountId, {
              includeChildren: f.includeChildren,
              from: f.from ? f.from.toISOString().slice(0, 10) : null,
              to: f.to ? f.to.toISOString().slice(0, 10) : null,
              q: loadOptions.searchValue ? String(loadOptions.searchValue) : null,
              skip: Number(loadOptions.skip) || 0,
              take: Number(loadOptions.take) || 100,
              sortField,
              sortOrder,
            });
            setSummary(res.summary);
            if (res.account) setAccount(res.account);
            return { data: res.rows, totalCount: res.totalCount };
          } catch (e: any) {
            toast.error(e.message || 'Failed to load movements');
            throw e;
          }
        },
      }),
    [accountId]
  );

  const reload = useCallback(() => {
    gridRef.current?.instance()?.refresh();
  }, []);

  useEffect(() => {
    reload();
  }, [includeChildren, from, to, reload]);

  const titleCode = account?.code || accountCode || '';
  const titleName = account?.name || accountName || '';
  const isHeader = Boolean(account?.isHeader);

  if (!layoutReady) {
    return <div className="h-full erp-grid-host" />;
  }

  return (
    <div className="h-full erp-grid-host flex flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 bg-slate-50/80 px-3 py-2 text-sm">
        <div className="min-w-0 flex-1">
          <div className="font-semibold text-slate-800 truncate">
            {titleCode}
            {titleName ? <span className="font-normal text-slate-600"> — {titleName}</span> : null}
          </div>
          <div className="text-xs text-slate-500">
            Account movements (Minerva ledger)
            {summary ? ` · ${summary.count.toLocaleString()} lines` : ''}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DateBox
            value={from}
            onValueChanged={(e) => setFrom(e.value ? new Date(e.value) : null)}
            type="date"
            placeholder="From"
            width={130}
            showClearButton
          />
          <DateBox
            value={to}
            onValueChanged={(e) => setTo(e.value ? new Date(e.value) : null)}
            type="date"
            placeholder="To"
            width={130}
            showClearButton
          />
          {isHeader && (
            <CheckBox
              text="Include sub-accounts"
              value={includeChildren}
              onValueChanged={(e) => setIncludeChildren(Boolean(e.value))}
            />
          )}
        </div>
        {summary && (
          <div className="flex flex-wrap gap-3 text-xs tabular-nums text-slate-700">
            <span>
              Debit <strong>{money(summary.debit)}</strong>
            </span>
            <span>
              Credit <strong>{money(summary.credit)}</strong>
            </span>
            <span>
              Balance <strong>{money(summary.balance)}</strong>
            </span>
            <span className="text-slate-500">
              LC bal {money(summary.balanceLc)}
            </span>
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1">
        <DataGrid
          ref={gridRef}
          {...erpGridProps}
          dataSource={store}
          remoteOperations={{ paging: true, sorting: true, filtering: false }}
          height="100%"
          onExporting={(e) =>
            void onErpGridExporting(e, `account-${titleCode || accountId}-movements`)
          }
        >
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
          <Column dataField="accountCode" caption="Account" width={110} visible={includeChildren} />
          <Column dataField="note" caption="Narration" />
          <Column dataField="currencyCode" caption="CCY" width={70} />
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
          <Column dataField="contactId" caption="Contact id" visible={false} showInColumnChooser={false} />
          <Column dataField="isClosing" caption="Closing" dataType="boolean" width={80} visible={false} />
          <Column dataField="serverAt" caption="Server time" dataType="datetime" visible={false} />
          <Column dataField="id" visible={false} showInColumnChooser={false} allowExporting={false} />

          <Summary>
            <TotalItem column="debit" summaryType="sum" valueFormat="#,##0.00" displayFormat="{0}" />
            <TotalItem column="credit" summaryType="sum" valueFormat="#,##0.00" displayFormat="{0}" />
          </Summary>
        </DataGrid>
      </div>
    </div>
  );
}
