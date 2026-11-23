import { useCallback, useState } from 'react';
import type { DataGridTypes } from 'devextreme-react/data-grid';
import {
  Button as GridButton,
  Column,
  ColumnChooser,
  Export,
  FilterRow,
  HeaderFilter,
  Pager,
  Paging,
  SearchPanel,
  StateStoring,
} from 'devextreme-react/data-grid';
import type dxDataGrid from 'devextreme/ui/data_grid';
import { exportDataGrid } from 'devextreme/excel_exporter';
import ExcelJS from 'exceljs';
import { saveAs } from 'file-saver';

/** Shared ERP DataGrid behavior — reorder, resize, chooser, pager, export, local state. */
export const erpGridProps = {
  showBorders: true,
  rowAlternationEnabled: true,
  columnAutoWidth: true,
  allowColumnResizing: true,
  allowColumnReordering: true,
  columnResizingMode: 'widget' as const,
  hoverStateEnabled: true,
  wordWrapEnabled: false,
  showColumnLines: true,
  showRowLines: true,
};

export async function onErpGridExporting(e: DataGridTypes.ExportingEvent, fileName: string) {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet('Data');
  await exportDataGrid({
    component: e.component,
    worksheet,
    autoFilterEnabled: true,
  });
  const buffer = await workbook.xlsx.writeBuffer();
  saveAs(
    new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    `${fileName}.xlsx`
  );
  e.cancel = true;
}

/** Persist Actions-column pin preference alongside grid state keys. */
export function useActionsColumnPin(storageKey: string, defaultPinned = true) {
  const pinKey = `${storageKey}:actionsPinned`;
  const [pinned, setPinned] = useState(() => {
    try {
      const raw = localStorage.getItem(pinKey);
      if (raw === null) return defaultPinned;
      return raw === '1';
    } catch {
      return defaultPinned;
    }
  });

  const togglePinned = useCallback(() => {
    setPinned((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(pinKey, next ? '1' : '0');
      } catch {
        /* ignore */
      }
      return next;
    });
  }, [pinKey]);

  const applyPinToGrid = useCallback(
    (grid: dxDataGrid | null | undefined) => {
      if (!grid) return;
      try {
        grid.columnOption('actions', {
          fixed: pinned,
          fixedPosition: pinned ? 'right' : undefined,
        });
      } catch {
        /* column may not exist yet */
      }
    },
    [pinned]
  );

  return { pinned, togglePinned, applyPinToGrid, pinKey };
}

export function ErpActionsColumn({
  pinned,
  allowDelete = true,
}: {
  pinned: boolean;
  allowDelete?: boolean;
}) {
  return (
    <Column
      type="buttons"
      name="actions"
      caption="Actions"
      width={allowDelete ? 110 : 72}
      fixed={pinned}
      fixedPosition="right"
      allowReordering={false}
      allowResizing={false}
      allowHiding={false}
      showInColumnChooser={false}
    >
      <GridButton name="edit" />
      {allowDelete ? <GridButton name="delete" /> : null}
    </Column>
  );
}

export function ErpGridChrome({
  storageKey,
  pageSizes = [25, 50, 100],
  defaultPageSize = 25,
  exportEnabled = true,
}: {
  storageKey: string;
  pageSizes?: number[];
  defaultPageSize?: number;
  exportEnabled?: boolean;
}) {
  return (
    <>
      <SearchPanel visible width={220} placeholder="Search…" />
      <FilterRow visible />
      <HeaderFilter visible />
      <ColumnChooser enabled mode="select" />
      <Paging defaultPageSize={defaultPageSize} />
      <Pager
        visible
        showPageSizeSelector
        allowedPageSizes={pageSizes}
        showInfo
        showNavigationButtons
      />
      <StateStoring enabled type="localStorage" storageKey={storageKey} />
      {exportEnabled ? <Export enabled allowExportSelectedData={false} /> : null}
    </>
  );
}

export function pinActionsToolbarOptions(pinned: boolean, onToggle: () => void) {
  return {
    icon: pinned ? 'pin' : 'unpin',
    hint: pinned ? 'Unpin Actions column' : 'Pin Actions column (stay visible when scrolling)',
    text: pinned ? 'Unpin Actions' : 'Pin Actions',
    stylingMode: 'text' as const,
    onClick: onToggle,
  };
}
