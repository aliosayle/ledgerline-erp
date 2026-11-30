import type { ReactNode } from 'react';
import type { DataGridTypes } from 'devextreme-react/data-grid';
import { FilterRow } from 'devextreme-react/data-grid';
import type dxDataGrid from 'devextreme/ui/data_grid';
import SelectBox from 'devextreme/ui/select_box';
import { cn } from './utils';

/** Always-on column filter row for atlas-so line item grids (no toolbar search). */
export function AtlasSoLinesFilter() {
  return <FilterRow visible applyFilter="auto" showOperationChooser={false} />;
}

/**
 * Lookup columns otherwise render a SelectBox in the filter row.
 * Force a plain TextBox so users can type contains-filters (code / description text).
 * Style all filter editors as search (placeholder + search icon), not data-entry fields.
 */
export function prepareLinesFilterEditors(e: DataGridTypes.EditorPreparingEvent): void {
  if (e.parentType !== 'filterRow') return;
  const field = String(e.dataField || '');
  if (field === 'itemCode' || field === 'accountId' || field === 'accountCode' || field === 'warehouse') {
    e.editorName = 'dxTextBox';
  }
  e.editorOptions = {
    ...(e.editorOptions || {}),
    placeholder: e.editorOptions?.placeholder || 'Search…',
    mode: e.editorName === 'dxNumberBox' ? e.editorOptions?.mode : 'text',
    showClearButton: true,
    valueChangeEvent: 'input',
    stylingMode: 'filled',
    buttons: [
      {
        name: 'searchHint',
        location: 'before',
        options: {
          icon: 'search',
          stylingMode: 'text',
          disabled: true,
          focusStateEnabled: false,
          activeStateEnabled: false,
          hoverStateEnabled: false,
          tabIndex: -1,
          elementAttr: { class: 'atlas-so-filter-search-btn', title: 'Column filter' },
        },
      },
      ...((e.editorOptions?.buttons as any[]) || []).filter((b) => b?.name !== 'searchHint'),
    ],
  };
}

/** Labeled dense field used across ATLAS document forms. */
export function atlasSoField(label: string, child: ReactNode, className?: string) {
  return (
    <label className={cn('atlas-so-field', className)}>
      <span className="atlas-so-label">{label}</span>
      <span className="atlas-so-control">{child}</span>
    </label>
  );
}

/** Column header with an inline + (no dedicated toolbar strip). */
export function atlasSoAddLineHeader(
  caption: string,
  onAdd: () => void,
  opts?: { disabled?: boolean; title?: string }
) {
  return (
    <div className="atlas-so-col-head">
      <span className="atlas-so-col-head-label">{caption}</span>
      {opts?.disabled ? null : (
        <button
          type="button"
          className="atlas-so-add-btn"
          title={opts?.title || 'Add line'}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onAdd();
          }}
        >
          +
        </button>
      )}
    </div>
  );
}

/** Normalize Lookup setCellValue payloads (string key or full stock row). */
export function normalizeStockCode(value: unknown): string {
  if (value == null || value === '') return '';
  if (typeof value === 'object') {
    const row = value as { itemCode?: string | null };
    return String(row.itemCode || '').trim();
  }
  return String(value).trim();
}

/** Display label for stock ITEM cells / lookup rows: "CODE — Description". */
export function formatStockItemLabel(
  itemCode?: string | null,
  description?: string | null
): string {
  const code = String(itemCode || '').trim();
  if (!code) return '';
  const desc = String(description || '').trim();
  return desc ? `${code} — ${desc}` : code;
}

/** Lookup displayExpr that tolerates object rows or raw itemCode strings. */
export function stockLookupDisplayExpr(
  row: { itemCode?: string | null; description?: string | null } | string | null | undefined,
  cache?: Map<string, { itemCode?: string | null; description?: string | null }>
): string {
  if (row == null || row === '') return '';
  if (typeof row === 'string') {
    const cached = cache?.get(row.trim());
    if (cached) return formatStockItemLabel(cached.itemCode || row, cached.description);
    return row.trim();
  }
  return formatStockItemLabel(row.itemCode, row.description);
}

