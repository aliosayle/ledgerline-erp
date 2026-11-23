import type { DataGridTypes } from 'devextreme-react/data-grid';
import {
  ColumnChooser,
  Export,
  FilterRow,
  HeaderFilter,
  Pager,
  Paging,
  SearchPanel,
  StateStoring,
} from 'devextreme-react/data-grid';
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
