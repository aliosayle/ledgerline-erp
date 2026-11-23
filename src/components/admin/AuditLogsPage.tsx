import { useCallback, useEffect, useState } from 'react';
import DataGrid, {
  Column,
  FilterRow,
  HeaderFilter,
  Paging,
  SearchPanel,
  Toolbar,
  Item,
} from 'devextreme-react/data-grid';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import type { AuditLog } from '../../types';
import { PageHeader } from '../common/PageHeader';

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
    <div>
      <PageHeader title="Audit Logs" subtitle="Security and data-change trail" />
      <DataGrid dataSource={rows} keyExpr="id" showBorders height="calc(100vh - 220px)">
        <SearchPanel visible width={240} />
        <FilterRow visible />
        <HeaderFilter visible />
        <Paging defaultPageSize={50} />
        <Toolbar>
          <Item name="searchPanel" />
          <Item
            widget="dxButton"
            location="after"
            options={{ icon: 'refresh', onClick: () => void load() }}
          />
        </Toolbar>
        <Column dataField="createdAt" caption="When" dataType="datetime" width={170} sortOrder="desc" />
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
