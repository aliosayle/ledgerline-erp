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
import { useAuth } from '../../contexts/AuthContext';

const STORAGE_KEY = 'ledgerline-master-stock-sources-grid-v1';

/** Minerva DETDESCR MID=6 Source (MASDAR / équipes E1–E10). */
export function StockSourcesPage() {
  const { hasAnyPermission } = useAuth();
  const canCreate = hasAnyPermission([
    'masters_stock_sources:create',
    'masters:write',
    'stock:write',
  ] as any);
  const canEdit = hasAnyPermission([
    'masters_stock_sources:edit',
    'masters:write',
    'stock:write',
  ] as any);
  const canDelete = hasAnyPermission([
    'masters_stock_sources:delete',
    'masters:write',
    'stock:write',
  ] as any);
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

  const load = useCallback(async () => {
    try {
      const res = await apiService.getStockSources();
      setRows(res.data || []);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load sources');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (!layoutReady) return <div className="h-full erp-grid-host" />;

  return (
    <div className="h-full erp-grid-host">
      <DataGrid
        ref={gridRef}
        {...erpGridProps}
        dataSource={rows}
        keyExpr="id"
        height="100%"
        onExporting={(e) => void onErpGridExporting(e, 'stock-sources')}
        onContentReady={(e) => applyPinToGrid(e.component)}
        onRowInserting={async (e) => {
          try {
            await apiService.createStockSource({
              name: e.data.name,
              code: e.data.code,
              notes: e.data.notes,
              isActive: e.data.isActive !== false,
            });
            toast.success('Source created');
            await load();
          } catch (err: any) {
            e.cancel = true;
            toast.error(err.message || 'Create failed');
          }
        }}
        onRowUpdating={async (e) => {
          try {
            await apiService.updateStockSource(String(e.key), { ...e.oldData, ...e.newData });
            toast.success('Source updated');
            await load();
          } catch (err: any) {
            e.cancel = true;
            toast.error(err.message || 'Update failed');
          }
        }}
        onRowRemoving={async (e) => {
          try {
            await apiService.deleteStockSource(String(e.key));
            toast.success('Source deleted');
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
          searchPlaceholder="Search sources…"
        />
        <Editing
          mode="popup"
          allowAdding={canCreate}
          allowUpdating={canEdit}
          allowDeleting={canDelete}
          useIcons
        />
        <Toolbar>
          <Item name="addRowButton" />
          <Item name="searchPanel" />
          <Item name="exportButton" />
          <Item name="columnChooserButton" />
          <Item widget="dxButton" location="after" options={saveToolbarOptions} />
          <Item widget="dxButton" location="after" options={resetToolbarOptions} />
          <Item
            widget="dxButton"
            location="after"
            options={{
              icon: 'refresh',
              hint: 'Reload',
              onClick: () => void load(),
            }}
          />
          <Item widget="dxButton" location="after" options={pinActionsToolbarOptions(pinned, togglePinned)} />
        </Toolbar>
        <Column dataField="name" caption="Name" />
        <Column dataField="code" caption="Code" width={100} />
        <Column dataField="sourceId" caption="Minerva ID" width={110} allowEditing={false} />
        <Column dataField="isActive" caption="Active" dataType="boolean" width={80} />
        <Column dataField="notes" caption="Notes" />
        <ErpActionsColumn pinned={pinned} />
      </DataGrid>
    </div>
  );
}
