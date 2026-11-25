import { useCallback, useEffect, useMemo, useState } from 'react';
import DataGrid, {
  Column,
  Button as GridButton,
  Selection,
  Toolbar,
  Item as GridItem,
} from 'devextreme-react/data-grid';
import type { DataGridRef } from 'devextreme-react/data-grid';
import { useRef } from 'react';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import type { SalesOrder } from '../../types';
import {
  ErpGridChrome,
  erpGridProps,
  pinActionsToolbarOptions,
  useErpGridLayout,
} from '../../lib/erpDataGrid';
import { SalesOrderForm } from './SalesOrderForm';
import { cn } from '../../lib/utils';

const STORAGE_KEY = 'ledgerline-sales-orders-grid-v1';

export type SalesOrdersPageProps = {
  /** Filter / prefill from Accounts */
  customerAccountId?: string | null;
  customerCode?: string | null;
  customerName?: string | null;
  /** Open create form immediately */
  startNew?: boolean;
};

export function SalesOrdersPage({
  customerAccountId = null,
  customerCode = null,
  customerName = null,
  startNew = false,
}: SalesOrdersPageProps) {
  const [rows, setRows] = useState<SalesOrder[]>([]);
  const [mode, setMode] = useState<'list' | 'form'>(startNew ? 'form' : 'list');
  const [editingId, setEditingId] = useState<string | null>(null);
  const gridRef = useRef<DataGridRef>(null);

  const {
    layoutReady,
    pinned,
    togglePinned,
    applyPinToGrid,
    stateStoringProps,
    saveToolbarOptions,
    resetToolbarOptions,
  } = useErpGridLayout(STORAGE_KEY, gridRef, true);

  const load = useCallback(async () => {
    try {
      const res = await apiService.getSalesOrders({
        customerAccountId,
        docType: 'sales_order',
        limit: 500,
      });
      setRows(res.data || []);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load sales orders');
    }
  }, [customerAccountId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    applyPinToGrid(gridRef.current?.instance());
  }, [pinned, applyPinToGrid, rows, mode]);

  const pinToolbarOptions = useMemo(
    () => pinActionsToolbarOptions(pinned, togglePinned),
    [pinned, togglePinned]
  );

  const openNew = () => {
    setEditingId(null);
    setMode('form');
  };

  const openEdit = (row: SalesOrder) => {
    setEditingId(row.id);
    setMode('form');
  };

  const titleBits = [
    'Sales Orders',
    customerCode ? `${customerCode}${customerName ? ` — ${customerName}` : ''}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  if (mode === 'form') {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex items-center gap-2 border-b border-slate-200 bg-white px-2 py-1">
          <button
            type="button"
            className="rounded px-2 py-0.5 text-xs font-semibold text-brand-steel hover:bg-slate-100"
            onClick={() => {
              setMode('list');
              setEditingId(null);
              void load();
            }}
          >
            ← List
          </button>
          <span className="text-xs font-semibold text-brand-ink">
            {editingId ? 'Edit Sales Order' : 'New Sales Order'}
          </span>
        </div>
        <div className="min-h-0 flex-1">
          <SalesOrderForm
            orderId={editingId}
            customerAccountId={customerAccountId}
            customerCode={customerCode}
            customerName={customerName}
            onSaved={() => {
              setMode('list');
              setEditingId(null);
              void load();
            }}
            onCancel={() => {
              setMode('list');
              setEditingId(null);
            }}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col erp-grid-host">
      <div className="flex items-center justify-between border-b border-slate-200 bg-white px-2 py-1.5">
        <div className="text-xs font-semibold text-brand-ink">{titleBits}</div>
        <button
          type="button"
          onClick={openNew}
          className="rounded bg-brand-ink px-2.5 py-1 text-xs font-semibold text-white hover:bg-brand-steel"
        >
          New Sales Order
        </button>
      </div>
      <div className={cn('min-h-0 flex-1', !layoutReady && 'opacity-0')}>
        {layoutReady ? (
          <DataGrid
            ref={gridRef}
            {...erpGridProps}
            dataSource={rows}
            keyExpr="id"
            height="100%"
            onRowDblClick={(e) => openEdit(e.data as SalesOrder)}
            onContentReady={(e) => applyPinToGrid(e.component)}
          >
            <ErpGridChrome
              storageKey={STORAGE_KEY}
              defaultPageSize={50}
              searchPlaceholder="Search doc no / customer…"
              stateStoringProps={stateStoringProps}
            />
            <Selection mode="single" />
            <Toolbar>
              <GridItem name="searchPanel" />
              <GridItem
                widget="dxButton"
                location="after"
                options={{ icon: 'plus', text: 'New', onClick: openNew }}
              />
              <GridItem widget="dxButton" location="after" options={saveToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={resetToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={pinToolbarOptions} />
              <GridItem
                widget="dxButton"
                location="after"
                options={{ icon: 'refresh', onClick: () => void load() }}
              />
            </Toolbar>
            <Column dataField="docNo" caption="No" width={100} />
            <Column dataField="orderDate" caption="Date" dataType="date" width={100} />
            <Column dataField="customerCode" caption="Account" width={110} />
            <Column dataField="customerName" caption="Name" />
            <Column dataField="status" caption="Status" width={90} />
            <Column dataField="currencyCode" caption="Curr" width={70} />
            <Column dataField="netAmt" caption="Net" dataType="number" width={110} format="#,##0.00" />
            <Column dataField="warehouse" caption="Warehouse" width={110} />
            <Column dataField="job" caption="Job" width={100} />
            <Column type="buttons" width={88} fixed={pinned} fixedPosition="right" caption="Actions">
              <GridButton
                icon="edit"
                hint="Edit"
                onClick={(e) => openEdit(e.row?.data as SalesOrder)}
              />
              <GridButton
                icon="trash"
                hint="Delete"
                onClick={async (e) => {
                  const row = e.row?.data as SalesOrder;
                  if (!row?.id) return;
                  try {
                    await apiService.deleteSalesOrder(row.id);
                    toast.success('Deleted');
                    await load();
                  } catch (err: any) {
                    toast.error(err.message || 'Delete failed');
                  }
                }}
              />
            </Column>
          </DataGrid>
        ) : (
          <div className="min-h-0 flex-1" />
        )}
      </div>
    </div>
  );
}