/** Non-edit cell text from the line row (avoids Lookup byKey blank-on-blur). */
export function stockLineDisplayValue(rowData: {
  itemCode?: string | null;
  description?: string | null;
}): string {
  return formatStockItemLabel(rowData?.itemCode, rowData?.description);
}

export function isStockLineEmpty(row: {
  itemCode?: string | null;
  description?: string | null;
  qty?: number | null;
  frac?: number | null;
  price?: number | null;
  lineTotal?: number | null;
}): boolean {
  const code = String(row.itemCode || '').trim();
  const desc = String(row.description || '').trim();
  const qty = Number(row.qty) || 0;
  const frac = Number(row.frac) || 0;
  const price = Number(row.price) || 0;
  const total = Number(row.lineTotal) || 0;
  return !code && !desc && qty === 0 && frac === 0 && price === 0 && total === 0;
}

export function isGlLineEmpty(row: {
  accountId?: string | null;
  accountCode?: string | null;
  debit?: number | null;
  credit?: number | null;
  note?: string | null;
}): boolean {
  const code = String(row.accountCode || '').trim();
  const id = String(row.accountId || '').trim();
  const note = String(row.note || '').trim();
  const debit = Number(row.debit) || 0;
  const credit = Number(row.credit) || 0;
  return !code && !id && !note && debit === 0 && credit === 0;
}

/** Confirm delete only when the line has content. */
export function confirmLineDeleteIfNeeded(isEmpty: boolean, label = 'this line'): boolean {
  if (isEmpty) return true;
  return window.confirm(`Delete ${label}?`);
}

export type LinesArrowOpts = {
  isPosted?: boolean;
  /** Focus this field on a newly appended row (ITEM / Account). */
  leftmostDataField: string;
  /**
   * Columns where Enter opens the lookup dropdown.
   * Defaults to `[leftmostDataField]`.
   * (Arrow Down never opens the list — it moves / appends a row.)
   */
  lookupDataFields?: string[];
  /** @deprecated use lookupDataFields */
  dropdownDataFields?: string[];
  /** Append a blank line; return the new 0-based visible row index. */
  onAppend: () => number;
};

function lookupFields(opts: LinesArrowOpts): string[] {
  if (opts.lookupDataFields?.length) return opts.lookupDataFields;
  if (opts.dropdownDataFields?.length) return opts.dropdownDataFields;
  return [opts.leftmostDataField];
}

function focusedCellPos(grid: dxDataGrid): { rowIndex: number; columnIndex: number } | null {
  const nav = (grid as any).getController?.('keyboardNavigation');
  const pos = nav?._focusedCellPosition as { rowIndex?: number; columnIndex?: number } | undefined;
  if (!pos || pos.rowIndex == null || pos.columnIndex == null) return null;
  return { rowIndex: pos.rowIndex, columnIndex: pos.columnIndex };
}

function dataRowCount(grid: dxDataGrid): number {
  return grid.getVisibleRows().filter((r) => r.rowType === 'data').length;
}

function focusEditCell(
  grid: dxDataGrid,
  rowIndex: number,
  dataFieldOrCol: string | number,
  retries = 0
) {
  const run = () => {
    const rows = dataRowCount(grid);
    if (rowIndex >= rows && retries < 12) {
      window.setTimeout(() => focusEditCell(grid, rowIndex, dataFieldOrCol, retries + 1), 40);
      return;
    }
    try {
      const el = grid.getCellElement(rowIndex, dataFieldOrCol as any);
      if (el) grid.focus(el as any);
      grid.editCell(rowIndex, dataFieldOrCol as any);
    } catch {
      if (retries < 12) {
        window.setTimeout(() => focusEditCell(grid, rowIndex, dataFieldOrCol, retries + 1), 40);
        return;
      }
      try {
        grid.editCell(rowIndex, 0);
      } catch {
        /* ignore */
      }
    }
  };
  requestAnimationFrame(() => requestAnimationFrame(run));
}

