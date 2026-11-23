import { useCallback, useEffect, useState } from 'react';
import DataGrid, {
  Column,
  Editing,
  FilterRow,
  HeaderFilter,
  Lookup,
  Paging,
  SearchPanel,
  Toolbar,
  Item,
} from 'devextreme-react/data-grid';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import type { Account, Currency } from '../../types';
import { PageHeader } from '../common/PageHeader';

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

  return (
    <div>
      <PageHeader title="Chart of Accounts" subtitle="Foundational GL accounts with parent hierarchy" />
      <DataGrid
        dataSource={rows}
        keyExpr="id"
        showBorders
        height="calc(100vh - 220px)"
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
        <SearchPanel visible width={240} />
        <FilterRow visible />
        <HeaderFilter visible />
        <Paging defaultPageSize={40} />
        <Editing mode="popup" allowAdding allowUpdating allowDeleting useIcons />
        <Toolbar>
          <Item name="searchPanel" />
          <Item name="addRowButton" />
          <Item
            widget="dxButton"
            location="after"
            options={{ icon: 'refresh', onClick: () => void load() }}
          />
        </Toolbar>
        <Column dataField="code" caption="Code" width={110} validationRules={[{ type: 'required' }]} />
        <Column dataField="name" caption="Name" validationRules={[{ type: 'required' }]} />
        <Column dataField="accountType" caption="Type" width={120}>
          <Lookup dataSource={ACCOUNT_TYPES} valueExpr="value" displayExpr="text" />
        </Column>
        <Column dataField="parentId" caption="Parent" width={160}>
          <Lookup dataSource={rows} valueExpr="id" displayExpr="code" allowClearing />
        </Column>
        <Column dataField="currencyId" caption="Currency" width={120}>
          <Lookup dataSource={currencies} valueExpr="id" displayExpr="code" allowClearing />
        </Column>
        <Column dataField="currencyCode" caption="CCY" width={80} allowEditing={false} />
        <Column dataField="sortOrder" caption="Sort" dataType="number" width={80} />
        <Column dataField="isActive" caption="Active" dataType="boolean" width={90} />
        <Column dataField="description" caption="Description" />
      </DataGrid>
    </div>
  );
}
