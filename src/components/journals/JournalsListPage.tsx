import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import DataGrid, {
  Column,
  LoadPanel,
  Toolbar,
  Item as GridItem,
} from 'devextreme-react/data-grid';
import type { DataGridRef } from 'devextreme-react/data-grid';
import ArrayStore from 'devextreme/data/array_store';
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
import { ErpPageSearchBar, useErpGridPageSearch } from '../../lib/erpGridPageSearch';
import {
  journalDocumentComponent,
  journalDocumentTabMeta,
} from '../../lib/openJournalDocument';
import { useUserPreferences } from '../../contexts/UserPreferencesContext';
import { useAuth } from '../../contexts/AuthContext';
import { JournalDetailsPage } from './JournalDetailsPage';

const STORAGE_KEY = 'ledgerline-journals-list-grid-v2';
const FORCE_VISIBLE = ['entryDate', 'transNo', 'accountCode', 'accountName', 'net'];
/** take=0 → API returns the full filtered window (no artificial 250k cap). */
const FULL_TAKE = 0;
const HEAVY_ROWS = 5_000;

/**
 * In-place replace for ArrayStore's backing array.
 * Never `splice(0, n, ...rows)` — spreading ≥~100k rows throws
 * "too many function arguments" / Maximum call stack size exceeded.
 */
function replaceArrayContents(target: any[], next: any[]) {
  const n = next.length;
  for (let i = 0; i < n; i++) target[i] = next[i];
  target.length = n;
}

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