function columnField(grid: dxDataGrid, columnIndex: number): string {
  try {
    const col = grid.getVisibleColumns()?.[columnIndex] as { dataField?: string } | undefined;
    return String(col?.dataField || '');
  } catch {
    return '';
  }
}

function visibleEditableColumnIndexes(grid: dxDataGrid): number[] {
  const cols = grid.getVisibleColumns() || [];
  const out: number[] = [];
  cols.forEach((col: any, index: number) => {
    if (col?.type === 'buttons' || col?.command) return;
    if (col?.allowEditing === false) return;
    if (col?.visible === false) return;
    // Skip calculated display-only totals when allowEditing false already covered
    out.push(index);
  });
  return out;
}

function openLookupInCell(grid: dxDataGrid, rowIndex: number, dataField: string) {
  try {
    grid.editCell(rowIndex, dataField);
  } catch {
    /* ignore */
  }
  const tryOpen = () => {
    try {
      const cell = grid.getCellElement(rowIndex, dataField) as HTMLElement | undefined;
      const node = cell?.querySelector?.('.dx-selectbox, .dx-dropdowneditor, .dx-texteditor');
      if (!node) return false;
      const dx = SelectBox.getInstance(node as Element) as
        | { open?: () => void; option?: (n: string, v?: unknown) => unknown }
        | undefined;
      if (dx?.open) {
        dx.open();
        return true;
      }
      if (dx?.option) {
        dx.option('opened', true);
        return true;
      }
    } catch {
      /* ignore */
    }
    return false;
  };
  requestAnimationFrame(() => {
    if (!tryOpen()) requestAnimationFrame(() => tryOpen());
  });
}

function openEditorDropdown(editor: any): boolean {
  if (!editor) return false;
  try {
    if (isLookupListVisible()) return true;
    if (typeof editor.open === 'function') {
      editor.open();
      return true;
    }
    editor.option?.('opened', true);
    return true;
  } catch {
    return false;
  }
}

/**
 * True only when the lookup shows real list rows in the viewport.
 * DX often leaves a tiny empty popup shell (or off-screen recycled items) —
 * that must NOT swallow navigation keys.
 */
function isLookupListVisible(): boolean {
  const items = document.querySelectorAll(
    '.dx-overlay-wrapper:not(.dx-state-invisible) .dx-list-item, .dx-selectbox-popup-wrapper:not(.dx-state-invisible) .dx-list-item'
  );
  const vh = window.innerHeight || 800;
  for (const item of items) {
    const r = (item as HTMLElement).getBoundingClientRect();
    if (r.width > 8 && r.height > 8 && r.bottom > 0 && r.top < vh) return true;
  }
  return false;
}

function closeEditorDropdown(editor: any) {
  try {
    if (typeof editor?.close === 'function') editor.close();
    else editor?.option?.('opened', false);
  } catch {
    /* ignore */
  }
}

/** Where to put the caret after horizontal arrow navigation into a cell. */
type CaretMode = 'start' | 'end' | 'select';
let pendingCaretMode: CaretMode | null = null;

function resolveEditorInput(editor?: any, element?: HTMLElement | null): HTMLInputElement | null {
  try {
    const el =
      (typeof editor?.element === 'function' ? editor.element() : editor?.element) || element;
    const fromEditor =
      editor?._$textEditorInputElement?.[0] || el?.querySelector?.('input.dx-texteditor-input');
    return (
      (fromEditor as HTMLInputElement | undefined) ||
      (element?.querySelector?.('input.dx-texteditor-input') as HTMLInputElement | null) ||
      (document.activeElement as HTMLInputElement | null)
    );
  } catch {
    return null;
  }
}

