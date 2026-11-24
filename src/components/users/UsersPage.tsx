import { useCallback, useEffect, useRef, useState } from 'react';
import DataGrid, { Column, Editing, Toolbar, Item } from 'devextreme-react/data-grid';
import type { DataGridRef } from 'devextreme-react/data-grid';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import type { User } from '../../types';
import {
  ErpActionsColumn,
  ErpGridChrome,
  erpGridProps,
  onErpGridExporting,
  pinActionsToolbarOptions,
  useErpGridLayout,
} from '../../lib/erpDataGrid';

const STORAGE_KEY = 'ledgerline-users-grid';

export function UsersPage() {
  const [rows, setRows] = useState<User[]>([]);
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
      const res = await apiService.getUsers();
      setRows(res.data);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load users');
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
        onExporting={(e) => void onErpGridExporting(e, 'users')}
        onContentReady={() => applyPinToGrid(gridRef.current?.instance())}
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
        <ErpGridChrome storageKey={STORAGE_KEY} stateStoringProps={stateStoringProps} />
        <Editing mode="popup" allowAdding allowUpdating />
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
        <Column dataField="username" caption="Username" fixed fixedPosition="left" validationRules={[{ type: 'required' }]} />
        <Column dataField="email" caption="Email" validationRules={[{ type: 'required' }, { type: 'email' }]} />
        <Column dataField="firstName" caption="First name" />
        <Column dataField="lastName" caption="Last name" />
        <Column dataField="role" caption="Role" />
        <Column dataField="department" caption="Department" />
        <Column dataField="isActive" caption="Active" dataType="boolean" width={90} />
        <Column dataField="lastLogin" caption="Last login" dataType="datetime" allowEditing={false} />
        <Column dataField="password" caption="Password" visible={false} />
        <ErpActionsColumn pinned={pinned} allowDelete={false} />
      </DataGrid>
    </div>
  );
}
