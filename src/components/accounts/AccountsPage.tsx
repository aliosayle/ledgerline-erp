import { useCallback, useEffect, useRef, useState } from 'react';
import DataGrid, {
  Column,
  Editing,
  Lookup,
  Toolbar,
  Item,
} from 'devextreme-react/data-grid';
import type { DataGridRef } from 'devextreme-react/data-grid';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import type { Account, Currency } from '../../types';
import {
  ErpActionsColumn,
  ErpGridChrome,
  erpGridProps,
  onErpGridExporting,
  pinActionsToolbarOptions,
  useActionsColumnPin,
} from '../../lib/erpDataGrid';

const STORAGE_KEY = 'ledgerline-accounts-grid';
const ACCOUNT_TYPES = [
  { value: 'asset', text: 'Asset' },
  { value: 'liability', text: 'Liability' },
  { value: 'equity', text: 'Equity' },
  { value: 'revenue', text: 'Revenue' },
  { value: 'expense', text: 'Expense' },
];

export function AccountsPage() {
  const [rows, setRows] = useState<Account[]>([]);
  const [currencies, setCurrencies] = useState<Currency[]>([]);
  const gridRef = useRef<DataGridRef>(null);
  const { pinned, togglePinned, applyPinToGrid } = useActionsColumnPin(STORAGE_KEY);

  const load = useCallback(async () => {
    try {
      const [a, c] = await Promise.all([apiService.getAccounts(), apiService.getCurrencies()]);
      setRows(a.data);
      setCurrencies(c.data);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load accounts');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    applyPinToGrid(gridRef.current?.instance());
  }, [pinned, applyPinToGrid, rows]);

  return (
    <div className="h-full erp-grid-host">
      <DataGrid
        ref={gridRef}
        {...erpGridProps}
        dataSource={rows}
        keyExpr="id"
        height="100%"
        onExporting={(e) => void onErpGridExporting(e, 'chart-of-accounts')}
        onContentReady={() => applyPinToGrid(gridRef.current?.instance())}
        onRowInserting={async (e) => {
          try {
            await apiService.createAccount(e.data);
            toast.success('Account created');
            await load();
          } catch (err: any) {
            e.cancel = true;
            toast.error(err.message || 'Create failed');
          }
        }}
        onRowUpdating={async (e) => {
          try {
            await apiService.updateAccount(e.key, e.newData);
            toast.success('Account updated');
            await load();
          } catch (err: any) {
            e.cancel = true;
            toast.error(err.message || 'Update failed');
          }
        }}
        onRowRemoving={async (e) => {
          try {
            await apiService.deleteAccount(e.key);
            toast.success('Account deleted');
            await load();
          } catch (err: any) {
            e.cancel = true;
            toast.error(err.message || 'Delete failed');
          }
        }}
      >
        <ErpGridChrome storageKey={STORAGE_KEY} defaultPageSize={50} pageSizes={[25, 50, 100, 200]} />
        <Editing mode="popup" allowAdding allowUpdating allowDeleting />
        <Toolbar>
          <Item name="searchPanel" />
          <Item name="addRowButton" />
          <Item name="exportButton" />
          <Item name="columnChooserButton" />
          <Item widget="dxButton" location="after" options={pinActionsToolbarOptions(pinned, togglePinned)} />
          <Item
            widget="dxButton"
            location="after"
            options={{ icon: 'refresh', onClick: () => void load() }}
          />
        </Toolbar>
        <Column dataField="code" caption="Code" width={110} fixed fixedPosition="left" validationRules={[{ type: 'required' }]} />
        <Column dataField="name" caption="Name" validationRules={[{ type: 'required' }]} />
        <Column dataField="accountType" caption="Type" width={120}>
          <Lookup dataSource={ACCOUNT_TYPES} valueExpr="value" displayExpr="text" />
        </Column>
        <Column dataField="parentId" caption="Parent" width={200}>
          <Lookup
            dataSource={rows}
            valueExpr="id"
            displayExpr={(item: Account) => (item ? `${item.code} — ${item.name}` : '')}
            allowClearing
          />
        </Column>
        <Column dataField="currencyId" caption="Currency" width={120}>
          <Lookup dataSource={currencies} valueExpr="id" displayExpr="code" allowClearing />
        </Column>
        <Column dataField="currencyCode" caption="CCY" width={80} allowEditing={false} />
        <Column dataField="sortOrder" caption="Sort" dataType="number" width={80} />
        <Column dataField="isActive" caption="Active" dataType="boolean" width={90} />
        <Column dataField="description" caption="Description" width={220} />
        <ErpActionsColumn pinned={pinned} />
      </DataGrid>
    </div>
  );
}
