import { useCallback, useEffect, useRef, useState } from 'react';
import DataGrid, {
  Editing,
  Toolbar,
  Item,
  Column,
  Button as GridButton,
} from 'devextreme-react/data-grid';
import type { DataGridRef } from 'devextreme-react/data-grid';
import DxPopup from 'devextreme-react/popup';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import type { Currency, CurrencyRateHistoryEntry } from '../../types';
import { useAuth } from '../../contexts/AuthContext';
import {
  ErpGridChrome,
  erpGridProps,
  onErpGridExporting,
  pinActionsToolbarOptions,
  useErpGridLayout,
} from '../../lib/erpDataGrid';
import { ErpPageSearchBar, useErpGridPageSearch } from '../../lib/erpGridPageSearch';

const STORAGE_KEY = 'ledgerline-currencies-grid-v2';

function formatRate(n: number | null | undefined): string {
  if (n == null || Number.isNaN(Number(n))) return '—';
  return Number(n).toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 8,
  });
}

function formatChangedAt(value: string | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString();
}

export function CurrenciesPage() {
  const { hasAnyPermission, isAdmin } = useAuth();
  const canView =
    isAdmin() || hasAnyPermission(['currencies:view_list', 'currencies:read'] as any);
  const canEdit =
    isAdmin() ||
    hasAnyPermission([
      'currencies:create',
      'currencies:edit',
      'currencies:delete',
      'currencies:write',
    ] as any);
  const canDelete =
    isAdmin() || hasAnyPermission(['currencies:delete', 'currencies:write'] as any);

  const [rows, setRows] = useState<Currency[]>([]);
  const [historyCurrency, setHistoryCurrency] = useState<Currency | null>(null);
  const [historyRows, setHistoryRows] = useState<CurrencyRateHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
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
      const res = await apiService.getCurrencies();
      setRows(res.data);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load currencies');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    applyPinToGrid(gridRef.current?.instance());
  }, [pinned, applyPinToGrid, rows]);

  const openHistory = useCallback(async (currency: Currency) => {
    if (!currency?.id) return;
    setHistoryCurrency(currency);
    setHistoryRows([]);
    setHistoryLoading(true);
    try {
      const res = await apiService.getCurrencyRateHistory(currency.id);
      setHistoryRows(res.data || []);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load rate history');
      setHistoryCurrency(null);
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  if (!layoutReady) {
    return <div className="h-full erp-grid-host" />;
  }

  const actionsWidth = 52 + (canEdit ? 36 : 0) + (canDelete ? 36 : 0) + (canView ? 36 : 0);

  return (
    <div className="flex h-full min-h-0 flex-col erp-grid-host">
      <ErpPageSearchBar api={pageSearch} placeholder="Search code or name…" />
      <DataGrid
        ref={gridRef}
        {...erpGridProps}
        dataSource={rows}
        keyExpr="id"
        height="100%"
        onExporting={(e) => void onErpGridExporting(e, 'currencies')}
        onContentReady={() => {
          applyPinToGrid(gridRef.current?.instance());
          pageSearch.onGridContentReady();
        }}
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
            await load();
          } catch (err: any) {
            e.cancel = true;
            toast.error(err.message || 'Delete failed');
          }
        }}
      >
        <ErpGridChrome
          storageKey={STORAGE_KEY}
          searchPlaceholder="Search code or name…"
          searchPanelVisible={false}
          stateStoringProps={stateStoringProps}
        />
        <Editing
          mode="popup"
          allowAdding={canEdit}
          allowUpdating={canEdit}
          allowDeleting={canDelete}
          useIcons
        />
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
        <Column dataField="code" caption="Currency code" width={110} fixed fixedPosition="left" validationRules={[{ type: 'required' }]} />
        <Column dataField="name" caption="Currency name" validationRules={[{ type: 'required' }]} />
        <Column dataField="symbol" caption="Symbol" width={90} />
        <Column dataField="sourceCode" caption="Source code" width={110} />
        <Column dataField="decimalPlaces" caption="Decimals" dataType="number" width={100} />
        <Column dataField="exchangeRate" caption="Rate vs base" dataType="number" format="#,##0.########" />
        <Column dataField="secondaryRate" caption="Secondary rate" dataType="number" format="#,##0.########" width={130} />
        <Column dataField="isBase" caption="Base" dataType="boolean" width={90} />
        <Column dataField="isActive" caption="Active" dataType="boolean" width={90} />
        <Column dataField="notes" caption="Notes" width={220} />
        <Column
          type="buttons"
          name="actions"
          caption="Actions"
          width={actionsWidth}
          fixed={pinned}
          fixedPosition="right"
          allowReordering={false}
          allowResizing={false}
          allowHiding={false}
          showInColumnChooser={false}
        >
          {canEdit ? <GridButton name="edit" icon="edit" hint="Edit" text="" /> : null}
          {canDelete ? <GridButton name="delete" icon="trash" hint="Delete" text="" /> : null}
          {canView ? (
            <GridButton
              hint="Rate history"
              icon="clock"
              text=""
              onClick={(e) => void openHistory(e.row?.data as Currency)}
            />
          ) : null}
        </Column>
      </DataGrid>

      <DxPopup
        visible={Boolean(historyCurrency)}
        onHiding={() => {
          setHistoryCurrency(null);
          setHistoryRows([]);
        }}
        dragEnabled
        showCloseButton
        showTitle
        title={
          historyCurrency
            ? `Rate history — ${historyCurrency.code}`
            : 'Rate history'
        }
        width={720}
        height={480}
        wrapperAttr={{ class: 'atlas-currency-rate-history-popup' }}
      >
        <div className="flex h-full min-h-0 flex-col gap-2 p-1">
          {historyLoading ? (
            <div className="text-sm text-muted-foreground px-2 py-4">Loading…</div>
          ) : historyRows.length === 0 ? (
            <div className="text-sm text-muted-foreground px-2 py-4">No rate changes recorded.</div>
          ) : (
            <DataGrid
              dataSource={historyRows}
              keyExpr="id"
              showBorders
              columnAutoWidth
              rowAlternationEnabled
              height="100%"
              paging={{ pageSize: 25 }}
              sorting={{ mode: 'none' }}
            >
              <Column
                dataField="changedAt"
                caption="Changed at"
                width={170}
                cellRender={(cell) => formatChangedAt(cell.value)}
              />
              <Column
                caption="Rate"
                calculateCellValue={(row: CurrencyRateHistoryEntry) =>
                  `${formatRate(row.oldRate)} → ${formatRate(row.newRate)}`
                }
                width={180}
              />
              <Column
                caption="Secondary"
                calculateCellValue={(row: CurrencyRateHistoryEntry) => {
                  if (row.oldSecondaryRate == null && row.newSecondaryRate == null) return '—';
                  return `${formatRate(row.oldSecondaryRate)} → ${formatRate(row.newSecondaryRate)}`;
                }}
                width={160}
              />
              <Column
                dataField="changedByUsername"
                caption="Changed by"
                width={120}
                cellRender={(cell) => cell.value || '—'}
              />
              <Column dataField="note" caption="Note" />
            </DataGrid>
          )}
        </div>
      </DxPopup>
    </div>
  );
}
