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

/**
 * Row index for the cell currently being edited.
 * Prefer DOM / editing controller — keyboard nav position stays stale after ↓ append.
 */
function activeEditRowIndex(grid: dxDataGrid, hint?: number | null): number {
  try {
    const editing = (grid as any).getController?.('editing');
    const fromCtrl =
      editing?._editRowIndex ??
      editing?._getVisibleEditRowIndex?.() ??
      editing?.option?.('editRowKey');
    if (typeof fromCtrl === 'number' && fromCtrl >= 0) return fromCtrl;
  } catch {
    /* ignore */
  }
  try {
    const editorTd = document.querySelector(
      '.dx-datagrid-rowsview .dx-data-row td.dx-editor-cell'
    ) as HTMLElement | null;
    const rowEl = editorTd?.closest?.('.dx-data-row') as HTMLElement | null;
    if (rowEl) {
      const visible = grid.getVisibleRows() || [];
      for (let i = 0; i < visible.length; i++) {
        if (visible[i].rowType !== 'data') continue;
        const re = grid.getRowElement(i) as any;
        const node: HTMLElement | undefined = Array.isArray(re) ? re[0] : re?.[0] ?? re;
        if (node === rowEl || node?.contains?.(editorTd)) return i;
      }
      const parent = rowEl.parentElement;
      if (parent) {
        const dataRows = [...parent.querySelectorAll(':scope > .dx-data-row')];
        const domIdx = dataRows.indexOf(rowEl);
        if (domIdx >= 0) return domIdx;
      }
    }
  } catch {
    /* ignore */
  }
  if (hint != null && hint >= 0) return hint;
  return focusedCellPos(grid)?.rowIndex ?? 0;
}

function dataRowCount(grid: dxDataGrid): number {
  return grid.getVisibleRows().filter((r) => r.rowType === 'data').length;
}

/** Focus the rowsview editor input so the first ←/→ is not lost on document.body. */
function focusRowsEditorInput(
  grid: dxDataGrid,
  rowIndex: number,
  dataFieldOrCol: string | number
): boolean {
  try {
    const cell = grid.getCellElement(rowIndex, dataFieldOrCol as any) as HTMLElement | undefined;
    if (!cell?.closest?.('.dx-datagrid-rowsview')) return false;
    const input = cell.querySelector?.('input.dx-texteditor-input') as HTMLInputElement | null;
    if (!input) return false;
    input.focus();
    return document.activeElement === input;
  } catch {
    return false;
  }
}