function placeCaretInInput(input: HTMLInputElement | null | undefined, mode: CaretMode): boolean {
  if (!input || input.selectionStart == null) return false;
  try {
    const len = String(input.value ?? '').length;
    if (mode === 'select' && len > 0 && typeof input.select === 'function') {
      input.select();
      return true;
    }
    const pos = mode === 'end' ? len : 0;
    input.setSelectionRange(pos, pos);
    return true;
  } catch {
    return false;
  }
}

function placeEditorCaret(editor: any, mode: CaretMode, element?: HTMLElement | null) {
  const run = () => placeCaretInInput(resolveEditorInput(editor, element), mode);
  if (!run()) requestAnimationFrame(() => run());
  window.setTimeout(run, 0);
  window.setTimeout(run, 40);
  window.setTimeout(run, 120);
}

function selectEditorContents(editor: any, element?: HTMLElement | null) {
  placeEditorCaret(editor, 'select', element);
}

function stopKey(args: any) {
  args?.event?.preventDefault?.();
  args?.event?.stopPropagation?.();
  args?.event?.stopImmediatePropagation?.();
}

/**
 * Commit in-progress editor text/number into the grid BEFORE leaving the cell.
 * Arrow navigation previously called closeEditCell() alone and dropped uncommitted input.
 */
function flushEditorValueToGrid(
  grid: dxDataGrid,
  editor: any | null | undefined,
  dataField: string | null | undefined,
  rowIndex: number
): void {
  if (!editor || !dataField || rowIndex < 0) return;
  try {
    const name = String(editor.NAME || '');
    const el = typeof editor.element === 'function' ? editor.element() : editor.element;
    const input = (el?.querySelector?.('input.dx-texteditor-input') ||
      (document.activeElement as HTMLElement | null)) as HTMLInputElement | null;

    if (name === 'dxSelectBox' || name === 'dxLookup' || name === 'dxDropDownBox' || name === 'dxTagBox') {
      const v = editor.option('value');
      if (v !== undefined) grid.cellValue(rowIndex, dataField, v);
      return;
    }

    const raw = input && 'value' in input ? String(input.value ?? '') : null;

    if (name === 'dxNumberBox') {
      if (raw == null) {
        grid.cellValue(rowIndex, dataField, editor.option('value'));
        return;
      }
      const trimmed = raw.trim().replace(/,/g, '');
      if (trimmed === '' || trimmed === '-' || trimmed === '.' || trimmed === '-.') {
        grid.cellValue(rowIndex, dataField, null);
        try {
          editor.option('value', null);
        } catch {
          /* ignore */
        }
        return;
      }
      const n = Number(trimmed);
      if (!Number.isNaN(n)) {
        try {
          editor.option('value', n);
        } catch {
          /* ignore */
        }
        grid.cellValue(rowIndex, dataField, n);
      }
      return;
    }

    // Text / date (string) editors — prefer live input so mid-type text is kept.
    if (raw != null) {
      try {
        editor.option('value', raw);
      } catch {
        /* ignore */
      }
      grid.cellValue(rowIndex, dataField, raw);
      return;
    }
    grid.cellValue(rowIndex, dataField, editor.option('value'));
  } catch {
    /* ignore */
  }
}

function closeEditCellSaving(
  grid: dxDataGrid,
  editor?: any | null,
  dataField?: string | null,
  rowIndex?: number | null
) {
  if (editor && dataField != null && rowIndex != null && rowIndex >= 0) {
    flushEditorValueToGrid(grid, editor, dataField, rowIndex);
  }
  try {
    grid.closeEditCell();
  } catch {
    /* ignore */
  }
}

/**
 * Arrow Up/Down while editing or focused in the lines grid.
 * Arrow Down always moves down / appends a row (never opens lookup).
 * New rows focus leftmostDataField (ITEM / Account).
 */
