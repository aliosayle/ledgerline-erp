import { useCallback, useEffect, useRef, useState } from 'react';
import DataGrid, { Column, Toolbar, Item } from 'devextreme-react/data-grid';
import type { DataGridRef } from 'devextreme-react/data-grid';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import type { PermissionRow } from '../../types';
import { ErpGridChrome, erpGridProps, onErpGridExporting, useErpGridLayout } from '../../lib/erpDataGrid';

const STORAGE_KEY = 'ledgerline-permissions-grid';

export function PermissionsPage() {
  const [rows, setRows] = useState<PermissionRow[]>([]);
  const gridRef = useRef<DataGridRef>(null);
  const { layoutReady, stateStoringProps, saveToolbarOptions, resetToolbarOptions } =
    useErpGridLayout(STORAGE_KEY, gridRef, false);

  const load = useCallback(async () => {
    try {
      const res = await apiService.getPermissions();
      setRows(res.data);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load permissions');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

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
        onExporting={(e) => void onErpGridExporting(e, 'permissions')}
      >
        <ErpGridChrome
          storageKey={STORAGE_KEY}
          defaultPageSize={40}
          stateStoringProps={stateStoringProps}
        />
        <Toolbar>
          <Item name="searchPanel" />
          <Item name="exportButton" />
          <Item name="columnChooserButton" />
          <Item widget="dxButton" location="after" options={saveToolbarOptions} />
          <Item widget="dxButton" location="after" options={resetToolbarOptions} />
          <Item
            widget="dxButton"
            location="after"
            options={{ icon: 'refresh', hint: 'Refresh', onClick: () => void load() }}
          />
        </Toolbar>
        <Column dataField="name" caption="Permission" fixed fixedPosition="left" />
        <Column dataField="resource" caption="Resource" width={140} />
        <Column dataField="action" caption="Action" width={120} />
        <Column dataField="description" caption="Description" />
      </DataGrid>
    </div>
  );
}