function focusEditCell(
  grid: dxDataGrid,
  rowIndex: number,
  dataFieldOrCol: string | number,
  retries = 0
) {
  const run = () => {
    const rows = dataRowCount(grid);
    if (rowIndex >= rows && retries < 10) {
      window.setTimeout(() => focusEditCell(grid, rowIndex, dataFieldOrCol, retries + 1), 40);
      return;
    }
    try {
      grid.editCell(rowIndex, dataFieldOrCol as any);
    } catch {
      if (retries < 10) {
        window.setTimeout(() => focusEditCell(grid, rowIndex, dataFieldOrCol, retries + 1), 40);
      }
      return;
    }
    const grab = () => {
      if (focusRowsEditorInput(grid, rowIndex, dataFieldOrCol)) return;
      if (retries < 10) {
        window.setTimeout(() => focusEditCell(grid, rowIndex, dataFieldOrCol, retries + 1), 40);
      }
    };
    requestAnimationFrame(grab);
    window.setTimeout(grab, 40);
    window.setTimeout(grab, 120);
  };
  requestAnimationFrame(run);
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
  const rowIndex = activeEditRowIndex(grid, rowIndexHint ?? pos?.rowIndex);
  if (rowIndex < 0) return false;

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

function editableLineFields(grid: dxDataGrid): { fields: (string | number)[]; indexes: number[] } {
  const cols = (grid.getVisibleColumns() || []) as any[];
  const fields: (string | number)[] = [];
  const indexes: number[] = [];
  cols.forEach((col, index) => {
    if (col?.type === 'buttons' || col?.command) return;
    if (col?.allowEditing === false) return;
    if (col?.visible === false) return;
    indexes.push(index);
    fields.push(col?.dataField || index);
  });
  return { fields, indexes };
}

function rowsViewInput(): HTMLInputElement | null {
  const active = document.activeElement as HTMLInputElement | null;
  if (active?.closest?.('.dx-datagrid-rowsview') && active.selectionStart != null) return active;
  return document.querySelector(
    '.dx-datagrid-rowsview .dx-data-row .dx-editor-cell input.dx-texteditor-input'
  ) as HTMLInputElement | null;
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
  const rowIndex = activeEditRowIndex(grid, rowIndexHint ?? pos?.rowIndex);
  if (rowIndex < 0) return false;

  const { fields, indexes } = editableLineFields(grid);
  if (!fields.length) return false;

  let from = activeDataField ? fields.findIndex((f) => f === activeDataField) : -1;
  if (from < 0 && pos?.columnIndex != null) from = indexes.indexOf(pos.columnIndex);
  if (from < 0) from = 0;

  const next = from + direction;
  if (next < 0 || next >= fields.length) return false;

  const nextField = fields[next];
  const nextIsLookup = lookupFields(opts).includes(String(nextField));
  // Item/Account → select-all. Else Right → start, Left → end.
  const caretMode: CaretMode = nextIsLookup ? 'select' : direction === -1 ? 'end' : 'start';
  pendingCaretMode = caretMode;

  const fromField = activeDataField || String(fields[from] || '');
  if (editor && fromField) flushEditorValueToGrid(grid, editor, fromField, rowIndex);

  // Cell mode: editCell on the neighbor commits/closes the current editor.
  try {
    grid.editCell(rowIndex, nextField as any);
  } catch {
    /* focusEditCell below */
  }
  focusEditCell(grid, rowIndex, nextField);

  // NumberBox often select-alls after focus — force caret until it stays put, then stop.
  let stable = 0;
  const applyCaret = () => {
    if (pendingCaretMode !== caretMode) return;
    focusRowsEditorInput(grid, rowIndex, nextField);
    const input = rowsViewInput();
    if (!input) return;
    placeCaretInInput(input, caretMode);
    const start = input.selectionStart ?? -1;
    const end = input.selectionEnd ?? -1;
    const len = String(input.value ?? '').length;
    const ok =
      caretMode === 'select'
        ? len === 0 || (start === 0 && end === len)
        : caretMode === 'end'
          ? start === end && start === len
          : start === end && start === 0;
    if (ok) {
      stable += 1;
      if (stable >= 3) pendingCaretMode = null;
    } else {
      stable = 0;
    }
  };
  for (const ms of [0, 20, 50, 100, 180, 300, 450, 650]) {
    window.setTimeout(applyCaret, ms);
  }
  window.setTimeout(() => {
    if (pendingCaretMode === caretMode) pendingCaretMode = null;
  }, 700);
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
  const grid = e.component as dxDataGrid;
  if (key === 'Enter') {
    // If list already open, let DX pick the highlighted item.
    if (isLookupListVisible()) return;
    const pos = focusedCellPos(grid);
    if (!pos) return;
    const field = columnField(grid, pos.columnIndex);
    if (field && lookupFields(opts).includes(field)) {
      openLookupInCell(grid, pos.rowIndex, field);
      e.event?.preventDefault?.();
      e.event?.stopPropagation?.();
      e.event?.stopImmediatePropagation?.();
    }
    return;
  }

  if (isLookupListVisible()) return;

  // ←/→ while focused but not inside an editor (or editor didn't catch it).
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    const pos = focusedCellPos(grid);
    if (!pos) return;
    const field = columnField(grid, pos.columnIndex);
    const isLookup = field !== '' && lookupFields(opts).includes(field);
    const input = rowsViewInput();
    // If an editor is active, prefer its handler — except lookup always leaves.
    if (input && !isLookup) {
      const { atStart, atEnd, allSelected } = caretEdgeState(input);
      const empty = !String(input.value ?? '').length;
      const leave =
        empty ||
        allSelected ||
        (key === 'ArrowLeft' && atStart) ||
        (key === 'ArrowRight' && atEnd);
      if (!leave) return; // let caret walk inside the input
    }
    if (
      navigateLinesHorizontal(grid, key === 'ArrowLeft' ? -1 : 1, opts, field || null, pos.rowIndex, null)
    ) {
      e.event?.preventDefault?.();
      e.event?.stopPropagation?.();
      e.event?.stopImmediatePropagation?.();
    }
    return;
  }

  if (key !== 'ArrowDown' && key !== 'ArrowUp') return;
  const handled = navigateLinesArrow(grid, key, opts);
  if (!handled) return;
  e.event?.preventDefault?.();
  e.event?.stopPropagation?.();
  e.event?.stopImmediatePropagation?.();
}