export function JournalsListPage() {
  const { prefs } = useUserPreferences();
  const dateFmt = prefs.date_display_format;
  const { addTab } = useTabs();
  const { hasAnyPermission } = useAuth();
  /** Edit/update → open ATLAS JE form (editable, reverse+repost if posted). Else view-only. */
  const canEditJournal = hasAnyPermission(['journals:edit'] as any);
  const [from, setFrom] = useState<Date | null>(() => daysAgo(30));
  const [to, setTo] = useState<Date | null>(() => new Date());
  const [docType, setDocType] = useState<number | null>(null);
  const [types, setTypes] = useState<{ docType: number; label: string; count: number }[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [gridSeeded, setGridSeeded] = useState(false);
  const [opening, setOpening] = useState(false);
  const [printing, setPrinting] = useState(false);
  const gridRef = useRef<DataGridRef>(null);
  const loadSeq = useRef(0);
  const seededRef = useRef(false);

  const storeDataRef = useRef<any[]>([]);
  const storeRef = useRef<ArrayStore | null>(null);
  if (!storeRef.current) {
    storeRef.current = new ArrayStore({
      key: 'id',
      data: storeDataRef.current,
    });
  }
  const dataSource = useMemo(() => storeRef.current!, []);

  useTabWeight(totalCount >= HEAVY_ROWS ? 'heavy' : 'light');

  const {
    layoutReady,
    stateStoringProps,
    saveToolbarOptions,
    resetToolbarOptions,
  } = useErpGridLayout(STORAGE_KEY, gridRef, false, { forceVisibleFields: FORCE_VISIBLE });
  const pageSearch = useErpGridPageSearch(gridRef);

  useEffect(() => {
    void apiService
      .getJournalLedgerTypes()
      .then((r) => setTypes(r.data || []))
      .catch(() => setTypes([]));
  }, []);

  const loadAll = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoading(true);
    const t0 = performance.now();
    try {
      const res = await apiService.getJournalLedger({
        from: toYmd(from),
        to: toYmd(to),
        docType,
        q: null,
        skip: 0,
        take: FULL_TAKE,
        sort: 'entryDate:desc',
      });
      if (seq !== loadSeq.current) return;
      const rows = res.rows || [];
      replaceArrayContents(storeDataRef.current, rows);
      setTotalCount(res.totalCount || rows.length);
      const ms = Math.round(performance.now() - t0);
      if (rows.length >= 10_000) {
        console.info(`[journals] loaded ${rows.length.toLocaleString()} lines in ${ms}ms`);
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
      toast.error(e.message || 'Failed to load journals');
      storeDataRef.current.length = 0;
      setTotalCount(0);
      seededRef.current = true;
      setGridSeeded(true);
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [from, to, docType]);

  useEffect(() => {
    if (!layoutReady) return;
    const t = window.setTimeout(() => {
      void loadAll();
    }, 50);
    return () => window.clearTimeout(t);
  }, [layoutReady, loadAll]);

  const printFocused = useCallback(async () => {
    const grid = gridRef.current?.instance?.();
    if (!grid) return;
    const focused = grid.option('focusedRowKey');
    const keys = grid.getSelectedRowKeys?.() || [];
    const key = focused ?? keys[0];
    if (key == null) {
      toast.message('Select a journal line to print');
      return;
    }
    const rowIndex = grid.getRowIndexByKey(key);
    const row = grid.getVisibleRows?.()?.[rowIndex]?.data;
    const journalId = row?.journalId;
    if (!journalId) {
      toast.message('No journal id on this row');
      return;
    }
    setPrinting(true);
    try {
      const { blob, filename } = await apiService.downloadJournalPrintPdf(String(journalId));
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      toast.success('Journal PDF downloaded');
    } catch (e: any) {
      toast.error(e?.message || 'Print failed');
    } finally {
      setPrinting(false);
    }
  }, []);

  const openDetails = useCallback(
    async (row: any) => {
      if (!row?.journalId || opening) return;
      setOpening(true);
      try {
        const fallback = {
          journalId: String(row.journalId),
          transNo: row.transNo || null,
        };
        // No edit permission → always ledger view-only (even if an ATLAS header exists).
        if (!canEditJournal) {
          const meta = journalDocumentTabMeta(null, fallback);
          addTab({
            title: `${meta.title} · View only`,
            path: meta.path,
            component: (
              <JournalDetailsPage journalId={fallback.journalId} transNo={fallback.transNo} />
            ),
            closable: true,
          });
          return;
        }
        const res = await apiService.resolveJournalDocument({
          journalId: String(row.journalId),
          transNo: row.transNo || null,
          docType: row.docType ?? null,
        });
        const doc = res.data || null;
        const meta = journalDocumentTabMeta(doc, fallback);
        addTab({
          title: meta.title,
          path: meta.path,
          component: journalDocumentComponent(doc, fallback),
          closable: true,
        });
      } catch (e: any) {
        toast.error(e.message || 'Could not open details');
      } finally {
        setOpening(false);
      }
    },
    [addTab, opening, canEditJournal]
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

  const refreshToolbarOptions = useMemo(
    () => ({
      icon: 'refresh',
      hint: 'Reload journals',
      onClick: () => void loadAll(),
    }),
    [loadAll]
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
          displayFormat={dateFmt}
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
          displayFormat={dateFmt}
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
          {loading ? ' · loading…' : ''}
          {opening ? ' · opening…' : ''}
        </span>
      </div>

      <ErpPageSearchBar api={pageSearch} placeholder="Search no, account, note, user…" />

      <div className="min-h-0 flex-1">
        {!gridSeeded ? (
          <div className="flex h-full items-center justify-center text-sm text-slate-500">
            {loading ? 'Loading journals…' : 'No data'}
          </div>
        ) : (
          <DataGrid
            ref={gridRef}
            {...erpGridProps}
            dataSource={dataSource}
            remoteOperations={false}
            height="100%"
            focusedRowEnabled
            repaintChangesOnly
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
            onContentReady={() => pageSearch.onGridContentReady()}
          >
            <LoadPanel
              enabled={loading}
              showIndicator
              showPane
              shading={false}
              text="Loading journals…"
            />
            <ErpGridChrome
              storageKey={STORAGE_KEY}
              defaultPageSize={100}
              pageSizes={[50, 100, 200, 500, 1000]}
              searchPlaceholder="Search no, account, note, user…"
              searchPanelVisible={false}
              stateStoringProps={stateStoringProps}
            />
            <Toolbar>
              <GridItem name="exportButton" />
              <GridItem name="columnChooserButton" />
              <GridItem widget="dxButton" location="after" options={saveToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={resetToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={refreshToolbarOptions} />
              <GridItem
                widget="dxButton"
                location="after"
                options={{
                  text: printing ? 'PDF…' : 'Print PDF',
                  hint: 'Download PDF for the focused journal',
                  disabled: printing,
                  onClick: () => void printFocused(),
                }}
              />
            </Toolbar>

            <Column dataField="siteCode" caption="Site" width={80} />
            <Column
              dataField="entryDate"
              caption="Date"
              dataType="date"
              format={dateFmt}
              width={100}
              sortOrder="desc"
              allowHiding={false}
            />
            <Column
              dataField="valueDate"
              caption="Due"
              dataType="date"
              format={dateFmt}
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
              dataField="other"
              caption="OTHER"
              dataType="number"
              format="#,##0.00"
              width={100}
            />
            <Column
              dataField="netLc"
              caption="Net LC"
              dataType="number"
              format="#,##0.00"
              width={110}
            />
            <Column
              dataField="vatAmt"
              caption="Vat"
              dataType="number"
              format="#,##0.00"
              width={90}
            />
            <Column dataField="departmentName" caption="Depart" width={110} />
            <Column dataField="contactName" caption="Contact" width={110} />
            <Column dataField="jobName" caption="Job" width={110} />
            <Column dataField="note" caption="Note" minWidth={140} />
            <Column dataField="isPaid" caption="Paid" dataType="boolean" width={70} />
            <Column dataField="isClosing" caption="Closing" dataType="boolean" width={80} />
            <Column
              dataField="closingDate"
              caption="Closing Date"
              dataType="date"
              format={dateFmt}
              width={110}
            />
            <Column dataField="postedBy" caption="User" width={100} />
            <Column dataField="transactionType" caption="All/NOM" width={80} />
            <Column dataField="account2Name" caption="Name 2" minWidth={140} />
            <Column dataField="toSiteName" caption="To Site" width={110} />
            <Column dataField="docTypeLabel" caption="Type" width={120} />
            <Column dataField="account2Code" caption="Acc# 2" width={100} visible={false} />
            <Column dataField="otherCurrencyCode" caption="Curr 2" width={64} visible={false} />
            <Column dataField="autoNo" caption="Auto" width={80} visible={false} />
            <Column dataField="journalId" caption="Journal" width={100} visible={false} />
            <Column
              dataField="id"
              visible={false}
              showInColumnChooser={false}
              allowExporting={false}
              allowSearch={false}
            />
          </DataGrid>
        )}
      </div>
    </div>
  );
}
