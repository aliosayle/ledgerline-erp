import { useCallback, useEffect, useState } from 'react';
import DataGrid, {
  Column,
  Editing,
  Toolbar,
  Item,
} from 'devextreme-react/data-grid';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import type { User } from '../../types';
import { ErpGridChrome, erpGridProps, onErpGridExporting } from '../../lib/erpDataGrid';

export function UsersPage() {
  const [rows, setRows] = useState<User[]>([]);

  const load = useCallback(async () => {
    try {
      const res = await apiService.getUsers();
      setRows(res.data);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load users');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="h-full">
      <DataGrid
        {...erpGridProps}
        dataSource={rows}
        keyExpr="id"
        height="calc(100vh - 120px)"
        onExporting={(e) => void onErpGridExporting(e, 'users')}
        onRowUpdating={async (e) => {
          try {
            await apiService.updateUser(e.key, { ...e.oldData, ...e.newData });
            toast.success('User updated');
            await load();
          } catch (err: any) {
            e.cancel = true;
            toast.error(err.message || 'Update failed');
          }
        }}
        onRowInserting={async (e) => {
          try {
            const d = e.data;
            await apiService.createUser({
              username: d.username,
              email: d.email,
              password: d.password || 'ChangeMe123!',
              firstName: d.firstName,
              lastName: d.lastName,
              role: d.role || 'user',
              department: d.department,
              permissionNames:
                d.role === 'admin' ? ['admin:all'] : ['currencies:read', 'accounts:read'],
            });
            toast.success('User created');
            await load();
          } catch (err: any) {
            e.cancel = true;
            toast.error(err.message || 'Create failed');
          }
        }}
      >
        <ErpGridChrome storageKey="ledgerline-users-grid" />
        <Editing mode="popup" allowAdding allowUpdating useIcons />
        <Toolbar>
          <Item name="searchPanel" />
          <Item name="addRowButton" />
          <Item name="exportButton" />
          <Item name="columnChooserButton" />
          <Item
            widget="dxButton"
            options={{ icon: 'refresh', hint: 'Refresh', onClick: () => void load() }}
            location="after"
          />
        </Toolbar>
        <Column dataField="username" caption="Username" validationRules={[{ type: 'required' }]} />
        <Column
          dataField="email"
          caption="Email"
          validationRules={[{ type: 'required' }, { type: 'email' }]}
        />
        <Column dataField="firstName" caption="First name" />
        <Column dataField="lastName" caption="Last name" />
        <Column dataField="role" caption="Role" />
        <Column dataField="department" caption="Department" />
        <Column dataField="isActive" caption="Active" dataType="boolean" />
        <Column dataField="lastLogin" caption="Last login" dataType="datetime" allowEditing={false} />
        <Column
          dataField="password"
          caption="Password (new only)"
          visible={false}
          formItem={{ visible: true }}
        />
      </DataGrid>
    </div>
  );
}
