import { useCallback, useEffect, useState } from 'react';
import DataGrid, { Column, Toolbar, Item } from 'devextreme-react/data-grid';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import type { AuditLog } from '../../types';
import { ErpGridChrome, erpGridProps, onErpGridExporting } from '../../lib/erpDataGrid';

export function AuditLogsPage() {
  const [rows, setRows] = useState<AuditLog[]>([]);

  const load = useCallback(async () => {
    try {
      const res = await apiService.getAuditLogs();
      setRows(res.data);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load audit logs');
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
        onExporting={(e) => void onErpGridExporting(e, 'audit-logs')}
      >
        <ErpGridChrome
          storageKey="ledgerline-audit-logs-grid"
          defaultPageSize={50}
          pageSizes={[25, 50, 100, 200]}
        />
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
        <Column dataField="createdAt" caption="When" dataType="datetime" width={170} sortOrder="desc" fixed fixedPosition="left" />
        <Column dataField="username" caption="User" width={120} />
        <Column dataField="action" caption="Action" width={120} />
        <Column dataField="actionCategory" caption="Category" width={120} />
        <Column dataField="entityType" caption="Entity" width={120} />
        <Column dataField="entityReference" caption="Reference" />
        <Column dataField="page" caption="Page" width={120} />
        <Column dataField="status" caption="Status" width={100} />
      </DataGrid>
    </div>
  );
}
