import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import DataGrid, {
  Column,
  Editing,
  Form,
  Lookup,
  Popup,
  Selection,
  Toolbar,
  Item as GridItem,
} from 'devextreme-react/data-grid';
import { Item as FormItem, Label, RequiredRule } from 'devextreme-react/form';
import type { DataGridRef } from 'devextreme-react/data-grid';
import CustomStore from 'devextreme/data/custom_store';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import type { Account, Currency } from '../../types';
import { AccountMovementsPage } from './AccountMovementsPage';
import {
  ErpActionsColumn,
  ErpGridChrome,
  erpGridProps,
  onErpGridExporting,
  pinActionsToolbarOptions,
  useErpGridLayout,
} from '../../lib/erpDataGrid';
import { cn } from '../../lib/utils';

type AccountsView = 'accounts' | 'movements';

const STORAGE_KEY = 'ledgerline-accounts-grid-v6';
const FORCE_VISIBLE = ['code'];
const CONTROL_TYPES = [
  { value: 'receivable', text: 'Receivable' },
  { value: 'payable', text: 'Payable' },
];

function parentDisplay(item: Account | null | undefined) {
  if (!item) return '';
  return `${item.code} — ${item.name}`;
}

function parentLabel(row: Account) {
  if (!row?.parentCode) return '';
  return row.parentName ? `${row.parentCode} — ${row.parentName}` : row.parentCode;
}