/**
 * Hook into cell editors:
 * - ↑/↓ → move rows / append (never opens lookup)
 * - Enter on lookup → open list
 * - Item/Account: select-all; ←/→ always leave
 * - Other: caret walk; leave at edge / empty / full-selection → neighbor start|end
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
  const prevInit = e.editorOptions.onInitialized;

  const applyFocusCaret = (component: any, element?: HTMLElement | null) => {
    closeEditorDropdown(component);
    if (isLookupCol) {
      // Don't clear start/end — that means we're leaving this cell horizontally.
      if (pendingCaretMode === 'start' || pendingCaretMode === 'end') return;
      pendingCaretMode = null;
      selectEditorContents(component, element);
      return;
    }
    const pending = pendingCaretMode;
    if (pending === 'start' || pending === 'end' || pending === 'select') {
      placeEditorCaret(component, pending, element);
    }
  };

  if (isLookupCol) {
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
  }

  e.editorOptions.onFocusIn = (args: any) => {
    try {
      prevFocusIn?.(args);
    } catch {
      /* ignore */
    }
    applyFocusCaret(args?.component, args?.element);
  };

  const liveRowIndex = () => activeEditRowIndex(e.component as dxDataGrid, editorRowIndex);

  const leaveHorizontal = (editor: any, key: string) => {
    if (isLookupCol && isLookupListVisible()) closeEditorDropdown(editor);
    navigateLinesHorizontal(
      e.component as dxDataGrid,
      key === 'ArrowLeft' ? -1 : 1,
      opts,
      dataField,
      liveRowIndex(),
      editor
    );
  };

  const onEditorKeyDown = (args: any) => {
    const key = eventKey(args);
    const editor = args?.component;
    const listOpen = isLookupCol && isLookupListVisible();

    if (listOpen && (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Enter')) {
      try {
        prevKeyDown?.(args);
      } catch {
        /* ignore */
      }
      return;
    }

    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const ev = args?.event as (KeyboardEvent & { __atlasArrowHandled?: boolean }) | undefined;
      if (ev?.__atlasArrowHandled) return;
      if (ev) ev.__atlasArrowHandled = true;

      // User is moving — stop arrival-caret retries for this cell.
      if (!isLookupCol && (pendingCaretMode === 'start' || pendingCaretMode === 'end')) {
        pendingCaretMode = null;
      }

      // Item/Account: always change column (select-all on arrival).
      if (isLookupCol) {
        leaveHorizontal(editor, key);
        stopKey(args);
        return;
      }

      const input =
        (args?.event?.target as HTMLInputElement | undefined) ||
        resolveEditorInput(editor) ||
        rowsViewInput();
      const { atStart, atEnd, allSelected } = caretEdgeState(input);
      const empty = !String(input?.value ?? '').length;
      // Full selection counts as leave-ready so the first ←/→ actually moves.
      const leave =
        empty ||
        allSelected ||
        (key === 'ArrowLeft' && atStart) ||
        (key === 'ArrowRight' && atEnd);

      if (leave) {
        leaveHorizontal(editor, key);
        stopKey(args);
        return;
      }

      // Mid-value: do NOT stopImmediatePropagation — NumberBox needs its own keydown to move caret.
      args?.event?.stopPropagation?.();
      return;
    }

    if (key === 'Enter' && isLookupCol) {
      if (openEditorDropdown(editor)) {
        stopKey(args);
        return;
      }
    }

    if (key === 'ArrowDown' || key === 'ArrowUp') {
      const handled = navigateLinesArrow(
        e.component as dxDataGrid,
        key,
        opts,
        dataField,
        editor,
        liveRowIndex()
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

  e.editorOptions.onKeyDown = onEditorKeyDown;

  e.editorOptions.onInitialized = (args: any) => {
    try {
      prevInit?.(args);
    } catch {
      /* ignore */
    }
    try {
      args?.component?.on?.('keyDown', onEditorKeyDown);
    } catch {
      /* ignore */
    }
    try {
      args?.component?.on?.('focusIn', () => applyFocusCaret(args.component));
    } catch {
      /* ignore */
    }
    try {
      const root =
        (typeof args?.component?.element === 'function'
          ? args.component.element()
          : args?.component?.element) || args?.element;
      const input = root?.querySelector?.('input.dx-texteditor-input') as HTMLInputElement | null;
      if (input && !(input as any).__atlasArrowBound) {
        (input as any).__atlasArrowBound = true;
        input.addEventListener(
          'keydown',
          (ev: KeyboardEvent) => {
            if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
            onEditorKeyDown({ event: ev, component: args.component, key: ev.key });
          },
          true
        );
        if (!isLookupCol) {
          input.addEventListener('focus', () => {
            const mode = pendingCaretMode;
            if (mode !== 'start' && mode !== 'end' && mode !== 'select') return;
            const paint = () => placeCaretInInput(input, mode);
            paint();
            requestAnimationFrame(paint);
            window.setTimeout(paint, 0);
            window.setTimeout(paint, 50);
            window.setTimeout(paint, 120);
          });
        }
      }
    } catch {
      /* ignore */
    }
  };
}

/** @deprecated use handleLinesArrowKey */
export const handleLinesArrowDown = handleLinesArrowKey;