export function navigateLinesArrow(
  grid: dxDataGrid,
  key: string,
  opts: LinesArrowOpts,
  activeDataField?: string | null,
  editor?: any | null,
  rowIndexHint?: number | null
): boolean {
  if (opts.isPosted) return false;
  if (key !== 'ArrowDown' && key !== 'ArrowUp') return false;

  const pos = focusedCellPos(grid);
  const rowIndex = rowIndexHint != null && rowIndexHint >= 0 ? rowIndexHint : pos?.rowIndex;
  if (rowIndex == null || rowIndex < 0) return false;

  const rows = dataRowCount(grid);
  if (rows <= 0) return false;

  const field = activeDataField || (pos ? columnField(grid, pos.columnIndex) : '') || opts.leftmostDataField;

  if (key === 'ArrowUp') {
    if (rowIndex <= 0) return false;
    closeEditCellSaving(grid, editor, field, rowIndex);
    focusEditCell(grid, rowIndex - 1, field || opts.leftmostDataField);
    return true;
  }

  // ArrowDown — same column below, or append + focus ITEM/Account
  if (rowIndex < rows - 1) {
    closeEditCellSaving(grid, editor, field, rowIndex);
    focusEditCell(grid, rowIndex + 1, field || opts.leftmostDataField);
    return true;
  }

  closeEditCellSaving(grid, editor, field, rowIndex);
  const newIndex = opts.onAppend();
  focusEditCell(grid, newIndex, opts.leftmostDataField);
  return true;
}

/** Move to previous/next editable column on the same row. */
export function navigateLinesHorizontal(
  grid: dxDataGrid,
  direction: -1 | 1,
  opts: LinesArrowOpts,
  activeDataField?: string | null,
  rowIndexHint?: number | null,
  editor?: any | null
): boolean {
  if (opts.isPosted) return false;
  const pos = focusedCellPos(grid);
  const rowIndex = rowIndexHint != null && rowIndexHint >= 0 ? rowIndexHint : pos?.rowIndex;
  if (rowIndex == null || rowIndex < 0) return false;

  const cols = (grid.getVisibleColumns() || []) as any[];
  const editableIdx: number[] = [];
  const editableFields: (string | number)[] = [];
  cols.forEach((col, index) => {
    if (col?.type === 'buttons' || col?.command) return;
    if (col?.allowEditing === false) return;
    if (col?.visible === false) return;
    editableIdx.push(index);
    editableFields.push(col?.dataField || index);
  });
  if (!editableFields.length) return false;

  let from = -1;
  if (activeDataField) {
    from = editableFields.findIndex((f) => f === activeDataField);
  }
  if (from < 0 && pos?.columnIndex != null) {
    from = editableIdx.indexOf(pos.columnIndex);
  }
  if (from < 0) from = 0;

  const next = from + direction;
  if (next < 0 || next >= editableFields.length) return false;

  // Left → previous cell with caret at end; Right → next cell with caret at start.
  const caretMode: CaretMode = direction === -1 ? 'end' : 'start';
  pendingCaretMode = caretMode;
  closeEditCellSaving(grid, editor, activeDataField || String(editableFields[from] || ''), rowIndex);
  focusEditCell(grid, rowIndex, editableFields[next]);
  // Retry caret placement — NumberBox/SelectBox often steal focus briefly after editCell.
  const tryPlace = () => {
    const active = document.activeElement as HTMLInputElement | null;
    if (active && active.selectionStart != null) {
      pendingCaretMode = null;
      return placeCaretInInput(active, caretMode);
    }
    const editing = document.querySelector(
      '.dx-datagrid .dx-editor-cell input.dx-texteditor-input, .dx-datagrid .dx-focused input.dx-texteditor-input, .dx-datagrid .dx-texteditor-input:focus'
    ) as HTMLInputElement | null;
    if (editing && editing.selectionStart != null) {
      try {
        editing.focus();
      } catch {
        /* ignore */
      }
      pendingCaretMode = null;
      return placeCaretInInput(editing, caretMode);
    }
    return false;
  };
  for (const ms of [0, 40, 80, 150, 250]) {
    window.setTimeout(() => {
      if (pendingCaretMode === caretMode || pendingCaretMode == null) tryPlace();
    }, ms);
  }
  return true;
}

