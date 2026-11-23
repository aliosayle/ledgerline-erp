import { useCallback, useEffect, useState } from 'react';
import DataGrid, { Column, FilterRow, HeaderFilter, Paging, SearchPanel } from 'devextreme-react/data-grid';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import type { PermissionRow } from '../../types';
import { PageHeader } from '../common/PageHeader';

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
    <div>
      <PageHeader title="Permissions" subtitle="Catalog of grantable permissions" />
      <DataGrid dataSource={rows} keyExpr="id" showBorders height="calc(100vh - 220px)">
        <SearchPanel visible width={240} />
        <FilterRow visible />
        <HeaderFilter visible />
        <Paging defaultPageSize={40} />
        <Column dataField="name" caption="Permission" />
        <Column dataField="resource" caption="Resource" width={140} />
        <Column dataField="action" caption="Action" width={120} />
        <Column dataField="description" caption="Description" />
      </DataGrid>
    </div>
  );
}
