import DataGrid from 'devextreme/ui/data_grid';

/** App-wide DevExtreme DataGrid defaults — corporate ERP density. */
DataGrid.defaultOptions({
  options: {
    scrolling: { useNative: true },
    showBorders: true,
    rowAlternationEnabled: true,
    columnAutoWidth: true,
    allowColumnResizing: true,
    allowColumnReordering: true,
    columnResizingMode: 'widget',
    hoverStateEnabled: true,
    showColumnLines: true,
    showRowLines: true,
  },
});
