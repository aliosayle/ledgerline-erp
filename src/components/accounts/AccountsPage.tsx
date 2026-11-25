import { useCallback, useEffect, useMemo, useRef, useState, type HTMLAttributes } from 'react';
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
import type { DataGridRef } from 'devextreme-react/data-grid';
import DxDataGrid from 'devextreme/ui/data_grid';
import { Item as FormItem, GroupItem, Label, RequiredRule } from 'devextreme-react/form';
import CustomStore from 'devextreme/data/custom_store';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import type { Account, Currency } from '../../types';
import { AccountMovementsPage } from './AccountMovementsPage';
import { SalesOrdersPage } from '../sales/SalesOrdersPage';
import { VouchersPage } from '../vouchers/VouchersPage';
import { PurchasesPage } from '../purchases/PurchasesPage';
import { JournalsPage } from '../journals/JournalsPage';
import {
  ErpActionsColumn,
  ErpGridChrome,
  erpGridProps,
  onErpGridExporting,
  pinActionsToolbarOptions,
  useErpGridLayout,
} from '../../lib/erpDataGrid';
import {
  ACCOUNT_OP_GROUPS,
  isSalesDocOp,
  type AccountOpId,
} from '../../lib/accountOperations';
import { cn } from '../../lib/utils';

type AccountsView = 'accounts' | 'movements' | 'operation';

