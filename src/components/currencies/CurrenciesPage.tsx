import { useCallback, useEffect, useState } from 'react';
import DataGrid, {
  Column,
  Editing,
  FilterRow,
  HeaderFilter,
  Paging,
  SearchPanel,
  Toolbar,
  Item,
} from 'devextreme-react/data-grid';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import type { Currency } from '../../types';
import { PageHeader } from '../common/PageHeader';

export function CurrenciesPage() {
  const [rows, setRows] = useState<Currency[]>([]);

  const load = useCallback(async () => {
    try {
      const res = await apiService.getCurrencies();
      setRows(res.data);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load currencies');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div>
      <PageHeader title="Currencies" subtitle="Exchange-rate catalog (seeded USD / EUR / CDF / AED)" />
      <DataGrid
        dataSource={rows}
        keyExpr="id"
        showBorders
        height="calc(100vh - 220px)"
        onRowInserting={async (e) => {
          try {
            await apiService.createCurrency(e.data);
            toast.success('Currency created');
            await load();
          } catch (err: any) {
            e.cancel = true;
            toast.error(err.message || 'Create failed');
          }
        }}
        onRowUpdating={async (e) => {
          try {
            await apiService.updateCurrency(e.key, e.newData);
            toast.success('Currency updated');
            await load();
          } catch (err: any) {
            e.cancel = true;
            toast.error(err.message || 'Update failed');
          }
        }}
        onRowRemoving={async (e) => {
          try {
            await apiService.deleteCurrency(e.key);
            toast.success('Currency deleted');
          } catch (err: any) {
            e.cancel = true;
            toast.error(err.message || 'Delete failed');
          }
        }}
      >
        <SearchPanel visible width={240} />
        <FilterRow visible />
        <HeaderFilter visible />
        <Paging defaultPageSize={25} />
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
        <Column dataField="code" caption="Code" width={90} validationRules={[{ type: 'required' }]} />
        <Column dataField="name" caption="Name" validationRules={[{ type: 'required' }]} />
        <Column dataField="symbol" caption="Symbol" width={90} />
        <Column dataField="decimalPlaces" caption="Decimals" dataType="number" width={100} />
        <Column dataField="exchangeRate" caption="Rate vs base" dataType="number" format="#,##0.########" />
        <Column dataField="isBase" caption="Base" dataType="boolean" width={90} />
        <Column dataField="isActive" caption="Active" dataType="boolean" width={90} />
        <Column dataField="notes" caption="Notes" />
      </DataGrid>
    </div>
  );
}
