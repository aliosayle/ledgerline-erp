import { useCallback, useEffect, useRef, useState } from 'react';
import DataGrid, { Column, Toolbar, Item } from 'devextreme-react/data-grid';
import type { DataGridRef } from 'devextreme-react/data-grid';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import type { AuditLog } from '../../types';
import { ErpGridChrome, erpGridProps, onErpGridExporting, useErpGridLayout } from '../../lib/erpDataGrid';
import { ErpPageSearchBar, useErpGridPageSearch } from '../../lib/erpGridPageSearch';

const STORAGE_KEY = 'ledgerline-audit-logs-grid';

export function AuditLogsPage() {
  const [rows, setRows] = useState<AuditLog[]>([]);
  const gridRef = useRef<DataGridRef>(null);
  const { layoutReady, stateStoringProps, saveToolbarOptions, resetToolbarOptions } =
    useErpGridLayout(STORAGE_KEY, gridRef, false);
  const pageSearch = useErpGridPageSearch(gridRef);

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

  if (!layoutReady) {
    return <div className="h-full erp-grid-host" />;
  }

  return (
    <div className="flex h-full min-h-0 flex-col erp-grid-host">
      <ErpPageSearchBar api={pageSearch} placeholder="Search audit logs…" />
      <DataGrid
        ref={gridRef}
        {...erpGridProps}
        dataSource={rows}
        keyExpr="id"
        height="100%"
        onExporting={(e) => void onErpGridExporting(e, 'audit-logs')}
        onContentReady={() => pageSearch.onGridContentReady()}
      >
        <ErpGridChrome
          storageKey={STORAGE_KEY}
          defaultPageSize={50}
          pageSizes={[25, 50, 100, 200]}
          searchPlaceholder="Search audit logs…"
          searchPanelVisible={false}
          stateStoringProps={stateStoringProps}
        />
        <Toolbar>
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
