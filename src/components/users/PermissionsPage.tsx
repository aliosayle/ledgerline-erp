import { useCallback, useEffect, useState } from 'react';
import DataGrid, { Column, Toolbar, Item } from 'devextreme-react/data-grid';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import type { PermissionRow } from '../../types';
import { ErpGridChrome, erpGridProps, onErpGridExporting } from '../../lib/erpDataGrid';

export function PermissionsPage() {
  const [rows, setRows] = useState<PermissionRow[]>([]);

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

  return (
    <div className="h-full erp-grid-host">
      <DataGrid
        {...erpGridProps}
        dataSource={rows}
        keyExpr="id"
        height="100%"
        onExporting={(e) => void onErpGridExporting(e, 'permissions')}
      >
        <ErpGridChrome storageKey="ledgerline-permissions-grid" defaultPageSize={40} />
        <Toolbar>
          <Item name="searchPanel" />
          <Item name="exportButton" />
          <Item name="columnChooserButton" />
          <Item
            widget="dxButton"
            location="after"
            options={{ icon: 'refresh', onClick: () => void load() }}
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
