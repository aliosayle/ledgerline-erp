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
import { ErpPageSearchBar, useErpGridPageSearch } from '../../lib/erpGridPageSearch';
import { useAuth } from '../../contexts/AuthContext';

export type MasterPageKind = 'jobs' | 'departments' | 'contacts' | 'transaction_scopes';

const LABELS: Record<MasterPageKind, string> = {
  jobs: 'jobs',
  departments: 'departments',
  contacts: 'contacts',
  transaction_scopes: 'transaction-scopes',
};

const KIND_RESOURCE: Record<MasterPageKind, string> = {
  jobs: 'masters_jobs',
  departments: 'masters_departments',
  contacts: 'masters_contacts',
  transaction_scopes: 'masters_scopes',
};

export function VoucherMasterPage({ kind }: { kind: MasterPageKind }) {
  const { hasAnyPermission } = useAuth();
  const resource = KIND_RESOURCE[kind];
  const canCreate = hasAnyPermission([`${resource}:create`, 'masters:write'] as any);
  const canEdit = hasAnyPermission([`${resource}:edit`, 'masters:write'] as any);
  const canDelete = hasAnyPermission([`${resource}:delete`, 'masters:write'] as any);
  const storageKey = `ledgerline-master-${kind}-grid-v1`;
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
  } = useErpGridLayout(storageKey, gridRef);
  const pageSearch = useErpGridPageSearch(gridRef);
  const searchPlaceholder = `Search ${kind.replace(/_/g, ' ')}…`;

  const load = useCallback(async () => {
    try {
      const res = await apiService.getMasters(kind);
      setRows(res.data || []);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load');
    }
  }, [kind]);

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
    <div className="flex h-full min-h-0 flex-col erp-grid-host">
      <ErpPageSearchBar api={pageSearch} placeholder={searchPlaceholder} />
      <DataGrid
        ref={gridRef}
        {...erpGridProps}
        dataSource={rows}
        keyExpr="id"
        height="100%"
        onExporting={(e) => void onErpGridExporting(e, LABELS[kind])}
        onContentReady={() => {
          applyPinToGrid(gridRef.current?.instance());
          pageSearch.onGridContentReady();
        }}
        onRowInserting={async (e) => {
          try {
            await apiService.createMaster(kind, e.data);
            toast.success('Created');
            await load();
          } catch (err: any) {
            e.cancel = true;
            toast.error(err.message || 'Create failed');
          }
        }}
        onRowUpdating={async (e) => {
          try {
            await apiService.updateMaster(kind, e.key, e.newData);
            toast.success('Updated');
            await load();
          } catch (err: any) {
            e.cancel = true;
            toast.error(err.message || 'Update failed');
          }
        }}
        onRowRemoving={async (e) => {
          try {
            await apiService.deleteMaster(kind, e.key);
            toast.success('Deleted');
            await load();
          } catch (err: any) {
            e.cancel = true;
            toast.error(err.message || 'Delete failed');
          }
        }}
      >
        <ErpGridChrome
          storageKey={storageKey}
          searchPlaceholder={searchPlaceholder}
          searchPanelVisible={false}
          stateStoringProps={stateStoringProps}
        />
        <Editing
          mode="popup"
          allowAdding={canCreate}
          allowUpdating={canEdit}
          allowDeleting={canDelete}
        />
        <Toolbar>
          {canCreate ? <Item name="addRowButton" /> : null}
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

        {kind === 'transaction_scopes' ? (
          <Column dataField="code" caption="Code" width={100} fixed fixedPosition="left" validationRules={[{ type: 'required' }]} />
        ) : (
          <Column dataField="code" caption="Code" width={100} fixed fixedPosition="left" />
        )}
        <Column dataField="name" caption="Name" validationRules={[{ type: 'required' }]} />

        {kind === 'contacts' && (
          <>
            <Column dataField="company" caption="Company" width={140} />
            <Column dataField="jobDescr" caption="Job descr" width={120} />
            <Column dataField="cell" caption="Cell" width={110} />
            <Column dataField="workPhone" caption="Work phone" width={110} />
            <Column dataField="email" caption="Email" width={160} />
            <Column dataField="address1" caption="Address" width={160} />
          </>
        )}

        {(kind === 'jobs' || kind === 'departments') && (
          <>
            <Column dataField="budgetIncome" caption="Budget in" dataType="number" width={110} />
            <Column dataField="budgetExpense" caption="Budget out" dataType="number" width={110} />
            <Column dataField="perc" caption="%" dataType="number" width={80} />
          </>
        )}
        {kind === 'jobs' && (
          <>
            <Column dataField="startDate" caption="Start" dataType="date" width={110} />
            <Column dataField="endDate" caption="End" dataType="date" width={110} />
          </>
        )}
        {kind === 'departments' && (
          <>
            <Column dataField="cat1" caption="Cat1" width={100} />
            <Column dataField="cat2" caption="Cat2" width={100} />
            <Column dataField="cat3" caption="Cat3" width={100} />
          </>
        )}

        <Column dataField="sourceId" caption="Minerva ID" width={100} />
        <Column dataField="isActive" caption="Active" dataType="boolean" width={80} />
        <Column dataField="notes" caption="Notes" width={180} />
        <ErpActionsColumn pinned={pinned} />
      </DataGrid>
    </div>
  );
}

export function JobsPage() {
  return <VoucherMasterPage kind="jobs" />;
}
export function DepartmentsPage() {
  return <VoucherMasterPage kind="departments" />;
}
export function ContactsPage() {
  return <VoucherMasterPage kind="contacts" />;
}
export function TransactionScopesPage() {
  return <VoucherMasterPage kind="transaction_scopes" />;
}
