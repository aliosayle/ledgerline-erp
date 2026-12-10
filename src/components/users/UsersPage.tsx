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
import { ErpPageSearchBar, useErpGridPageSearch } from '../../lib/erpGridPageSearch';
import { UserAccessDrawer } from './UserAccessDrawer';

const STORAGE_KEY = 'ledgerline-users-grid';

export function UsersPage() {
  const [rows, setRows] = useState<User[]>([]);
  const [roles, setRoles] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [accessUser, setAccessUser] = useState<{ id: string; username: string } | null>(null);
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
      const [usersRes, rolesRes] = await Promise.all([
        apiService.getUsers(),
        apiService.getRoles().catch(() => ({ data: [] })),
      ]);
      setRows(usersRes.data);
      setRoles(rolesRes.data || []);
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

  const auditorRole = roles.find((r) => r.code === 'auditor_readonly');
  const cashierRole = roles.find((r) => r.code === 'cashier');

  return (
    <div className="relative flex h-full min-h-0 flex-col erp-grid-host">
      <ErpPageSearchBar api={pageSearch} placeholder="Search users…" />
      <DataGrid
        ref={gridRef}
        {...erpGridProps}
        dataSource={rows}
        keyExpr="id"
        height="100%"
        onExporting={(e) => void onErpGridExporting(e, 'users')}
        onContentReady={() => {
          applyPinToGrid(gridRef.current?.instance());
          pageSearch.onGridContentReady();
        }}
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
            const isAdmin = d.role === 'admin';
            const defaultRoleIds = isAdmin
              ? roles.filter((r) => r.code === 'admin').map((r) => r.id)
              : cashierRole
                ? [cashierRole.id]
                : auditorRole
                  ? [auditorRole.id]
                  : [];
            await apiService.createUser({
              username: d.username,
              email: d.email,
              password: d.password || 'ChangeMe123!',
              firstName: d.firstName,
              lastName: d.lastName,
              role: d.role || 'user',
              department: d.department,
              // Prefer role templates; only grant admin:all for admin role string.
              permissionNames: isAdmin ? ['admin:all'] : [],
              roleIds: defaultRoleIds,
            });
            toast.success('User created — use Access to refine rights');
            await load();
          } catch (err: any) {
            e.cancel = true;
            toast.error(err.message || 'Create failed');
          }
        }}
      >
        <ErpGridChrome
          storageKey={STORAGE_KEY}
          searchPlaceholder="Search users…"
          searchPanelVisible={false}
          stateStoringProps={stateStoringProps}
        />
        <Editing mode="popup" allowAdding allowUpdating />
        <Toolbar>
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
        <Column
          caption="Roles"
          allowEditing={false}
          calculateCellValue={(row: User) => (row.roleCodes || []).join(', ')}
          width={140}
        />
        <Column dataField="department" caption="Department" />
        <Column dataField="isActive" caption="Active" dataType="boolean" width={90} />
        <Column dataField="lastLogin" caption="Last login" dataType="datetime" allowEditing={false} />
        <Column dataField="password" caption="Password" visible={false} />
        <Column
          caption="Access"
          width={100}
          allowEditing={false}
          cellRender={(cell) => (
            <button
              type="button"
              className="text-xs text-sky-700 hover:underline"
              onClick={(ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                setAccessUser({ id: cell.data.id, username: cell.data.username });
              }}
            >
              Edit access
            </button>
          )}
        />
        <ErpActionsColumn pinned={pinned} allowDelete={false} />
      </DataGrid>

      {accessUser && (
        <UserAccessDrawer
          open
          userId={accessUser.id}
          username={accessUser.username}
          onClose={() => setAccessUser(null)}
          onSaved={() => void load()}
        />
      )}
    </div>
  );
}
