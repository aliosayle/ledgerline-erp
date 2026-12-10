import { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import DataGrid, {
  Column,
  Button as GridButton,
  Selection,
  Toolbar,
  Item as GridItem,
} from 'devextreme-react/data-grid';
import type { DataGridRef } from 'devextreme-react/data-grid';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import type { SalesDocType, SalesOrder } from '../../types';
import {
  ErpGridChrome,
  erpGridProps,
  onErpGridExporting,
  pinActionsToolbarOptions,
  useErpGridLayout,
} from '../../lib/erpDataGrid';
import { ErpPageSearchBar, useErpGridPageSearch } from '../../lib/erpGridPageSearch';
import { SalesOrderForm } from './SalesOrderForm';
import { SALES_DOC_LABELS } from '../../lib/accountOperations';
import { salesVerbPerms } from '../../lib/formPermissions';
import { cn } from '../../lib/utils';
import { useAuth } from '../../contexts/AuthContext';

export type SalesOrdersPageProps = {
  docType?: SalesDocType;
  customerAccountId?: string | null;
  customerCode?: string | null;
  customerName?: string | null;
  startNew?: boolean;
  /** Open this document in form mode (Journals list → Details). */
  documentId?: string | null;
};

export function SalesOrdersPage({
  docType = 'sales_order',
  customerAccountId = null,
  customerCode = null,
  customerName = null,
  startNew = false,
  documentId = null,
}: SalesOrdersPageProps) {
  const { hasAnyPermission } = useAuth();
  const canCreate = hasAnyPermission(salesVerbPerms(docType, 'create') as any);
  const canDelete = hasAnyPermission(salesVerbPerms(docType, 'delete') as any);
  const storageKey = `ledgerline-sales-docs-${docType}-grid-v1`;
  const [rows, setRows] = useState<SalesOrder[]>([]);
  const [mode, setMode] = useState<'list' | 'form'>(
    documentId || startNew ? 'form' : 'list'
  );
  const [editingId, setEditingId] = useState<string | null>(documentId || null);
  const gridRef = useRef<DataGridRef>(null);
  const label = SALES_DOC_LABELS[docType];

  const {
    layoutReady,
    pinned,
    togglePinned,
    applyPinToGrid,
    stateStoringProps,
    saveToolbarOptions,
    resetToolbarOptions,
  } = useErpGridLayout(storageKey, gridRef, true);
  const pageSearch = useErpGridPageSearch(gridRef);
  const listSearchPlaceholder = `Search ${label}…`;

  const load = useCallback(async () => {
    try {
      const res = await apiService.getSalesOrders({
        customerAccountId,
        docType,
        limit: 500,
      });
      setRows(res.data || []);
    } catch (e: any) {
      toast.error(e.message || `Failed to load ${label}`);
    }
  }, [customerAccountId, docType, label]);

  useEffect(() => {
    if (documentId) {
      setEditingId(documentId);
      setMode('form');
    } else {
      setMode(startNew ? 'form' : 'list');
      setEditingId(null);
    }
    void load();
  }, [load, startNew, docType, customerAccountId, documentId]);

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

  if (mode === 'form') {
    return (
      <div className="atlas-so-host">
        <SalesOrderForm
          docType={docType}
          orderId={editingId}
          customerAccountId={customerAccountId}
          customerCode={customerCode}
          customerName={customerName}
          onSaved={(order) => {
            setEditingId(order.id);
            void load();
          }}
          onCancel={() => {
            setMode('list');
            setEditingId(null);
          }}
        />
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col erp-grid-host">
      {layoutReady ? (
        <ErpPageSearchBar api={pageSearch} placeholder={listSearchPlaceholder} />
      ) : null}
      <div className={cn('min-h-0 flex-1', !layoutReady && 'opacity-0')}>
        {layoutReady ? (
          <DataGrid
            ref={gridRef}
            {...erpGridProps}
            dataSource={rows}
            keyExpr="id"
            height="100%"
            onRowDblClick={(e) => openEdit(e.data as SalesOrder)}
            onContentReady={(e) => {
              applyPinToGrid(e.component);
              pageSearch.onGridContentReady();
            }}
            onExporting={(e) => void onErpGridExporting(e, `sales-${docType}`)}
          >
            <ErpGridChrome
              storageKey={storageKey}
              defaultPageSize={50}
              pageSizes={[25, 50, 100, 200, 500]}
              searchPlaceholder={listSearchPlaceholder}
              searchPanelVisible={false}
              stateStoringProps={stateStoringProps}
            />
            <Selection mode="single" />
            <Toolbar>
              {canCreate ? (
                <GridItem
                  widget="dxButton"
                  location="after"
                  options={{ icon: 'plus', text: 'New', onClick: openNew }}
                />
              ) : null}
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
              <GridButton icon="edit" hint="Edit" onClick={(e) => openEdit(e.row?.data as SalesOrder)} />
              {canDelete ? (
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
              ) : null}
            </Column>
          </DataGrid>
        ) : (
          <div className="min-h-0 flex-1" />
        )}
      </div>
    </div>
  );
}