export function AccountsPage() {
  const [rows, setRows] = useState<Account[]>([]);
  const [currencies, setCurrencies] = useState<Currency[]>([]);
  const [view, setView] = useState<AccountsView>('accounts');
  const [selectedAccount, setSelectedAccount] = useState<Account | null>(null);
  const editingRowIdRef = useRef<string | null>(null);
  const gridRef = useRef<DataGridRef>(null);

  const openMovements = useCallback((row: Account | undefined | null) => {
    if (!row?.id) {
      toast.message('Select an account first');
      return;
    }
    setSelectedAccount(row);
    setView('movements');
  }, []);

  const {
    layoutReady,
    pinned,
    togglePinned,
    applyPinToGrid,
    stateStoringProps,
    saveToolbarOptions,
    resetToolbarOptions,
  } = useErpGridLayout(STORAGE_KEY, gridRef, true, { forceVisibleFields: FORCE_VISIBLE });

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

  const parentStore = useMemo(
    () =>
      new CustomStore({
        key: 'id',
        useDefaultSearch: false,
        byKey: async (key: string) => {
          const res = await apiService.getAccount(String(key));
          return res.data;
        },
        load: async (loadOptions) => {
          const q = String(loadOptions.searchValue ?? '').trim();
          const res = await apiService.searchAccounts(q, {
            limit: 40,
            excludeId: editingRowIdRef.current,
          });
          return res.data;
        },
      }),
    []
  );

  const parentEditorOptions = useMemo(
    () => ({
      dataSource: parentStore,
      valueExpr: 'id',
      displayExpr: parentDisplay,
      searchEnabled: true,
      searchTimeout: 200,
      minSearchLength: 0,
      showDataBeforeSearch: true,
      showClearButton: true,
      wrapItemText: true,
      placeholder: 'Search parent by code or name…',
      noDataText: 'No accounts found',
      dropDownOptions: { width: 460, maxHeight: 300 },
    }),
    [parentStore]
  );

  const currencyEditorOptions = useMemo(
    () => ({
      dataSource: currencies,
      valueExpr: 'id',
      displayExpr: (c: Currency) => (c ? `${c.code} — ${c.name}` : ''),
      searchEnabled: true,
      searchExpr: ['code', 'name', 'sourceCode'],
      showClearButton: true,
      placeholder: 'Currency',
    }),
    [currencies]
  );

  const movementsLabel = selectedAccount
    ? `${selectedAccount.code} — ${selectedAccount.name}`
    : 'Movements';

  const tabStrip = (
    <div className="accounts-view-tabs flex items-center gap-1 border-b border-slate-200/80 bg-white px-2 py-1.5">
      <button
        type="button"
        onClick={() => setView('accounts')}
        className={cn(
          'rounded-md px-3 py-1 text-xs font-semibold tracking-wide transition',
          view === 'accounts'
            ? 'bg-brand-navy text-white shadow-sm'
            : 'text-brand-navy/70 hover:bg-slate-100 hover:text-brand-navy'
        )}
      >
        Accounts
      </button>
      <button
        type="button"
        onClick={() => openMovements(selectedAccount)}
        title={
          selectedAccount
            ? `Ledger for ${selectedAccount.code}`
            : 'Select an account (or double-click a row)'
        }
        className={cn(
          'max-w-[min(28rem,55vw)] truncate rounded-md px-3 py-1 text-xs font-semibold tracking-wide transition',
          view === 'movements'
            ? 'bg-teal-700 text-white shadow-sm'
            : selectedAccount
              ? 'text-teal-800/80 hover:bg-teal-50 hover:text-teal-900'
              : 'cursor-not-allowed text-slate-400'
        )}
      >
        {movementsLabel}
      </button>
    </div>
  );

  if (view === 'movements' && selectedAccount) {
    return (
      <div className="flex h-full min-h-0 flex-col erp-grid-host">
        {tabStrip}
        <div className="min-h-0 flex-1">
          <AccountMovementsPage
            embedded
            accountId={selectedAccount.id}
            accountCode={selectedAccount.code}
            accountName={selectedAccount.name}
          />
        </div>
      </div>
    );
  }

  if (!layoutReady) {
    return (
      <div className="flex h-full min-h-0 flex-col erp-grid-host">
        {tabStrip}
        <div className="min-h-0 flex-1" />
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col erp-grid-host accounts-form-compact">
      {tabStrip}
      <div className="min-h-0 flex-1">
      <DataGrid
        ref={gridRef}
        {...erpGridProps}
        dataSource={rows}
        keyExpr="id"
        height="100%"
        selectedRowKeys={selectedAccount?.id ? [selectedAccount.id] : []}
        onExporting={(e) => void onErpGridExporting(e, 'chart-of-accounts')}
        onSelectionChanged={(e) => {
          const row = (e.selectedRowsData?.[0] as Account | undefined) || null;
          if (row) setSelectedAccount(row);
        }}
        onRowDblClick={(e) => openMovements(e.data as Account)}
        onCellDblClick={(e) => {
          if (e.column?.type === 'buttons') return;
          openMovements(e.data as Account);
        }}
        onContentReady={(e) => {
          applyPinToGrid(e.component);
          // Never let a saved layout hide Account code
          try {
            e.component.columnOption('code', { visible: true });
            e.component.columnOption('id', { visible: false, showInColumnChooser: false });
            e.component.columnOption('parentId', { visible: false, showInColumnChooser: false });
            e.component.columnOption('currencyId', { visible: false, showInColumnChooser: false });
          } catch {
            /* ignore */
          }
        }}
        onEditingStart={(e) => {
          editingRowIdRef.current = (e.data as Account | undefined)?.id ?? null;
        }}
        onInitNewRow={(e) => {
          editingRowIdRef.current = null;
          e.data.isActive = true;
          e.data.isHeader = false;
          e.data.level = 1;
          e.data.sortOrder = 0;
        }}
        onEditCanceled={() => {
          editingRowIdRef.current = null;
        }}
        onSaved={() => {
          editingRowIdRef.current = null;
        }}
        onRowInserting={async (e) => {
          try {
            const { parentCode: _pc, currencyCode: _cc, ...payload } = e.data as any;
            await apiService.createAccount(payload);
            toast.success('Account created');
            await load();
          } catch (err: any) {
            e.cancel = true;
            toast.error(err.message || 'Create failed');
          }
        }}
        onRowUpdating={async (e) => {
          try {
            const { parentCode: _pc, currencyCode: _cc, ...payload } = e.newData as any;
            await apiService.updateAccount(e.key, payload);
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
        <ErpGridChrome
          storageKey={STORAGE_KEY}
          defaultPageSize={50}
          pageSizes={[25, 50, 100, 200, 500]}
          searchPlaceholder="Search code or name…"
          stateStoringProps={stateStoringProps}
        />
        <Selection mode="single" />
        <Editing mode="popup" allowAdding allowUpdating allowDeleting useIcons>
          <Popup
            title="Account"
            showTitle
            width={780}
            height="auto"
            maxHeight={480}
            dragEnabled
            showCloseButton
            wrapperAttr={{ class: 'ledgerline-account-popup' }}
          />
          <Form
            colCount={2}
            labelLocation="left"
            labelMode="outside"
            showRequiredMark
            showColonAfterLabel={false}
            alignItemLabels
          >
            <FormItem dataField="code" isRequired editorOptions={{ maxLength: 32, placeholder: 'e.g. 4110001' }}>
              <Label text="Code" />
              <RequiredRule message="Required" />
            </FormItem>
            <FormItem dataField="name" isRequired editorOptions={{ maxLength: 255, placeholder: 'Account name' }}>
              <Label text="Name" />
              <RequiredRule message="Required" />
            </FormItem>
            <FormItem
              dataField="parentId"
              editorType="dxSelectBox"
              editorOptions={parentEditorOptions}
              colSpan={2}
            >
              <Label text="Parent" />
            </FormItem>
            <FormItem dataField="currencyId" editorType="dxSelectBox" editorOptions={currencyEditorOptions}>
              <Label text="Currency" />
            </FormItem>
            <FormItem
              dataField="level"
              editorType="dxNumberBox"
              editorOptions={{ min: 1, max: 20, showSpinButtons: true, width: '100%' }}
            >
              <Label text="Level" />
            </FormItem>
            <FormItem dataField="isHeader" editorType="dxCheckBox">
              <Label text="Header" />
            </FormItem>
            <FormItem dataField="isActive" editorType="dxCheckBox">
              <Label text="Active" />
            </FormItem>
            <FormItem
              dataField="description"
              editorType="dxTextBox"
              colSpan={2}
              editorOptions={{ maxLength: 2000, placeholder: 'Notes (optional)' }}
            >
              <Label text="Notes" />
            </FormItem>
          </Form>
        </Editing>
        <Toolbar>
          <GridItem name="searchPanel" />
          <GridItem name="addRowButton" />
          <GridItem name="exportButton" />
          <GridItem name="columnChooserButton" />
          <GridItem widget="dxButton" location="after" options={saveToolbarOptions} />
          <GridItem widget="dxButton" location="after" options={resetToolbarOptions} />
          <GridItem widget="dxButton" location="after" options={pinActionsToolbarOptions(pinned, togglePinned)} />
          <GridItem
            widget="dxButton"
            location="after"
            options={{
              icon: 'detailslayout',
              text: 'Movements',
              hint: 'Show ledger for the selected account (or double-click a row)',
              onClick: () => {
                const keys = gridRef.current?.instance()?.getSelectedRowKeys?.() || [];
                const key = keys[0];
                const row =
                  rows.find((r) => r.id === key) ||
                  (gridRef.current?.instance()?.getSelectedRowsData?.()?.[0] as Account | undefined) ||
                  selectedAccount;
                openMovements(row);
              },
            }}
          />
          <GridItem
            widget="dxButton"
            location="after"
            options={{ icon: 'refresh', hint: 'Refresh', onClick: () => void load() }}
          />
        </Toolbar>
        <Column
          dataField="code"
          caption="Account code"
          width={130}
          fixed
          fixedPosition="left"
          allowHeaderFiltering
          allowSearch
          allowHiding={false}
          showInColumnChooser
        />
        <Column dataField="name" caption="Account name" allowHeaderFiltering allowSearch />
        <Column
          dataField="parentCode"
          caption="Parent code"
          width={120}
          allowEditing={false}
          allowHeaderFiltering
          allowSearch
        />
        <Column
          caption="Parent"
          width={220}
          allowEditing={false}
          allowSorting={false}
          allowFiltering={false}
          allowHeaderFiltering={false}
          calculateCellValue={parentLabel}
          allowExporting
        />
        <Column dataField="currencyCode" caption="Currency" width={90} allowEditing={false} allowSearch />
        {/* Internal FK fields — form-only via Editing Form; never shown/exported/chooser */}
        <Column
          dataField="parentId"
          visible={false}
          showInColumnChooser={false}
          allowExporting={false}
          allowSearch={false}
          allowEditing
        />
        <Column
          dataField="currencyId"
          visible={false}
          showInColumnChooser={false}
          allowExporting={false}
          allowSearch={false}
          allowEditing
        >
          <Lookup dataSource={currencies} valueExpr="id" displayExpr="code" allowClearing />
        </Column>
        <Column dataField="id" visible={false} showInColumnChooser={false} allowExporting={false} allowSearch={false} />
        <Column dataField="level" caption="Level" dataType="number" width={70} visible={false} />
        <Column dataField="isHeader" caption="Header" dataType="boolean" width={80} />
        <Column dataField="isActive" caption="Active" dataType="boolean" width={80} />
        <Column dataField="controlType" caption="Control" width={110} visible={false}>
          <Lookup dataSource={CONTROL_TYPES} valueExpr="value" displayExpr="text" allowClearing />
        </Column>
        <Column dataField="category" caption="Category" visible={false} />
        <Column dataField="contact" caption="Contact" visible={false} allowSearch={false} />
        <Column dataField="phone" caption="Phone" visible={false} allowSearch={false} />
        <Column dataField="email" caption="Email" visible={false} allowSearch={false} />
        <Column dataField="address" caption="Address" visible={false} allowSearch={false} />
        <Column dataField="sortOrder" caption="Sort" dataType="number" visible={false} allowSearch={false} allowExporting={false} />
        <Column dataField="description" caption="Notes" visible={false} />
        <ErpActionsColumn pinned={pinned} />
      </DataGrid>
      </div>
    </div>
  );
}
