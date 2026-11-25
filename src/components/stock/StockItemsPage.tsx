import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import DataGrid, {
  Column,
  Editing,
  Form,
  Popup,
  Selection,
  Toolbar,
  Item as GridItem,
} from 'devextreme-react/data-grid';
import type { DataGridRef } from 'devextreme-react/data-grid';
import { Item as FormItem, Label, RequiredRule } from 'devextreme-react/form';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import type { StockItem } from '../../types';
import {
  ErpActionsColumn,
  ErpGridChrome,
  erpGridProps,
  onErpGridExporting,
  pinActionsToolbarOptions,
  useErpGridLayout,
} from '../../lib/erpDataGrid';

const STORAGE_KEY = 'ledgerline-stock-items-grid-v1';
const FORCE_VISIBLE = ['itemCode', 'description', 'price', 'qty'];

export function StockItemsPage() {
  const [rows, setRows] = useState<StockItem[]>([]);
  const gridRef = useRef<DataGridRef>(null);

  const {
    layoutReady,
    pinned,
    togglePinned,
    applyPinToGrid,
    stateStoringProps,
    saveToolbarOptions,
    resetToolbarOptions,
  } = useErpGridLayout(STORAGE_KEY, gridRef, true, { forceVisibleFields: FORCE_VISIBLE });

  const load = useCallback(async () => {
    try {
      const res = await apiService.getStockItems();
      setRows(res.data || []);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load stock');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    applyPinToGrid(gridRef.current?.instance());
  }, [pinned, applyPinToGrid, rows]);

  const pinToolbarOptions = useMemo(
    () => pinActionsToolbarOptions(pinned, togglePinned),
    [pinned, togglePinned]
  );

  const refreshToolbarOptions = useMemo(
    () => ({ icon: 'refresh', hint: 'Refresh', onClick: () => void load() }),
    [load]
  );

  return (
    <div className="flex h-full min-h-0 flex-col erp-grid-host">
      <div className="border-b border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold text-brand-ink">
        Stock
      </div>
      {!layoutReady ? (
        <div className="min-h-0 flex-1" />
      ) : (
        <DataGrid
          ref={gridRef}
          {...erpGridProps}
          dataSource={rows}
          keyExpr="id"
          height="100%"
          onExporting={(e) => void onErpGridExporting(e, 'stock-items')}
          onContentReady={(e) => {
            applyPinToGrid(e.component);
            try {
              e.component.columnOption('id', { visible: false, showInColumnChooser: false });
            } catch {
              /* ignore */
            }
          }}
          onInitNewRow={(e) => {
            e.data.isActive = true;
            e.data.qty = 0;
            e.data.freeQty = 0;
            e.data.reserveQty = 0;
            e.data.orderQty = 0;
            e.data.bQty = 0;
            e.data.pack = 1;
          }}
          onRowInserting={async (e) => {
            try {
              const { id: _id, ...payload } = e.data as any;
              await apiService.createStockItem(payload);
              toast.success('Item created');
              await load();
            } catch (err: any) {
              e.cancel = true;
              toast.error(err.message || 'Create failed');
            }
          }}
          onRowUpdating={async (e) => {
            try {
              const { id: _id, ...payload } = e.newData as any;
              await apiService.updateStockItem(e.key, payload);
              toast.success('Item updated');
              await load();
            } catch (err: any) {
              e.cancel = true;
              toast.error(err.message || 'Update failed');
            }
          }}
          onRowRemoving={async (e) => {
            try {
              await apiService.deleteStockItem(e.key);
              toast.success('Item deleted');
              await load();
            } catch (err: any) {
              e.cancel = true;
              toast.error(err.message || 'Delete failed');
            }
          }}
        >
          <ErpGridChrome
            storageKey={STORAGE_KEY}
            defaultPageSize={50}
            pageSizes={[25, 50, 100, 200, 500]}
            searchPlaceholder="Search item or description…"
            stateStoringProps={stateStoringProps}
          />
          <Selection mode="single" />
          <Editing mode="popup" allowAdding allowUpdating allowDeleting useIcons>
            <Popup
              title="Stock Item"
              showTitle
              width={720}
              height="auto"
              maxHeight="90vh"
              dragEnabled
              showCloseButton
            />
            <Form colCount={2} labelLocation="left" labelMode="outside" showColonAfterLabel={false}>
              <FormItem dataField="itemCode" isRequired editorOptions={{ maxLength: 64 }}>
                <Label text="ITEM" />
                <RequiredRule message="Required" />
              </FormItem>
              <FormItem dataField="description" isRequired colSpan={2} editorOptions={{ maxLength: 500 }}>
                <Label text="Description" />
                <RequiredRule message="Required" />
              </FormItem>
              <FormItem dataField="price" editorType="dxNumberBox" editorOptions={{ format: '#,##0.####' }}>
                <Label text="Prix" />
              </FormItem>
              <FormItem dataField="profitPct" editorType="dxNumberBox" editorOptions={{ format: '#0.##' }}>
                <Label text="Profit %" />
              </FormItem>
              <FormItem dataField="freeQty" editorType="dxNumberBox">
                <Label text="Free" />
              </FormItem>
              <FormItem dataField="reserveQty" editorType="dxNumberBox">
                <Label text="Reserve" />
              </FormItem>
              <FormItem dataField="qty" editorType="dxNumberBox">
                <Label text="QTY" />
              </FormItem>
              <FormItem dataField="vatPct" editorType="dxNumberBox">
                <Label text="VAT" />
              </FormItem>
              <FormItem dataField="orderQty" editorType="dxNumberBox">
                <Label text="ORDERQTY" />
              </FormItem>
              <FormItem dataField="bQty" editorType="dxNumberBox">
                <Label text="BQTY" />
              </FormItem>
              <FormItem dataField="salesUnit" editorOptions={{ maxLength: 64 }}>
                <Label text="SUNIT" />
              </FormItem>
              <FormItem dataField="categoryName" editorOptions={{ maxLength: 255 }}>
                <Label text="CATEGORY" />
              </FormItem>
              <FormItem dataField="categoryCode" editorOptions={{ maxLength: 64 }}>
                <Label text="Cat. Code" />
              </FormItem>
              <FormItem dataField="subcat1Name" editorOptions={{ maxLength: 255 }}>
                <Label text="SUBCAT1" />
              </FormItem>
              <FormItem dataField="supplierName" editorOptions={{ maxLength: 255 }}>
                <Label text="Supplier" />
              </FormItem>
              <FormItem dataField="minStock" editorType="dxNumberBox">
                <Label text="MINSTOCK" />
              </FormItem>
              <FormItem dataField="stockType" editorOptions={{ maxLength: 32 }}>
                <Label text="STYPE" />
              </FormItem>
              <FormItem dataField="masdar" editorOptions={{ maxLength: 64 }}>
                <Label text="MASDAR" />
              </FormItem>
              <FormItem dataField="barcode" editorOptions={{ maxLength: 64 }}>
                <Label text="Barcode" />
              </FormItem>
              <FormItem dataField="isActive" editorType="dxCheckBox">
                <Label text="Active" />
              </FormItem>
            </Form>
          </Editing>
          <Toolbar>
            <GridItem name="searchPanel" />
            <GridItem name="addRowButton" />
            <GridItem name="exportButton" />
            <GridItem name="columnChooserButton" />
            <GridItem widget="dxButton" location="after" options={saveToolbarOptions} />
            <GridItem widget="dxButton" location="after" options={resetToolbarOptions} />
            <GridItem widget="dxButton" location="after" options={pinToolbarOptions} />
            <GridItem widget="dxButton" location="after" options={refreshToolbarOptions} />
          </Toolbar>
          <Column dataField="itemCode" caption="ITEM" width={100} fixed fixedPosition="left" allowSearch />
          <Column dataField="description" caption="Description" allowSearch minWidth={200} />
          <Column dataField="price" caption="Prix" dataType="number" width={90} format="#,##0.####" />
          <Column dataField="profitPct" caption="profit" dataType="number" width={80} format="#0.##'%'" />
          <Column dataField="freeQty" caption="Free" dataType="number" width={100} format="#,##0.###" />
          <Column dataField="reserveQty" caption="Reserve" dataType="number" width={90} format="#,##0.###" />
          <Column dataField="qty" caption="QTY" dataType="number" width={100} format="#,##0.###" />
          <Column dataField="vatPct" caption="VAT" dataType="number" width={70} />
          <Column dataField="orderQty" caption="ORDERQTY" dataType="number" width={90} format="#,##0.###" />
          <Column dataField="bQty" caption="BQTY" dataType="number" width={100} format="#,##0.###" />
          <Column dataField="salesUnit" caption="SUNIT" width={70} />
          <Column dataField="categoryName" caption="CATEGORY" width={110} />
          <Column dataField="subcat1Name" caption="SUBCAT1" width={100} />
          <Column dataField="supplierName" caption="Supplier" width={120} visible={false} showInColumnChooser />
          <Column dataField="minStock" caption="MINSTOCK" dataType="number" width={90} />
          <Column dataField="stockType" caption="STYPE" width={70} />
          <Column dataField="masdar" caption="MASDAR" width={80} />
          <Column dataField="categoryCode" caption="Cat. Code" visible={false} showInColumnChooser />
          <Column dataField="subcat1" caption="SUBCAT1 Code" visible={false} showInColumnChooser />
          <Column dataField="barcode" caption="Barcode" visible={false} showInColumnChooser />
          <Column dataField="costUs" caption="Cost US" dataType="number" visible={false} showInColumnChooser />
          <Column dataField="warehouse" caption="Where" visible={false} showInColumnChooser />
          <Column dataField="isActive" caption="Active" dataType="boolean" width={70} />
          <Column
            dataField="id"
            visible={false}
            showInColumnChooser={false}
            allowExporting={false}
            allowSearch={false}
          />
          <ErpActionsColumn pinned={pinned} />
        </DataGrid>
      )}
    </div>
  );
}
