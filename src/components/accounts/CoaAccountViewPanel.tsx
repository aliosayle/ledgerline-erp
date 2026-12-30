import { useEffect, useState } from 'react';
import DataGrid, { Column } from 'devextreme-react/data-grid';
import Chart, {
  ArgumentAxis,
  CommonSeriesSettings,
  Legend,
  Series,
  Tooltip,
  ValueAxis,
} from 'devextreme-react/chart';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import { ErpGridChrome, erpGridProps } from '../../lib/erpDataGrid';
import type { CoaViewId } from '../../lib/coaCategories';

type Props = {
  accountId: string;
  accountCode?: string;
  accountName?: string;
  view: CoaViewId;
};

function money(v: number | null | undefined) {
  if (v == null || Number.isNaN(Number(v))) return '';
  return Number(v).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function CoaAccountViewPanel({ accountId, accountCode, accountName, view }: Props) {
  const [rows, setRows] = useState<any[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void apiService
      .getCoaAccountView(accountId, view)
      .then((res) => {
        if (cancelled) return;
        setRows(res.rows || []);
        setTotalCount(Number(res.totalCount || 0));
        setTruncated(Boolean(res.truncated));
      })
      .catch((e: any) => {
        if (cancelled) return;
        setRows([]);
        setTotalCount(0);
        setTruncated(false);
        toast.error(e.message || 'Failed to load Chart of Accounts view');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [accountId, view]);

  const title = [accountCode, accountName].filter(Boolean).join(' · ');

  return (
    <div className="coa-account-view coa-minerva-stmt-grid">
      <div className="coa-account-view-note">
        {title ? `${title} — ` : ''}
        {loading ? 'Loading…' : `${totalCount.toLocaleString()} row${totalCount === 1 ? '' : 's'}`}
        {truncated ? ` (showing first ${rows.length.toLocaleString()})` : ''}
      </div>
      {view === 'graph' ? (
        <div className="coa-account-graph">
          <Chart dataSource={rows} height="100%">
            <CommonSeriesSettings argumentField="month" />
            <Series valueField="debit" name="Debit" type="bar" />
            <Series valueField="credit" name="Credit" type="bar" />
            <Series valueField="balance" name="Balance" type="line" />
            <ArgumentAxis />
            <ValueAxis />
            <Legend verticalAlignment="bottom" horizontalAlignment="center" />
            <Tooltip enabled customizeTooltip={(info) => ({ text: `${info.seriesName}: ${money(Number(info.value))}` })} />
          </Chart>
        </div>
      ) : (
        <DataGrid
          {...erpGridProps}
          dataSource={rows}
          keyExpr="id"
          height="100%"
          noDataText={loading ? 'Loading…' : '<No data to display>'}
        >
          <ErpGridChrome
            storageKey={`ledgerline-coa-${view}-grid`}
            defaultPageSize={100}
            pageSizes={[50, 100, 200, 500, 1000]}
            searchPanelVisible={false}
          />
          {view === 'dues' ? (
            <>
              <Column dataField="docType" caption="Type" width={130} />
              <Column dataField="docNo" caption="No." width={140} />
              <Column dataField="orderDate" caption="Date" dataType="date" width={110} />
              <Column dataField="dueDate" caption="Due" dataType="date" width={110} />
              <Column dataField="daysPastDue" caption="Days" dataType="number" width={80} />
              <Column dataField="amount" caption="Amount" dataType="number" format="#,##0.00" width={120} />
              <Column dataField="status" caption="Status" width={100} />
              <Column dataField="partyCode" caption="Account" width={110} />
            </>
          ) : null}
          {view === 'items' ? (
            <>
              <Column dataField="docType" caption="Type" width={130} />
              <Column dataField="docNo" caption="No." width={140} />
              <Column dataField="orderDate" caption="Date" dataType="date" width={110} />
              <Column dataField="itemCode" caption="Item" width={120} />
              <Column dataField="description" caption="Description" minWidth={180} />
              <Column dataField="qty" caption="Qty" dataType="number" format="#,##0.####" width={90} />
              <Column dataField="price" caption="Price" dataType="number" format="#,##0.00" width={100} />
              <Column dataField="lineTotal" caption="Total" dataType="number" format="#,##0.00" width={110} />
              <Column dataField="warehouse" caption="Warehouse" width={110} />
            </>
          ) : null}
          {view === 'orders' ? (
            <>
              <Column dataField="docType" caption="Type" width={140} />
              <Column dataField="docNo" caption="No." width={140} />
              <Column dataField="orderDate" caption="Date" dataType="date" width={110} />
              <Column dataField="dueDate" caption="Due" dataType="date" width={110} />
              <Column dataField="amount" caption="Amount" dataType="number" format="#,##0.00" width={120} />
              <Column dataField="status" caption="Status" width={100} />
              <Column dataField="partyCode" caption="Account" width={110} />
            </>
          ) : null}
          {view === 'open_invoices' ? (
            <>
              <Column dataField="docNo" caption="No." width={140} />
              <Column dataField="orderDate" caption="Date" dataType="date" width={110} />
              <Column dataField="dueDate" caption="Due" dataType="date" width={110} />
              <Column dataField="amount" caption="Amount" dataType="number" format="#,##0.00" width={120} />
              <Column dataField="remaining" caption="Remaining" dataType="number" format="#,##0.00" width={120} />
              <Column dataField="note" caption="Note" minWidth={180} />
            </>
          ) : null}
          {view === 'audit' ? (
            <>
              <Column dataField="createdAt" caption="When" dataType="datetime" width={170} />
              <Column dataField="username" caption="User" width={120} />
              <Column dataField="action" caption="Action" width={120} />
              <Column dataField="actionCategory" caption="Category" width={120} />
              <Column dataField="entityType" caption="Entity" width={120} />
              <Column dataField="entityReference" caption="Reference" />
              <Column dataField="page" caption="Page" width={120} />
              <Column dataField="status" caption="Status" width={100} />
            </>
          ) : null}
        </DataGrid>
      )}
    </div>
  );
}

export function CoaNeedAccount({ view }: { view: string }) {
  return (
    <div className="coa-account-view">
      <div className="coa-account-view-note">
        Select an account on List, then open {view.replace('_', ' ')}.
      </div>
    </div>
  );
}