function eventKey(e: any): string {
  if (e?.key) return String(e.key);
  return String(e?.event?.key || '');
}

function caretEdgeState(input: HTMLInputElement | null | undefined): {
  atStart: boolean;
  atEnd: boolean;
  allSelected: boolean;
} {
  if (!input || input.selectionStart == null) {
    return { atStart: false, atEnd: false, allSelected: false };
  }
  const start = input.selectionStart;
  const end = input.selectionEnd ?? start;
  const len = String(input.value ?? '').length;
  return {
    atStart: start === end && start === 0,
    atEnd: start === end && start === len,
    allSelected: len > 0 && start === 0 && end === len,
  };
}

/** DataGrid onKeyDown — when cell focused (may not be editing yet). */
export function handleLinesArrowKey(e: DataGridTypes.KeyDownEvent, opts: LinesArrowOpts): void {
  const key = eventKey(e);
  if (key === 'Enter') {
    // If list already open, let DX pick the highlighted item.
    if (isLookupListVisible()) return;
    const pos = focusedCellPos(e.component as dxDataGrid);
    if (!pos) return;
    const field = columnField(e.component as dxDataGrid, pos.columnIndex);
    if (field && lookupFields(opts).includes(field)) {
      openLookupInCell(e.component as dxDataGrid, pos.rowIndex, field);
      e.event?.preventDefault?.();
      e.event?.stopPropagation?.();
      e.event?.stopImmediatePropagation?.();
    }
    return;
  }
  if (key !== 'ArrowDown' && key !== 'ArrowUp') return;
  // List open → browse items; do not append/move rows.
  if (isLookupListVisible()) return;
  const handled = navigateLinesArrow(e.component as dxDataGrid, key, opts);
  if (!handled) return;
  e.event?.preventDefault?.();
  e.event?.stopPropagation?.();
  e.event?.stopImmediatePropagation?.();
}

/**
 * Hook into cell editors:
 * - Arrow Down/Up → move rows / append (ITEM Down never opens list)
 * - Enter on lookup columns → open stock/account list
 * - Focus on lookup columns → select all text (unless arriving via ←/→)
 * - Arrow Left/Right move caret inside the cell first; only at start/end
 *   (or empty) leave to previous/next cell with caret at end/start there
 */
