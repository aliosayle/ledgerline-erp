import { useCallback, useEffect, useRef, useState } from 'react';
import DataGrid, { Editing, Toolbar, Item, Column } from 'devextreme-react/data-grid';
import type { DataGridRef } from 'devextreme-react/data-grid';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import type { Currency } from '../../types';
import {
  ErpActionsColumn,
  ErpGridChrome,
  erpGridProps,
  onErpGridExporting,
  pinActionsToolbarOptions,
  useErpGridLayout,
} from '../../lib/erpDataGrid';

const STORAGE_KEY = 'ledgerline-currencies-grid-v2';

export function CurrenciesPage() {
  const [rows, setRows] = useState<Currency[]>([]);
  const gridRef = useRef<DataGridRef>(null);
  const {
    layoutReady,
    pinned,
    togglePinned,
    applyPinToGrid,
    stateStoringProps,
    saveToolbarOptions,
    resetToolbarOptions,
  } = useErpGridLayout(STORAGE_KEY, gridRef);

  const load = useCallback(async () => {
    try {
      const res = await apiService.getCurrencies();
      setRows(res.data);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load currencies');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    applyPinToGrid(gridRef.current?.instance());
  }, [pinned, applyPinToGrid, rows]);

  if (!layoutReady) {
    return <div className="h-full erp-grid-host" />;
  }

  return (
    <div className="h-full erp-grid-host">
      <DataGrid
        ref={gridRef}
        {...erpGridProps}
        dataSource={rows}
        keyExpr="id"
        height="100%"
        onExporting={(e) => void onErpGridExporting(e, 'currencies')}
        onContentReady={() => applyPinToGrid(gridRef.current?.instance())}
        onRowInserting={async (e) => {
          try {
            await apiService.createCurrency(e.data);
            toast.success('Currency created');
            await load();
          } catch (err: any) {
            e.cancel = true;
            toast.error(err.message || 'Create failed');
          }
        }}
        onRowUpdating={async (e) => {
          try {
            await apiService.updateCurrency(e.key, e.newData);
            toast.success('Currency updated');
            await load();
          } catch (err: any) {
            e.cancel = true;
            toast.error(err.message || 'Update failed');
          }
        }}
        onRowRemoving={async (e) => {
          try {
            await apiService.deleteCurrency(e.key);
            toast.success('Currency deleted');
            await load();
          } catch (err: any) {
            e.cancel = true;
            toast.error(err.message || 'Delete failed');
          }
        }}
      >
        <ErpGridChrome storageKey={STORAGE_KEY} stateStoringProps={stateStoringProps} />
        <Editing mode="popup" allowAdding allowUpdating allowDeleting />
        <Toolbar>
          <Item name="searchPanel" />
          <Item name="addRowButton" />
          <Item name="exportButton" />
          <Item name="columnChooserButton" />
          <Item widget="dxButton" location="after" options={saveToolbarOptions} />
          <Item widget="dxButton" location="after" options={resetToolbarOptions} />
          <Item widget="dxButton" location="after" options={pinActionsToolbarOptions(pinned, togglePinned)} />
          <Item
            widget="dxButton"
            location="after"
            options={{ icon: 'refresh', hint: 'Refresh', onClick: () => void load() }}
          />
        </Toolbar>
        <Column dataField="code" caption="Currency code" width={110} fixed fixedPosition="left" validationRules={[{ type: 'required' }]} />
        <Column dataField="name" caption="Currency name" validationRules={[{ type: 'required' }]} />
        <Column dataField="symbol" caption="Symbol" width={90} />
        <Column dataField="sourceCode" caption="Source code" width={110} />
        <Column dataField="decimalPlaces" caption="Decimals" dataType="number" width={100} />
        <Column dataField="exchangeRate" caption="Rate vs base" dataType="number" format="#,##0.########" />
        <Column dataField="secondaryRate" caption="Secondary rate" dataType="number" format="#,##0.########" width={130} />
        <Column dataField="isBase" caption="Base" dataType="boolean" width={90} />
        <Column dataField="isActive" caption="Active" dataType="boolean" width={90} />
        <Column dataField="notes" caption="Notes" width={220} />
        <ErpActionsColumn pinned={pinned} />
      </DataGrid>
    </div>
  );
}
