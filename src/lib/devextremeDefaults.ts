import DataGrid from 'devextreme/ui/data_grid';

/** App-wide DevExtreme DataGrid defaults — mirrors TON pattern. */
DataGrid.defaultOptions({
  options: {
    scrolling: { useNative: true },
    showBorders: true,
    rowAlternationEnabled: true,
    columnAutoWidth: true,
    allowColumnResizing: true,
    hoverStateEnabled: true,
  },
});
