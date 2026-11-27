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
import { subscribeStockOp } from '../../lib/stockOpBus';
import { StockOpModal } from './StockOpModal';
import type { StockDocType } from './StockDocumentsPage';

const STORAGE_KEY = 'ledgerline-stock-items-grid-v1';
const FORCE_VISIBLE = ['itemCode', 'description', 'price', 'qty'];

type StockTab = 'list' | 'statement' | 'sites' | 'pending';

export function StockItemsPage() {
  const [rows, setRows] = useState<StockItem[]>([]);
  const [tab, setTab] = useState<StockTab>('list');
  const [selected, setSelected] = useState<StockItem | null>(null);
  const [movements, setMovements] = useState<any[]>([]);
  const [sites, setSites] = useState<any[]>([]);
  const [pending, setPending] = useState<any[]>([]);
  const [opModal, setOpModal] = useState<StockDocType | null>(null);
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

  const loadMovements = useCallback(async (itemCode: string) => {
    try {
      const res = await apiService.getStockItemMovements(itemCode, 500);
      setMovements(res.data || []);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load statement');
      setMovements([]);
    }
  }, []);

  const loadSites = useCallback(async (itemCode: string) => {
    try {
      const res = await apiService.getStockItemSites(itemCode);
      setSites(res.data || []);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load sites');
      setSites([]);
    }
  }, []);

  const loadPending = useCallback(async (itemCode: string) => {
    try {
      const res = await apiService.getStockItemPendingTransfers(itemCode, 500);
      setPending(res.data || []);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load transfers');
      setPending([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => subscribeStockOp((docType) => {
    setTab('list');
    setOpModal(docType);
  }), []);

  useEffect(() => {
    applyPinToGrid(gridRef.current?.instance());
  }, [pinned, applyPinToGrid, rows]);

  useEffect(() => {
    if (!selected?.itemCode) return;
    if (tab === 'statement') void loadMovements(selected.itemCode);
    if (tab === 'sites') void loadSites(selected.itemCode);
    if (tab === 'pending') void loadPending(selected.itemCode);
  }, [tab, selected, loadMovements, loadSites, loadPending]);

  const requireSelect = (next: StockTab) => {
    if (!selected) {
      toast.message('Select an item on the List tab first');
      return;
    }
    setTab(next);
  };

  const pinToolbarOptions = useMemo(
    () => pinActionsToolbarOptions(pinned, togglePinned),
    [pinned, togglePinned]
  );

  const refreshToolbarOptions = useMemo(
    () => ({ icon: 'refresh', hint: 'Refresh', onClick: () => void load() }),
    [load]
  );

  return (
    <div className="relative flex h-full min-h-0 flex-col erp-grid-host">
      <StockOpModal
        open={Boolean(opModal)}
        docType={opModal || 'stock_adjust_in'}
        onClose={() => setOpModal(null)}
        onPosted={() => void load()}
      />
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-3 py-1.5 text-sm">
        {(
          [
            ['list', 'List'],
            ['statement', `Statement${selected ? ` · ${selected.itemCode}` : ''}`],
            ['sites', `Qty Detailed${selected ? ` · ${selected.itemCode}` : ''}`],
            ['pending', `Pending Transfer${selected ? ` · ${selected.itemCode}` : ''}`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={`rounded px-2 py-1 ${tab === key ? 'bg-slate-800 text-white' : 'text-slate-600'}`}
            onClick={() => (key === 'list' ? setTab('list') : requireSelect(key))}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'statement' ? (
        <div className="min-h-0 flex-1 p-2">
          <DataGrid dataSource={movements} keyExpr="id" height="100%" showBorders columnAutoWidth>
            <Column dataField="movedAt" caption="Date" dataType="datetime" width={160} />
            <Column dataField="docType" caption="Type" width={140} />
            <Column dataField="docNo" caption="Doc" width={100} />
            <Column dataField="qtyIn" caption="In" dataType="number" format="#,##0.###" width={90} />
            <Column dataField="qtyOut" caption="Out" dataType="number" format="#,##0.###" width={90} />
            <Column dataField="qtyDelta" caption="Δ Qty" dataType="number" format="#,##0.###" width={90} />
            <Column dataField="reserveDelta" caption="Δ Reserve" dataType="number" format="#,##0.###" width={100} />
            <Column dataField="orderDelta" caption="Δ Order" dataType="number" format="#,##0.###" width={90} />
            <Column dataField="siteFrom" caption="From" width={80} />
            <Column dataField="siteTo" caption="To" width={80} />
            <Column dataField="note" caption="Note" />
            <Column dataField="postedBy" caption="By" width={100} />
          </DataGrid>
        </div>
      ) : tab === 'sites' ? (
        <div className="min-h-0 flex-1 p-2">
          <DataGrid dataSource={sites} keyExpr="id" height="100%" showBorders columnAutoWidth>
            <Column dataField="siteCode" caption="SITE" width={100} />
            <Column dataField="qty" caption="QTY" dataType="number" format="#,##0.###" width={120} />
            <Column dataField="minQty" caption="MIN" dataType="number" format="#,##0.###" width={100} />
            <Column dataField="maxQty" caption="MAX" dataType="number" format="#,##0.###" width={100} />
            <Column dataField="note" caption="Note" />
            <Column dataField="updatedAt" caption="Updated" dataType="datetime" width={160} />
          </DataGrid>
        </div>
      ) : tab === 'pending' ? (
        <div className="min-h-0 flex-1 p-2">
          <DataGrid dataSource={pending} keyExpr="id" height="100%" showBorders columnAutoWidth>
            <Column dataField="movedAt" caption="Date" dataType="datetime" width={160} />
            <Column dataField="docType" caption="Type" width={140} />
            <Column dataField="docNo" caption="Doc" width={100} />
            <Column dataField="qtyOut" caption="Out" dataType="number" format="#,##0.###" width={90} />
            <Column dataField="qtyIn" caption="In" dataType="number" format="#,##0.###" width={90} />
            <Column dataField="siteFrom" caption="From" width={80} />
            <Column dataField="siteTo" caption="To" width={80} />
            <Column dataField="note" caption="Note" />
          </DataGrid>
        </div>
      ) : !layoutReady ? (
        <div className="min-h-0 flex-1" />
      ) : (
        <DataGrid
          ref={gridRef}
          {...erpGridProps}
          dataSource={rows}
          keyExpr="id"
          height="100%"
          onExporting={(e) => void onErpGridExporting(e, 'stock-items')}
          onSelectionChanged={(e) => {
            const row = (e.selectedRowsData?.[0] as StockItem) || null;
            setSelected(row);
          }}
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
              <FormItem dataField="categoryName" editorOptions={{ maxLength: 255 }}>
                <Label text="CATEGORY" />
              </FormItem>
              <FormItem dataField="subcat1Name" editorOptions={{ maxLength: 255 }}>
                <Label text="SUBCAT1" />
              </FormItem>
              <FormItem dataField="stockType" editorOptions={{ maxLength: 32 }}>
                <Label text="STYPE" />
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
          <Column dataField="minStock" caption="MINSTOCK" dataType="number" width={90} />
          <Column dataField="stockType" caption="STYPE" width={70} />
          <Column dataField="masdar" caption="MASDAR" width={80} />
          <Column dataField="isActive" caption="Active" dataType="boolean" width={70} />
          <Column dataField="id" visible={false} showInColumnChooser={false} />
          <ErpActionsColumn pinned={pinned} />
        </DataGrid>
      )}
    </div>
  );
}
