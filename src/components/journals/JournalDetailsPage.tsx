import { useCallback, useEffect, useRef, useState } from 'react';
import DataGrid, {
  Column,
  Summary,
  TotalItem,
  Toolbar,
  Item as GridItem,
} from 'devextreme-react/data-grid';
import type { DataGridRef } from 'devextreme-react/data-grid';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import {
  ErpGridChrome,
  erpGridProps,
  onErpGridExporting,
  useErpGridLayout,
} from '../../lib/erpDataGrid';
import { ErpPageSearchBar, useErpGridPageSearch } from '../../lib/erpGridPageSearch';

const STORAGE_KEY = 'ledgerline-journal-details-grid-v1';

function money(v: number | null | undefined) {
  if (v == null || Number.isNaN(Number(v))) return '';
  return Number(v).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** Read-only journal lines when no ATLAS document header exists. */
export function JournalDetailsPage({
  journalId,
  transNo,
}: {
  journalId: string;
  transNo?: string | null;
}) {
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [printing, setPrinting] = useState(false);
  const gridRef = useRef<DataGridRef>(null);
  const {
    layoutReady,
    stateStoringProps,
    saveToolbarOptions,
    resetToolbarOptions,
  } = useErpGridLayout(STORAGE_KEY, gridRef, false);
  const pageSearch = useErpGridPageSearch(gridRef);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiService.getJournalLedgerById(journalId);
      setRows(res.rows || []);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load journal lines');
    } finally {
      setLoading(false);
    }
  }, [journalId]);

  useEffect(() => {
    void load();
  }, [load]);

  const printPdf = useCallback(async () => {
    if (!journalId) return;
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
  }, [journalId]);

  const head = rows[0];
  const debit = rows.reduce((s, r) => s + Number(r.debit || 0), 0);
  const credit = rows.reduce((s, r) => s + Number(r.credit || 0), 0);

  if (!layoutReady) {
    return <div className="h-full erp-grid-host" />;
  }

  return (
    <div className="flex h-full min-h-0 flex-col erp-grid-host">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-slate-200 px-3 py-1.5 text-xs text-slate-600">
        <span>
          Journal <strong className="tabular-nums text-slate-900">{journalId}</strong>
        </span>
        {(transNo || head?.transNo) && (
          <span>
            No <strong className="tabular-nums text-slate-900">{transNo || head?.transNo}</strong>
          </span>
        )}
        {head?.docTypeLabel && <span>{head.docTypeLabel}</span>}
        {head?.entryDate && (
          <span>
            Date{' '}
            <strong className="tabular-nums text-slate-900">
              {String(head.entryDate).slice(0, 10)}
            </strong>
          </span>
        )}
        <span>
          Debit <strong className="tabular-nums text-slate-900">{money(debit)}</strong>
        </span>
        <span>
          Credit <strong className="tabular-nums text-slate-900">{money(credit)}</strong>
        </span>
        {loading ? <span className="text-slate-400">loading…</span> : null}
      </div>
      <ErpPageSearchBar api={pageSearch} placeholder="Search lines…" />
      <div className="min-h-0 flex-1">
        <DataGrid
          ref={gridRef}
          {...erpGridProps}
          dataSource={rows}
          keyExpr="id"
          height="100%"
          onExporting={(e) => void onErpGridExporting(e, `journal-${journalId}`)}
          onContentReady={() => pageSearch.onGridContentReady()}
        >
          <ErpGridChrome
            storageKey={STORAGE_KEY}
            defaultPageSize={100}
            pageSizes={[50, 100, 200]}
            searchPlaceholder="Search lines…"
            searchPanelVisible={false}
            stateStoringProps={stateStoringProps}
          />
          <Toolbar>
            <GridItem name="exportButton" />
            <GridItem name="columnChooserButton" />
            <GridItem widget="dxButton" location="after" options={saveToolbarOptions} />
            <GridItem widget="dxButton" location="after" options={resetToolbarOptions} />
            <GridItem
              widget="dxButton"
              location="after"
              options={{ icon: 'refresh', hint: 'Refresh', onClick: () => void load() }}
            />
            <GridItem
              widget="dxButton"
              location="after"
              options={{
                text: printing ? 'PDF…' : 'Print PDF',
                hint: 'Download journal entry PDF',
                disabled: printing,
                onClick: () => void printPdf(),
              }}
            />
          </Toolbar>
          <Column dataField="accountCode" caption="Acc#" width={110} />
          <Column dataField="accountName" caption="Name" minWidth={160} />
          <Column dataField="currencyCode" caption="Curr" width={64} />
          <Column dataField="debit" caption="Debit" dataType="number" format="#,##0.00" width={110} />
          <Column dataField="credit" caption="Credit" dataType="number" format="#,##0.00" width={110} />
          <Column dataField="debitLc" caption="Debit LC" dataType="number" format="#,##0.00" width={110} />
          <Column dataField="creditLc" caption="Credit LC" dataType="number" format="#,##0.00" width={110} />
          <Column dataField="note" caption="Note" minWidth={140} />
          <Column dataField="jobName" caption="Job" width={120} />
          <Column dataField="departmentName" caption="Depart" width={120} />
          <Column dataField="contactName" caption="Contact" width={120} />
          <Column dataField="postedBy" caption="User" width={100} />
          <Summary>
            <TotalItem column="debit" summaryType="sum" valueFormat="#,##0.00" />
            <TotalItem column="credit" summaryType="sum" valueFormat="#,##0.00" />
          </Summary>
        </DataGrid>
      </div>
    </div>
  );
}