export function attachLinesArrowOnEditorPreparing(
  e: DataGridTypes.EditorPreparingEvent,
  opts: LinesArrowOpts
): void {
  if (opts.isPosted) return;
  if (e.parentType !== 'dataRow') return;
  if (!e.editorOptions) return;

  const dataField = String(e.dataField || '');
  const isLookupCol = dataField !== '' && lookupFields(opts).includes(dataField);
  const editorRowIndex =
    (e as any).row?.rowIndex ?? (e as any).rowIndex ?? focusedCellPos(e.component as dxDataGrid)?.rowIndex ?? 0;
  const prevKeyDown = e.editorOptions.onKeyDown;
  const prevFocusIn = e.editorOptions.onFocusIn;

  const applyFocusCaret = (component: any, element?: HTMLElement | null) => {
    closeEditorDropdown(component);
    const pending = pendingCaretMode;
    if (pending === 'start' || pending === 'end') {
      pendingCaretMode = null;
      placeEditorCaret(component, pending, element);
      return;
    }
    // Mouse / Enter / vertical nav — keep select-all for quick overwrite.
    selectEditorContents(component, element);
  };

  if (isLookupCol) {
    // Enter opens the list — not focus / field click.
    e.editorOptions.openOnFieldClick = false;
    e.editorOptions.searchEnabled = true;
    e.editorOptions.searchTimeout = 200;
    e.editorOptions.searchMode = 'contains';
    e.editorOptions.minSearchLength = 0;
    e.editorOptions.showDataBeforeSearch = true;
    e.editorOptions.searchExpr = e.editorOptions.searchExpr || [
      'itemCode',
      'description',
      'description2',
      'code',
      'name',
    ];
    e.editorOptions.dropDownOptions = {
      ...(e.editorOptions.dropDownOptions || {}),
      maxHeight: 360,
      width: Math.max(320, Number((e.editorOptions.dropDownOptions as any)?.width) || 0) || '100%',
    };
    e.editorOptions.onFocusIn = (args: any) => {
      try {
        prevFocusIn?.(args);
      } catch {
        /* ignore */
      }
      applyFocusCaret(args?.component, args?.element);
    };
    const prevInit = e.editorOptions.onInitialized;
    e.editorOptions.onInitialized = (args: any) => {
      try {
        prevInit?.(args);
      } catch {
        /* ignore */
      }
      try {
        args?.component?.on?.('focusIn', () => {
          applyFocusCaret(args.component);
        });
      } catch {
        /* ignore */
      }
    };
  } else {
    // Non-lookup: honor pending ←/→ caret when the cell opens.
    e.editorOptions.onFocusIn = (args: any) => {
      try {
        prevFocusIn?.(args);
      } catch {
        /* ignore */
      }
      const pending = pendingCaretMode;
      if (pending === 'start' || pending === 'end') {
        pendingCaretMode = null;
        placeEditorCaret(args?.component, pending, args?.element);
      }
    };
  }

  e.editorOptions.onKeyDown = (args: any) => {
    const key = eventKey(args);
    const editor = args?.component;
    const listOpen = isLookupCol && isLookupListVisible();

    // List open: ↑/↓ browse items, Enter picks — do NOT append rows.
    if (listOpen && (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Enter')) {
      try {
        prevKeyDown?.(args);
      } catch {
        /* ignore */
      }
      return;
    }

    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      // Read caret BEFORE DX default (which collapses a full selection).
      const input =
        (args?.event?.target as HTMLInputElement | undefined) ||
        resolveEditorInput(editor) ||
        (document.activeElement as HTMLInputElement | null);
      const { atStart, atEnd, allSelected } = caretEdgeState(input);
      const empty = !String(input?.value ?? '').length;

      // Full selection: collapse caret inside this cell first — do not leave yet.
      if (allSelected && !empty && input) {
        const len = String(input.value ?? '').length;
        const pos = key === 'ArrowLeft' ? 0 : len;
        try {
          input.setSelectionRange(pos, pos);
        } catch {
          /* ignore */
        }
        stopKey(args);
        return;
      }

      const leaveLeft = key === 'ArrowLeft' && (atStart || empty);
      const leaveRight = key === 'ArrowRight' && (atEnd || empty);
      if (leaveLeft || leaveRight) {
        if (listOpen) closeEditorDropdown(editor);
        if (
          navigateLinesHorizontal(
            e.component as dxDataGrid,
            key === 'ArrowLeft' ? -1 : 1,
            opts,
            dataField,
            editorRowIndex,
            editor
          )
        ) {
          stopKey(args);
          return;
        }
      } else {
        // Mid-value: keep caret move in the input; don't let the grid steal ←/→.
        args?.event?.stopPropagation?.();
        args?.event?.stopImmediatePropagation?.();
        return;
      }
    }

    if (key === 'Enter' && isLookupCol) {
      if (openEditorDropdown(editor)) {
        stopKey(args);
        return;
      }
    }

    // List closed: ↑/↓ move rows / append on last row.
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      const handled = navigateLinesArrow(
        e.component as dxDataGrid,
        key,
        opts,
        dataField,
        editor,
        editorRowIndex
      );
      if (handled) {
        stopKey(args);
        return;
      }
    }

    try {
      prevKeyDown?.(args);
    } catch {
      /* ignore */
    }
  };
}

/** @deprecated use handleLinesArrowKey */
export const handleLinesArrowDown = handleLinesArrowKey;
