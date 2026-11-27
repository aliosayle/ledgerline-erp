import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import DataGrid, {
  Column,
  LoadPanel,
  Toolbar,
  Item as GridItem,
} from 'devextreme-react/data-grid';
import type { DataGridRef } from 'devextreme-react/data-grid';
import CustomStore from 'devextreme/data/custom_store';
import DateBox from 'devextreme-react/date-box';
import SelectBox from 'devextreme-react/select-box';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import { useTabs } from '../../contexts/TabContext';
import { useTabWeight } from '../../contexts/TabPanelContext';
import {
  ErpGridChrome,
  erpGridProps,
  onErpGridExporting,
  useErpGridLayout,
} from '../../lib/erpDataGrid';
import {
  journalDocumentComponent,
  journalDocumentTabMeta,
} from '../../lib/openJournalDocument';

const STORAGE_KEY = 'ledgerline-journals-list-grid-v1';
const FORCE_VISIBLE = ['entryDate', 'transNo', 'accountCode', 'accountName', 'net'];

function toYmd(d: Date | null): string | null {
  if (!d || Number.isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function daysAgo(n: number) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - n);
  return d;
}

function parseDxSort(loadOptions: any): string {
  const sort = loadOptions?.sort;
  if (Array.isArray(sort) && sort.length) {
    const s = sort[0];
    const field = s?.selector || s;
    const desc = s?.desc ? 'desc' : 'asc';
    if (typeof field === 'string' && field) return `${field}:${desc}`;
  }
  return 'entryDate:desc';
}

export function JournalsListPage() {
  const { addTab } = useTabs();
  const [from, setFrom] = useState<Date | null>(() => daysAgo(30));
  const [to, setTo] = useState<Date | null>(() => new Date());
  const [docType, setDocType] = useState<number | null>(null);
  const [types, setTypes] = useState<{ docType: number; label: string; count: number }[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [opening, setOpening] = useState(false);
  const gridRef = useRef<DataGridRef>(null);
  const filtersRef = useRef({ from, to, docType });
  filtersRef.current = { from, to, docType };

  useTabWeight(totalCount >= 5000 ? 'heavy' : 'light');

  const {
    layoutReady,
    stateStoringProps,
    saveToolbarOptions,
    resetToolbarOptions,
  } = useErpGridLayout(STORAGE_KEY, gridRef, false, { forceVisibleFields: FORCE_VISIBLE });

  useEffect(() => {
    void apiService
      .getJournalLedgerTypes()
      .then((r) => setTypes(r.data || []))
      .catch(() => setTypes([]));
  }, []);

  const store = useMemo(
    () =>
      new CustomStore({
        key: 'id',
        load: async (loadOptions) => {
          const f = filtersRef.current;
          const skip = Number(loadOptions.skip) || 0;
          const take = Math.min(Number(loadOptions.take) || 100, 5000);
          const q = String(loadOptions.searchValue ?? '').trim();
          const res = await apiService.getJournalLedger({
            from: toYmd(f.from),
            to: toYmd(f.to),
            docType: f.docType,
            q: q || null,
            skip,
            take,
            sort: parseDxSort(loadOptions),
          });
          setTotalCount(res.totalCount || 0);
          return {
            data: res.rows || [],
            totalCount: res.totalCount || 0,
          };
        },
      }),
    []
  );

  const reload = useCallback(() => {
    try {
      gridRef.current?.instance()?.refresh?.();
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    if (!layoutReady) return;
    reload();
  }, [from, to, docType, layoutReady, reload]);

  const openDetails = useCallback(
    async (row: any) => {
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
        toast.error(e.message || 'Could not open details');
      } finally {
        setOpening(false);
      }
    },
    [addTab, opening]
  );

  const typeItems = useMemo(
    () => [
      { docType: null as number | null, label: 'All types', count: 0 },
      ...types.map((t) => ({
        docType: t.docType as number | null,
        label: `${t.label} (${t.count.toLocaleString()})`,
        count: t.count,
      })),
    ],
    [types]
  );

  if (!layoutReady) {
    return <div className="h-full erp-grid-host" />;
  }

  return (
    <div className="flex h-full min-h-0 flex-col erp-grid-host">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-2 py-1.5">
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
        <SelectBox
          dataSource={typeItems}
          value={docType}
          valueExpr="docType"
          displayExpr="label"
          width={220}
          stylingMode="outlined"
          placeholder="Type"
          showClearButton
          onValueChanged={(e) =>
            setDocType(e.value == null || e.value === '' ? null : Number(e.value))
          }
        />
        <span className="ml-auto text-xs tabular-nums text-slate-500">
          {totalCount.toLocaleString()} lines
          {opening ? ' · opening…' : ''}
        </span>
      </div>

      <div className="min-h-0 flex-1">
        <DataGrid
          ref={gridRef}
          {...erpGridProps}
          dataSource={store}
          remoteOperations={{ paging: true, sorting: true, filtering: false }}
          height="100%"
          focusedRowEnabled
          onExporting={(e) => void onErpGridExporting(e, 'journals-list')}
          onRowDblClick={(e) => void openDetails(e.data)}
          onKeyDown={(e) => {
            if (e.event?.key === 'Enter') {
              const keys = e.component.getSelectedRowKeys?.() || [];
              const focused = e.component.option('focusedRowKey');
              const key = focused ?? keys[0];
              if (key == null) return;
              const rowIndex = e.component.getRowIndexByKey(key);
              const row = e.component.getVisibleRows?.()?.[rowIndex]?.data;
              if (row) void openDetails(row);
            }
          }}
        >
          <LoadPanel enabled showIndicator showPane shading={false} text="Loading journals…" />
          <ErpGridChrome
            storageKey={STORAGE_KEY}
            defaultPageSize={100}
            pageSizes={[50, 100, 200, 500]}
            searchPlaceholder="Search no, account, note, user…"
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
            width={100}
            sortOrder="desc"
            allowHiding={false}
          />
          <Column
            dataField="valueDate"
            caption="Due"
            dataType="date"
            format="yyyy-MM-dd"
            width={100}
          />
          <Column dataField="transNo" caption="No" width={120} allowHiding={false} />
          <Column dataField="refNo" caption="Rel" width={90} />
          <Column dataField="accountCode" caption="Acc#" width={100} allowHiding={false} />
          <Column dataField="accountName" caption="Name" minWidth={160} allowHiding={false} />
          <Column dataField="currencyCode" caption="Curr" width={64} />
          <Column
            dataField="net"
            caption="Net"
            dataType="number"
            format="#,##0.00"
            width={110}
            allowHiding={false}
          />
          <Column
            dataField="netLc"
            caption="Net LC"
            dataType="number"
            format="#,##0.00"
            width={110}
          />
          <Column dataField="docTypeLabel" caption="Type" width={120} />
          <Column dataField="departmentName" caption="Depart" width={110} />
          <Column dataField="contactName" caption="Contact" width={110} />
          <Column dataField="jobName" caption="Job" width={110} />
          <Column dataField="note" caption="Note" minWidth={140} />
          <Column dataField="isClosing" caption="Closing" dataType="boolean" width={80} />
          <Column dataField="postedBy" caption="User" width={100} />
          <Column dataField="transactionType" caption="All/NOM" width={80} />
          <Column dataField="autoNo" caption="Auto" width={80} visible={false} />
          <Column dataField="journalId" caption="Journal" width={100} visible={false} />
          <Column dataField="debit" caption="Debit" dataType="number" format="#,##0.00" visible={false} />
          <Column dataField="credit" caption="Credit" dataType="number" format="#,##0.00" visible={false} />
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