const STORAGE_KEY = 'ledgerline-accounts-grid-v7';
const FORCE_VISIBLE = ['code', 'name', 'category', 'contact', 'phone', 'paymentDays', 'creditLimit'];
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
  const [activeOp, setActiveOp] = useState<AccountOpId | null>(null);
  const [opsOpen, setOpsOpen] = useState(false);
  const [selectedAccount, setSelectedAccount] = useState<Account | null>(null);
  const editingRowIdRef = useRef<string | null>(null);
  const gridRef = useRef<DataGridRef>(null);
  const opsMenuRef = useRef<HTMLDivElement>(null);

  const openMovements = useCallback((row: Account | undefined | null) => {
    if (!row?.id) {
      toast.message('Select an account first');
      return;
    }
    setSelectedAccount(row);
    setActiveOp(null);
    setOpsOpen(false);
    setView('movements');
  }, []);

  const openOperation = useCallback((row: Account | undefined | null, op: AccountOpId) => {
    if (!row?.id) {
      toast.message('Select an account first');
      return;
    }
    setSelectedAccount(row);
    setActiveOp(op);
    setOpsOpen(false);
    setView('operation');
  }, []);

  useEffect(() => {
    if (!opsOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (!opsMenuRef.current?.contains(e.target as Node)) setOpsOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [opsOpen]);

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
    if (view !== 'accounts') return;
    applyPinToGrid(gridRef.current?.instance());
  }, [pinned, applyPinToGrid, rows, view]);

  // display:none on the inactive nested pane breaks DX sizes — remeasure the visible one.
  useEffect(() => {
    const id = window.requestAnimationFrame(() => {
      const root = document.querySelector('.accounts-form-compact');
      if (!root) return;
      root.querySelectorAll('.dx-datagrid').forEach((node) => {
        const el = node as HTMLElement;
        if (el.offsetParent == null && el.getClientRects().length === 0) return;
        try {
          (DxDataGrid.getInstance(el) as { updateDimensions?: () => void } | undefined)?.updateDimensions?.();
        } catch {
          /* ignore */
        }
      });
      if (view === 'accounts') {
        try {
          gridRef.current?.instance()?.updateDimensions?.();
        } catch {
          /* ignore */
        }
      }
    });
    const t = window.setTimeout(() => {
      try {
        gridRef.current?.instance()?.updateDimensions?.();
      } catch {
        /* ignore */
      }
    }, 50);
    return () => {
      window.cancelAnimationFrame(id);
      window.clearTimeout(t);
    };
  }, [view]);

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
      placeholder: '',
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
      placeholder: '',
    }),
    [currencies]
  );

  const movementsLabel = selectedAccount
    ? `${selectedAccount.code} — ${selectedAccount.name}`
    : 'Movements';

  const refreshToolbarOptions = useMemo(
    () => ({
      icon: 'refresh',
      hint: 'Refresh',
      onClick: () => void load(),
    }),
    [load]
  );

  const pinToolbarOptions = useMemo(
    () => pinActionsToolbarOptions(pinned, togglePinned),
    [pinned, togglePinned]
  );

  const tabStrip = (
    <div className="accounts-view-tabs flex items-center gap-1 border-b border-slate-200/80 bg-white px-2 py-1.5">
      <button
        type="button"
        onClick={() => setView('accounts')}
        className={cn(
          'rounded-md px-3 py-1 text-xs font-semibold tracking-wide transition',
          view === 'accounts'
            ? 'bg-brand-ink text-white'
            : 'text-brand-ink/70 hover:bg-slate-100 hover:text-brand-ink'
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
            ? 'bg-brand-steel text-white'
            : selectedAccount
              ? 'text-brand-steel hover:bg-slate-100 hover:text-brand-ink'
              : 'cursor-not-allowed text-slate-400'
        )}
      >
        {movementsLabel}
      </button>
      <div className="relative" ref={opsMenuRef}>
        <button
          type="button"
          onClick={() => {
            if (!selectedAccount) {
              toast.message('Select an account first');
              return;
            }
            setOpsOpen((o) => !o);
          }}
          title={selectedAccount ? 'Account operations' : 'Select an account first'}
          className={cn(
            'rounded-md px-3 py-1 text-xs font-semibold tracking-wide transition',
            view === 'operation'
              ? 'bg-brand-steel text-white'
              : selectedAccount
                ? 'text-brand-steel hover:bg-slate-100 hover:text-brand-ink'
                : 'cursor-not-allowed text-slate-400'
          )}
        >
          {activeOp && view === 'operation'
            ? ACCOUNT_OP_GROUPS.flatMap((g) => g.items).find((i) => i.id === activeOp)?.label ||
              'Operations'
            : 'Operations ▾'}
        </button>
        {opsOpen ? (
          <div className="absolute left-0 top-full z-40 mt-1 max-h-[min(70vh,28rem)] w-56 overflow-y-auto rounded-md border border-slate-200 bg-white py-1 shadow-lg">
            {ACCOUNT_OP_GROUPS.map((group, gi) => (
              <div key={group.id}>
                {gi > 0 ? <div className="my-1 border-t border-slate-100" /> : null}
                {group.label ? (
                  <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                    ---{group.label}---
                  </div>
                ) : null}
                {group.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={cn(
                      'block w-full px-3 py-1.5 text-left text-xs font-semibold text-brand-ink hover:bg-slate-100',
                      activeOp === item.id && view === 'operation' && 'bg-slate-100'
                    )}
                    onClick={() => openOperation(selectedAccount, item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );

  const showAccounts = view === 'accounts';
  const showMovements = view === 'movements' && Boolean(selectedAccount);
  const showOperation = view === 'operation' && Boolean(selectedAccount) && Boolean(activeOp);

  // Nested keep-alive: CoA grid stays mounted when opening movements so DX search/filters
  // remain the live session — not a remount that reloads a stale stateStoring snapshot.
  return (
    <div className="flex h-full min-h-0 flex-col erp-grid-host accounts-form-compact">
      {tabStrip}

      <div
        className={cn('min-h-0 flex-1 flex flex-col', !showAccounts && 'hidden')}
        hidden={!showAccounts}
        {...(!showAccounts ? ({ inert: '' } as HTMLAttributes<HTMLDivElement>) : {})}
        aria-hidden={!showAccounts}
      >
        {!layoutReady ? (
          <div className="min-h-0 flex-1" />
        ) : (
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
              e.data.autoBillingActive = false;
              e.data.jobObligatory = false;
              e.data.departObligatory = false;
              e.data.contactObligatory = false;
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
                title="New/Edit Account Info"
                showTitle
                width={900}
                height="auto"
                dragEnabled
                showCloseButton
                wrapperAttr={{ class: 'ledgerline-account-popup atlas-account-form' }}
              />
              <Form
                colCount={2}
                labelLocation="left"
                labelMode="outside"
                showRequiredMark
                showColonAfterLabel={false}
                alignItemLabels
                minColWidth={280}
              >
                {/* Left column — primary account / commercial terms */}
                <GroupItem colCount={1} cssClass="atlas-acct-col atlas-acct-col-left">
                  <FormItem dataField="isHeader" editorType="dxCheckBox">
                    <Label text="Main" />
                  </FormItem>
                  <FormItem dataField="parentId" editorType="dxSelectBox" editorOptions={parentEditorOptions}>
                    <Label text="Main Acc#" />
                  </FormItem>
                  <FormItem
                    dataField="code"
                    isRequired
                    editorOptions={{ maxLength: 32, placeholder: '' }}
                  >
                    <Label text="ACC #" />
                    <RequiredRule message="Required" />
                  </FormItem>
                  <FormItem
                    dataField="name"
                    isRequired
                    editorOptions={{ maxLength: 255, placeholder: '' }}
                  >
                    <Label text="Name" />
                    <RequiredRule message="Required" />
                  </FormItem>
                  <FormItem dataField="currencyId" editorType="dxSelectBox" editorOptions={currencyEditorOptions}>
                    <Label text="Currency" />
                  </FormItem>
                  <FormItem dataField="priceCategory" editorOptions={{ maxLength: 64 }}>
                    <Label text="Price Category" />
                  </FormItem>
                  <FormItem
                    dataField="paymentDays"
                    editorType="dxNumberBox"
                    editorOptions={{ min: 0, max: 9999, showSpinButtons: false, width: '100%' }}
                  >
                    <Label text="Days" />
                  </FormItem>
                  <FormItem
                    dataField="creditLimit"
                    editorType="dxNumberBox"
                    editorOptions={{ min: 0, format: '#,##0.00', showSpinButtons: false, width: '100%' }}
                  >
                    <Label text="C. Limit/Salary" />
                  </FormItem>
                  <FormItem
                    dataField="discountPct"
                    editorType="dxNumberBox"
                    editorOptions={{ min: 0, max: 100, format: '#0.####', showSpinButtons: false, width: '100%' }}
                  >
                    <Label text="Disc %" />
                  </FormItem>
                  <FormItem
                    dataField="specialDiscountPct"
                    editorType="dxNumberBox"
                    editorOptions={{ min: 0, max: 100, format: '#0.####', showSpinButtons: false, width: '100%' }}
                  >
                    <Label text="Special Disc %" />
                  </FormItem>
                  <FormItem
                    dataField="startDate"
                    editorType="dxDateBox"
                    editorOptions={{
                      displayFormat: 'dd/MM/yyyy',
                      openOnFieldClick: true,
                      showClearButton: true,
                      width: '100%',
                      stylingMode: 'outlined',
                    }}
                  >
                    <Label text="Starting Date" />
                  </FormItem>
                  <FormItem
                    dataField="endDate"
                    editorType="dxDateBox"
                    editorOptions={{
                      displayFormat: 'dd/MM/yyyy',
                      openOnFieldClick: true,
                      showClearButton: true,
                      width: '100%',
                      stylingMode: 'outlined',
                    }}
                  >
                    <Label text="Closing Date" />
                  </FormItem>
                </GroupItem>

                {/* Right column — defaults / contact / bank */}
                <GroupItem colCount={1} cssClass="atlas-acct-col atlas-acct-col-right">
                  <FormItem dataField="defaultJob" editorOptions={{ maxLength: 100 }}>
                    <Label text="Default Job" />
                  </FormItem>
                  <FormItem dataField="defaultDepartment" editorOptions={{ maxLength: 100 }}>
                    <Label text="Default Depart." />
                  </FormItem>
                  <FormItem dataField="contact" editorOptions={{ maxLength: 255 }}>
                    <Label text="Contact" />
                  </FormItem>
                  <FormItem dataField="category" editorOptions={{ maxLength: 100 }}>
                    <Label text="Category" />
                  </FormItem>
                  <FormItem dataField="refNo" editorOptions={{ maxLength: 100 }}>
                    <Label text="Ref" />
                  </FormItem>
                  <FormItem dataField="address" editorOptions={{ maxLength: 500 }}>
                    <Label text="Address 1" />
                  </FormItem>
                  <FormItem dataField="link" editorOptions={{ maxLength: 500 }}>
                    <Label text="Link" />
                  </FormItem>
                  <FormItem dataField="phone" editorOptions={{ maxLength: 50 }}>
                    <Label text="Tel 1" />
                  </FormItem>
                  <FormItem dataField="regNo" editorOptions={{ maxLength: 100 }}>
                    <Label text="Reg. No" />
                  </FormItem>
                  <FormItem dataField="email" editorOptions={{ maxLength: 255 }}>
                    <Label text="E-MAIL" />
                  </FormItem>
                  <FormItem dataField="attention" editorOptions={{ maxLength: 255 }}>
                    <Label text="Attention" />
                  </FormItem>
                  <FormItem dataField="fax" editorOptions={{ maxLength: 50 }}>
                    <Label text="FAX" />
                  </FormItem>
                  <FormItem dataField="transactionType" editorOptions={{ maxLength: 64 }}>
                    <Label text="Transaction" />
                  </FormItem>
                  <FormItem dataField="bankInfo" editorOptions={{ maxLength: 255 }}>
                    <Label text="Bank Info" />
                  </FormItem>
                  <FormItem dataField="defaultBank" editorOptions={{ maxLength: 255 }}>
                    <Label text="Default Bank" />
                  </FormItem>
                </GroupItem>

                {/* Bottom row: Auto Billing | Obligatory — one spanning group so tops stay aligned */}
                <GroupItem colCount={2} colSpan={2} cssClass="atlas-acct-bottom-row">
                  <GroupItem colCount={1} caption="Auto Billing" cssClass="atlas-acct-autobill">
                    <FormItem dataField="autoBillingActive" editorType="dxCheckBox">
                      <Label text="Active" />
                    </FormItem>
                    <FormItem dataField="autoBillingJob" editorOptions={{ maxLength: 100 }}>
                      <Label text="Job" />
                    </FormItem>
                    <FormItem dataField="autoBillingLines" editorOptions={{ maxLength: 100 }}>
                      <Label text="Lines" />
                    </FormItem>
                    <FormItem dataField="autoBillingContact" editorOptions={{ maxLength: 255 }}>
                      <Label text="Contact" />
                    </FormItem>
                    <FormItem dataField="autoBillingBox" editorOptions={{ maxLength: 100 }}>
                      <Label text="Box" />
                    </FormItem>
                    <FormItem dataField="autoBillingItem" editorOptions={{ maxLength: 100 }}>
                      <Label text="Item" />
                    </FormItem>
                    <FormItem
                      dataField="autoBillingStartDate"
                      editorType="dxDateBox"
                      editorOptions={{
                        displayFormat: 'dd/MM/yyyy',
                        openOnFieldClick: true,
                        showClearButton: true,
                        width: '100%',
                      }}
                    >
                      <Label text="Start Date" />
                    </FormItem>
                    <FormItem
                      dataField="autoBillingBegCounter"
                      editorType="dxNumberBox"
                      editorOptions={{ format: '#,##0.####', showSpinButtons: false, width: '100%' }}
                    >
                      <Label text="Beg Counter" />
                    </FormItem>
                  </GroupItem>

                  <GroupItem colCount={1} cssClass="atlas-acct-flags" caption=" ">
                    <FormItem
                      dataField="jobObligatory"
                      editorType="dxCheckBox"
                      label={{ visible: false }}
                      editorOptions={{ text: 'Job Obligatory' }}
                    />
                    <FormItem
                      dataField="departObligatory"
                      editorType="dxCheckBox"
                      label={{ visible: false }}
                      editorOptions={{ text: 'Dpart. Obligatory' }}
                    />
                    <FormItem
                      dataField="contactObligatory"
                      editorType="dxCheckBox"
                      label={{ visible: false }}
                      editorOptions={{ text: 'Contact Obligatory' }}
                    />
                    <FormItem
                      dataField="isActive"
                      editorType="dxCheckBox"
                      label={{ visible: false }}
                      editorOptions={{ text: 'Account Active' }}
                    />
                  </GroupItem>
                </GroupItem>
              </Form>
            </Editing>
            <Toolbar>
              <GridItem name="searchPanel" />
              <GridItem name="addRowButton" />
              <GridItem name="exportButton" />
              <GridItem name="columnChooserButton" />
              <GridItem widget="dxButton" location="after" options={saveToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={resetToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={pinToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={refreshToolbarOptions} />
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
            <Column dataField="category" caption="Category" width={100} allowHeaderFiltering />
            <Column dataField="contact" caption="Contact" width={120} allowSearch />
            <Column dataField="phone" caption="Tel 1" width={110} allowSearch />
            <Column dataField="paymentDays" caption="Days" dataType="number" width={70} />
            <Column
              dataField="creditLimit"
              caption="C. Limit"
              dataType="number"
              width={110}
              format="#,##0.00"
            />
            <Column dataField="email" caption="E-MAIL" visible={false} showInColumnChooser allowSearch />
            <Column dataField="address" caption="Address 1" visible={false} showInColumnChooser allowSearch={false} />
            <Column dataField="priceCategory" caption="Price Category" visible={false} showInColumnChooser />
            <Column dataField="discountPct" caption="Disc %" dataType="number" visible={false} showInColumnChooser />
            <Column dataField="specialDiscountPct" caption="Special Disc %" dataType="number" visible={false} showInColumnChooser />
            <Column dataField="startDate" caption="Starting Date" dataType="date" visible={false} showInColumnChooser />
            <Column dataField="endDate" caption="Closing Date" dataType="date" visible={false} showInColumnChooser />
            <Column dataField="defaultJob" caption="Default Job" visible={false} showInColumnChooser />
            <Column dataField="defaultDepartment" caption="Default Depart." visible={false} showInColumnChooser />
            <Column dataField="refNo" caption="Ref" visible={false} showInColumnChooser />
            <Column dataField="link" caption="Link" visible={false} showInColumnChooser allowSearch={false} />
            <Column dataField="regNo" caption="Reg. No" visible={false} showInColumnChooser />
            <Column dataField="attention" caption="Attention" visible={false} showInColumnChooser allowSearch={false} />
            <Column dataField="fax" caption="FAX" visible={false} showInColumnChooser allowSearch={false} />
            <Column dataField="transactionType" caption="Transaction" visible={false} showInColumnChooser />
            <Column dataField="bankInfo" caption="Bank Info" visible={false} showInColumnChooser allowSearch={false} />
            <Column dataField="defaultBank" caption="Default Bank" visible={false} showInColumnChooser />
            <Column dataField="autoBillingActive" caption="Auto Bill Active" dataType="boolean" visible={false} showInColumnChooser />
            <Column dataField="autoBillingJob" caption="Auto Bill Job" visible={false} showInColumnChooser />
            <Column dataField="autoBillingLines" caption="Auto Bill Lines" visible={false} showInColumnChooser />
            <Column dataField="autoBillingContact" caption="Auto Bill Contact" visible={false} showInColumnChooser />
            <Column dataField="autoBillingBox" caption="Auto Bill Box" visible={false} showInColumnChooser />
            <Column dataField="autoBillingItem" caption="Auto Bill Item" visible={false} showInColumnChooser />
            <Column dataField="autoBillingStartDate" caption="Auto Bill Start" dataType="date" visible={false} showInColumnChooser />
            <Column dataField="autoBillingBegCounter" caption="Auto Bill Beg Counter" dataType="number" visible={false} showInColumnChooser />
            <Column dataField="jobObligatory" caption="Job Obligatory" dataType="boolean" visible={false} showInColumnChooser />
            <Column dataField="departObligatory" caption="Dpart. Obligatory" dataType="boolean" visible={false} showInColumnChooser />
            <Column dataField="contactObligatory" caption="Contact Obligatory" dataType="boolean" visible={false} showInColumnChooser />
            <Column
              dataField="sortOrder"
              caption="Sort"
              dataType="number"
              visible={false}
              allowSearch={false}
              allowExporting={false}
            />
            <Column dataField="description" caption="Notes" visible={false} />
            <ErpActionsColumn pinned={pinned} />
          </DataGrid>
        )}
      </div>

      {selectedAccount ? (
        <div
          className={cn('min-h-0 flex-1 flex flex-col', !showMovements && 'hidden')}
          hidden={!showMovements}
          {...(!showMovements ? ({ inert: '' } as HTMLAttributes<HTMLDivElement>) : {})}
          aria-hidden={!showMovements}
        >
          <AccountMovementsPage
            key={selectedAccount.id}
            embedded
            accountId={selectedAccount.id}
            accountCode={selectedAccount.code}
            accountName={selectedAccount.name}
          />
        </div>
      ) : null}

      {selectedAccount && activeOp && isSalesDocOp(activeOp) ? (
        <div
          className={cn('min-h-0 flex-1 flex flex-col', !(showOperation && isSalesDocOp(activeOp)) && 'hidden')}
          hidden={!(showOperation && isSalesDocOp(activeOp))}
          {...(!(showOperation && isSalesDocOp(activeOp))
            ? ({ inert: '' } as HTMLAttributes<HTMLDivElement>)
            : {})}
          aria-hidden={!(showOperation && isSalesDocOp(activeOp))}
        >
          <SalesOrdersPage
            key={`${selectedAccount.id}-${activeOp}`}
            docType={activeOp}
            customerAccountId={selectedAccount.id}
            customerCode={selectedAccount.code}
            customerName={selectedAccount.name}
          />
        </div>
      ) : null}

      {selectedAccount && activeOp && ['purchase_order', 'purchase_invoice', 'purchase_return'].includes(activeOp) ? (
        <div
          className={cn('min-h-0 flex-1 flex flex-col', !showOperation && 'hidden')}
          hidden={!showOperation}
          {...(!showOperation ? ({ inert: '' } as HTMLAttributes<HTMLDivElement>) : {})}
          aria-hidden={!showOperation}
        >
          <PurchasesPage
            key={`${selectedAccount.id}-${activeOp}`}
            docType={activeOp as 'purchase_order' | 'purchase_invoice' | 'purchase_return'}
            supplierAccountId={selectedAccount.id}
            supplierCode={selectedAccount.code}
            supplierName={selectedAccount.name}
          />
        </div>
      ) : null}

      {selectedAccount &&
      activeOp &&
      ['receipt', 'receipt_cheque', 'credit_note', 'payment', 'payment_cheque', 'debit_note'].includes(
        activeOp
      ) ? (
        <div
          className={cn('min-h-0 flex-1 flex flex-col', !showOperation && 'hidden')}
          hidden={!showOperation}
          {...(!showOperation ? ({ inert: '' } as HTMLAttributes<HTMLDivElement>) : {})}
          aria-hidden={!showOperation}
        >
          <VouchersPage
            key={`${selectedAccount.id}-${activeOp}`}
            docType={activeOp as any}
            partyAccountId={selectedAccount.id}
            partyCode={selectedAccount.code}
            partyName={selectedAccount.name}
          />
        </div>
      ) : null}

      {selectedAccount &&
      activeOp &&
      ['journal_entry', 'opening_entry', 'multi_credit', 'multi_debit'].includes(activeOp) ? (
        <div
          className={cn('min-h-0 flex-1 flex flex-col', !showOperation && 'hidden')}
          hidden={!showOperation}
          {...(!showOperation ? ({ inert: '' } as HTMLAttributes<HTMLDivElement>) : {})}
          aria-hidden={!showOperation}
        >
          <JournalsPage
            key={`${selectedAccount.id}-${activeOp}`}
            docType={activeOp as any}
            controlAccountId={selectedAccount.id}
            controlAccountCode={selectedAccount.code}
            controlAccountName={selectedAccount.name}
          />
        </div>
      ) : null}
    </div>
  );
}
