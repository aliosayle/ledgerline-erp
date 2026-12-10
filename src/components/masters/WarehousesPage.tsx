import { useCallback, useEffect, useRef, useState } from 'react';
import DataGrid, { Editing, Toolbar, Item, Column } from 'devextreme-react/data-grid';
import type { DataGridRef } from 'devextreme-react/data-grid';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import {
  ErpActionsColumn,
  ErpGridChrome,
  erpGridProps,
  onErpGridExporting,
  pinActionsToolbarOptions,
  useErpGridLayout,
} from '../../lib/erpDataGrid';
import { ErpPageSearchBar, useErpGridPageSearch } from '../../lib/erpGridPageSearch';
import { useAuth } from '../../contexts/AuthContext';

const STORAGE_KEY = 'ledgerline-master-warehouses-grid-v1';

export function WarehousesPage() {
  const { hasAnyPermission } = useAuth();
  const canCreate = hasAnyPermission(['masters_warehouses:create', 'masters:write', 'stock:write'] as any);
  const canEdit = hasAnyPermission(['masters_warehouses:edit', 'masters:write', 'stock:write'] as any);
  const canDelete = hasAnyPermission(['masters_warehouses:delete', 'masters:write', 'stock:write'] as any);
  const [rows, setRows] = useState<any[]>([]);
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
  const pageSearch = useErpGridPageSearch(gridRef);

  const load = useCallback(async () => {
    try {
      const res = await apiService.getWarehouseMasters();
      setRows(res.data || []);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load warehouses');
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
    <div className="flex h-full min-h-0 flex-col erp-grid-host">
      <ErpPageSearchBar api={pageSearch} placeholder="Search warehouses…" />
      <DataGrid
        ref={gridRef}
        {...erpGridProps}
        dataSource={rows}
        keyExpr="id"
        height="100%"
        onExporting={(e) => void onErpGridExporting(e, 'warehouses')}
        onContentReady={() => {
          applyPinToGrid(gridRef.current?.instance());
          pageSearch.onGridContentReady();
        }}
        onRowInserting={async (e) => {
          try {
            await apiService.createWarehouseMaster(e.data);
            toast.success('Created');
            await load();
          } catch (err: any) {
            e.cancel = true;
            toast.error(err.message || 'Create failed');
          }
        }}
        onRowUpdating={async (e) => {
          try {
            await apiService.updateWarehouseMaster(e.key, e.newData);
            toast.success('Updated');
            await load();
          } catch (err: any) {
            e.cancel = true;
            toast.error(err.message || 'Update failed');
          }
        }}
        onRowRemoving={async (e) => {
          try {
            await apiService.deleteWarehouseMaster(e.key);
            toast.success('Deleted');
            await load();
          } catch (err: any) {
            e.cancel = true;
            toast.error(err.message || 'Delete failed');
          }
        }}
      >
        <ErpGridChrome
          storageKey={STORAGE_KEY}
          stateStoringProps={stateStoringProps}
          searchPanelVisible={false}
        />
        <Editing
          mode="popup"
          allowAdding={canCreate}
          allowUpdating={canEdit}
          allowDeleting={canDelete}
        />
        <Toolbar>
          {canCreate ? <Item name="addRowButton" /> : null}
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

        <Column
          dataField="code"
          caption="Code"
          width={100}
          fixed
          fixedPosition="left"
          validationRules={[{ type: 'required' }]}
        />
        <Column dataField="name" caption="Name" validationRules={[{ type: 'required' }]} />
        <Column dataField="warehouseCode" caption="WH code" width={100} />
        <Column dataField="source" caption="Source" width={120} allowEditing={false} />
        <Column dataField="sortOrder" caption="Sort" dataType="number" width={80} />
        <Column dataField="isActive" caption="Active" dataType="boolean" width={80} />
        <ErpActionsColumn pinned={pinned} />
      </DataGrid>
    </div>
  );
}
