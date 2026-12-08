/**
 * Shared ATLAS document line-grid keyboard navigation (Sales Order / JE / stock / vouchers).
 *
 * Production Excel/ERP behavior:
 * - Tab / Shift+Tab → next / previous editable cell; wraps rows; Tab on last appends.
 * - ← / → → same row only; leave lookup/number (or text at caret edge / full selection).
 * - ↑ / ↓ → same column; ↓ on last row appends and focuses leftmostDataField.
 * - Enter on SelectBox/lookup → open list (never moveFocus / never append).
 * - Arrow/Tab land once — no BODY flash, no bounce to a neighbor then snap-back.
 * - Number + lookup select-on-focus; timers cancel on first key so DX isn't fought.
 */
import type { DataGridTypes } from 'devextreme-react/data-grid';
import type dxDataGrid from 'devextreme/ui/data_grid';
import NumberBox from 'devextreme/ui/number_box';
import SelectBox from 'devextreme/ui/select_box';
import TextBox from 'devextreme/ui/text_box';
import { stabilizeSelectDropdownOpen } from './masterLookups';

export type LinesArrowOpts = {
  isPosted?: boolean;
  /** Focus this field on a newly appended row (ITEM / Account). */
  leftmostDataField: string;
  /**
   * Columns where Enter opens the lookup dropdown.
   * Defaults to `[leftmostDataField]`. Auto-augmented with columns that use
   * DX Lookup / dxSelectBox (Cur, Job, Depart, Contact, etc.).
   * Arrow Down never opens the list — it moves / appends a row.
   */
  lookupDataFields?: string[];
  /** @deprecated use lookupDataFields */
  dropdownDataFields?: string[];
  /** Append a blank line; return the new 0-based visible row index. */
  onAppend: () => number;
};

type CaretMode = 'start' | 'end' | 'select';

type SyncNav = {
  row: number;
  field: string;
  gen: number;
  hopDir: -1 | 1 | null;
  hopUntil: number;
};

let syncNav: SyncNav | null = null;
let navGen = 0;
let pendingCaretMode: CaretMode | null = null;
let activeLinesGrid: dxDataGrid | null = null;
let activeLinesOpts: LinesArrowOpts | null = null;
let documentKeyBound = false;
const gridKeyBound = new WeakSet<object>();
/** Lookup fields discovered from editor preparing / column.lookup. */
const discoveredLookups = new WeakMap<object, Set<string>>();
const HOP_CHAIN_MS = 280;
/** Cancelable arrival / select-on-focus timers — cleared on nav bump or typing. */
let caretTimerIds: number[] = [];

function configuredLookupFields(opts: LinesArrowOpts): string[] {
  if (opts.lookupDataFields?.length) return opts.lookupDataFields;
  if (opts.dropdownDataFields?.length) return opts.dropdownDataFields;
  return [opts.leftmostDataField];
}

function noteLookupField(grid: dxDataGrid, field: string) {
  if (!field) return;
  const key = grid as unknown as object;
  let set = discoveredLookups.get(key);
  if (!set) {
    set = new Set();
    discoveredLookups.set(key, set);
  }
  set.add(field);
}

function columnHasLookup(grid: dxDataGrid, field: string): boolean {
  if (!field) return false;
  try {
    const cols = (grid.getVisibleColumns() || []) as any[];
    const col = cols.find((c) => c?.dataField === field);
    if (col?.lookup) return true;
    // Hidden columns (still editable via chooser) aren't always in visible set.
    const all = (grid.getColumns?.() || cols) as any[];
    return !!all.find((c) => c?.dataField === field && c?.lookup);
  } catch {
    return false;
  }
}

function isLookupField(grid: dxDataGrid, field: string | number | null | undefined, opts: LinesArrowOpts): boolean {
  const f = String(field || '');
  if (!f) return false;
  if (configuredLookupFields(opts).includes(f)) return true;
  if (discoveredLookups.get(grid as unknown as object)?.has(f)) return true;
  if (columnHasLookup(grid, f)) {
    noteLookupField(grid, f);
    return true;
  }
  return false;
}

function bumpNavGen(): number {
  clearCaretTimers();
  navGen += 1;
  return navGen;
}

function clearCaretTimers() {
  for (const id of caretTimerIds) window.clearTimeout(id);
  caretTimerIds = [];
}

function scheduleCaret(fn: () => void, ms: number) {
  caretTimerIds.push(window.setTimeout(fn, ms));
}

function setSyncNav(row: number, field: string, hopDir: -1 | 1 | null, gen = navGen) {
  syncNav = {
    row,
    field: String(field),
    gen,
    hopDir,
    hopUntil: hopDir ? performance.now() + HOP_CHAIN_MS : 0,
  };
}

function hopArmed(direction: -1 | 1): boolean {
  return !!syncNav && syncNav.hopDir === direction && performance.now() < syncNav.hopUntil;
}

function stopKey(args: any) {
  const ev = args?.event as (KeyboardEvent & { __atlasArrowHandled?: boolean }) | undefined;
  if (ev) ev.__atlasArrowHandled = true;
  args?.event?.preventDefault?.();
  args?.event?.stopPropagation?.();
  args?.event?.stopImmediatePropagation?.();
}

function eventKey(e: any): string {
  if (e?.key) return String(e.key);
  return String(e?.event?.key || '');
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

function columnField(grid: dxDataGrid, columnIndex: number): string {
  try {
    const col = grid.getVisibleColumns()?.[columnIndex] as { dataField?: string } | undefined;
    return String(col?.dataField || '');
  } catch {
    return '';
  }
}

/** Prefer live editor / DOM row — keyboard controller lags after ↓ append. */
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
      '.dx-datagrid-rowsview .dx-data-row td.dx-editor-cell.dx-focused, .dx-datagrid-rowsview .dx-data-row td.dx-editor-cell'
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

function isNumberDataField(grid: dxDataGrid, field: string | number | null | undefined): boolean {
  if (field == null || field === '') return false;
  try {
    const cols = (grid.getVisibleColumns() || []) as any[];
    const col = cols.find((c) => c?.dataField === field);
    if (!col) return false;
    if (col.dataType === 'number') return true;
    return typeof col.format === 'string' && /#/.test(col.format) && col.dataType !== 'date';
  } catch {
    return false;
  }
}

function rowsViewInput(): HTMLInputElement | null {
  const active = document.activeElement as HTMLInputElement | null;
  if (active?.closest?.('.dx-datagrid-rowsview') && active.selectionStart != null) return active;
  return document.querySelector(
    '.dx-datagrid-rowsview .dx-data-row td.dx-editor-cell.dx-focused input.dx-texteditor-input, .dx-datagrid-rowsview .dx-data-row td.dx-editor-cell input.dx-texteditor-input'
  ) as HTMLInputElement | null;
}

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
  run();
  requestAnimationFrame(() => run());
}

function selectEditorContents(editor: any, element?: HTMLElement | null) {
  placeEditorCaret(editor, 'select', element);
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

/**
 * True only when the lookup shows real list rows in the viewport.
 * Empty/off-screen popup shells must not swallow navigation keys.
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

function closeEditorDropdown(editor: any) {
  try {
    if (typeof editor?.close === 'function') editor.close();
    else editor?.option?.('opened', false);
  } catch {
    /* ignore */
  }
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
  // Sync first — avoids Enter→moveFocus race — then one rAF retry if editor not ready.
  if (!tryOpen()) {
    requestAnimationFrame(() => {
      if (!tryOpen()) requestAnimationFrame(() => tryOpen());
    });
  }
}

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
    if (document.activeElement !== input) input.focus({ preventScroll: true } as FocusOptions);
    return document.activeElement === input;
  } catch {
    return false;
  }
}

/**
 * Land on a cell once. Never grid.focus(td) — that flashes a non-editor cell.
 * Only retry when the target row is not mounted yet (append) or editor input missing.
 */
function focusEditCell(
  grid: dxDataGrid,
  rowIndex: number,
  dataFieldOrCol: string | number,
  gen = navGen,
  retries = 0
) {
  if (gen !== navGen) return;
  const rows = dataRowCount(grid);
  if (rowIndex >= rows) {
    if (retries < 12) {
      scheduleCaret(() => focusEditCell(grid, rowIndex, dataFieldOrCol, gen, retries + 1), 30);
    }
    return;
  }
  try {
    grid.editCell(rowIndex, dataFieldOrCol as any);
  } catch {
    if (retries < 10) {
      scheduleCaret(() => focusEditCell(grid, rowIndex, dataFieldOrCol, gen, retries + 1), 30);
    }
    return;
  }
  if (!focusRowsEditorInput(grid, rowIndex, dataFieldOrCol) && retries < 10) {
    scheduleCaret(() => {
      if (gen !== navGen) return;
      focusEditCell(grid, rowIndex, dataFieldOrCol, gen, retries + 1);
    }, 25);
  }
}

function editorInstanceInCell(grid: dxDataGrid, rowIndex: number, dataField: string): any | null {
  try {
    const cell = grid.getCellElement(rowIndex, dataField) as HTMLElement | undefined;
    const node = cell?.querySelector?.('.dx-texteditor, .dx-selectbox, .dx-numberbox, .dx-textbox');
    if (!node) return null;
    return (
      SelectBox.getInstance(node as Element) ||
      NumberBox.getInstance(node as Element) ||
      TextBox.getInstance(node as Element) ||
      null
    );
  } catch {
    return null;
  }
}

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

function caretModeForArrival(
  grid: dxDataGrid,
  opts: LinesArrowOpts,
  field: string | number,
  direction: -1 | 1
): CaretMode {
  const isLookup = isLookupField(grid, field, opts);
  const isNumber = isNumberDataField(grid, field);
  if (isLookup || isNumber) return 'select';
  return direction === -1 ? 'end' : 'start';
}

function targetInputFocused(
  grid: dxDataGrid,
  rowIndex: number,
  field: string | number
): boolean {
  try {
    const cell = grid.getCellElement(rowIndex, field as any) as HTMLElement | undefined;
    const active = document.activeElement as HTMLElement | null;
    if (!cell || !active) return false;
    if (!cell.contains(active)) return false;
    return active.matches?.('input.dx-texteditor-input') || active.tagName === 'INPUT';
  } catch {
    return false;
  }
}

function applyArrivalCaret(
  grid: dxDataGrid,
  rowIndex: number,
  field: string | number,
  caretMode: CaretMode,
  gen: number
) {
  /**
   * Acc→Cur remount recovery: retry editCell only while the target input is not
   * focused. Never re-select after a successful land — that forced Ali to press
   * arrows twice (select restored mid-hop / first key only collapsed selection).
   */
  let appliedCaret = false;
  const apply = () => {
    if (gen !== navGen) return;
    if (!syncNav || syncNav.gen !== gen || syncNav.field !== String(field)) return;

    if (targetInputFocused(grid, rowIndex, field)) {
      if (!appliedCaret && pendingCaretMode === caretMode) {
        placeCaretInInput(rowsViewInput(), caretMode);
        appliedCaret = true;
        // Select-all is done; clear so the next arrow leaves (one key = one cell).
        // Keep start/end until hop / timeout so text fields still leave on first →/←.
        if (caretMode === 'select') pendingCaretMode = null;
      }
      return;
    }

    try {
      grid.editCell(rowIndex, field as any);
    } catch {
      /* row may still be mounting */
    }
    if (focusRowsEditorInput(grid, rowIndex, field)) {
      if (!appliedCaret) {
        placeCaretInInput(rowsViewInput(), caretMode);
        appliedCaret = true;
        if (caretMode === 'select') pendingCaretMode = null;
      }
    }
  };
  apply();
  requestAnimationFrame(apply);
  scheduleCaret(apply, 50);
  scheduleCaret(apply, 120);
  scheduleCaret(apply, 220);
  scheduleCaret(() => {
    if (gen === navGen && pendingCaretMode === caretMode) pendingCaretMode = null;
  }, HOP_CHAIN_MS);
}

/**
 * Re-land focus after a React remount. Uses scheduleCaret so bumpNavGen (next
 * arrow/Tab) cancels pending relands — rAF relands were eating the first arrow.
 */
export function relandActiveLinesFocus(retries = 0): void {
  const grid = activeLinesGrid;
  const nav = syncNav;
  if (!grid || !nav) return;
  if (nav.gen !== navGen) return;
  if (targetInputFocused(grid, nav.row, nav.field)) return;
  try {
    grid.editCell(nav.row, nav.field as any);
  } catch {
    /* ignore */
  }
  if (focusRowsEditorInput(grid, nav.row, nav.field)) return;
  if (retries < 8) {
    scheduleCaret(() => relandActiveLinesFocus(retries + 1), 30);
  }
}

/** Queue remount recovery on the clearable caret timer lane (not raw rAF). */
export function scheduleRelandActiveLinesFocus(): void {
  const gen = navGen;
  const row = syncNav?.row;
  const field = syncNav?.field;
  if (row == null || field == null) return;
  const run = () => {
    if (gen !== navGen) return;
    if (!syncNav || syncNav.row !== row || syncNav.field !== field) return;
    relandActiveLinesFocus(0);
  };
  scheduleCaret(run, 0);
  scheduleCaret(run, 45);
  scheduleCaret(run, 120);
}

/**
 * Switch cells without closeEditCell when possible — avoids BODY/neighbor flash.
 */
function moveToCell(
  grid: dxDataGrid,
  opts: LinesArrowOpts,
  rowIndex: number,
  field: string | number,
  direction: -1 | 1 | null,
  fromRow: number | null,
  fromField: string | null,
  editor: any | null | undefined
): boolean {
  const selects =
    isLookupField(grid, field, opts) || isNumberDataField(grid, field);
  const caretMode: CaretMode =
    direction == null
      ? selects
        ? 'select'
        : 'start'
      : caretModeForArrival(grid, opts, field, direction);

  const gen = bumpNavGen();
  pendingCaretMode = caretMode;
  setSyncNav(rowIndex, String(field), direction, gen);

  if (fromField != null && fromRow != null && fromRow >= 0) {
    const editorToFlush = editor || editorInstanceInCell(grid, fromRow, fromField);
    if (editorToFlush) {
      closeEditorDropdown(editorToFlush);
      flushEditorValueToGrid(grid, editorToFlush, fromField, fromRow);
    }
  }

  // Direct editCell switch (no closeEditCell / no focus(td)) — one land, no bounce.
  try {
    grid.editCell(rowIndex, field as any);
  } catch {
    /* append path retries via focusEditCell */
  }
  const landed = focusRowsEditorInput(grid, rowIndex, field);
  if (!landed) {
    focusEditCell(grid, rowIndex, field, gen);
  }
  applyArrivalCaret(grid, rowIndex, field, caretMode, gen);
  return true;
}

/**
 * Arrow Up/Down: same column, or append + leftmost.
 * Flush then editCell — do not closeEditCell (that flashes through body).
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

  const field =
    activeDataField || (pos ? columnField(grid, pos.columnIndex) : '') || opts.leftmostDataField;
  const targetField = field || opts.leftmostDataField;

  if (editor) closeEditorDropdown(editor);
  if (editor && field) flushEditorValueToGrid(grid, editor, field, rowIndex);
  else if (field) {
    const ed = editorInstanceInCell(grid, rowIndex, String(field));
    if (ed) flushEditorValueToGrid(grid, ed, String(field), rowIndex);
  }

  if (key === 'ArrowUp') {
    if (rowIndex <= 0) return false;
    return moveToCell(grid, opts, rowIndex - 1, targetField, null, rowIndex, field, null);
  }

  if (rowIndex < rows - 1) {
    return moveToCell(grid, opts, rowIndex + 1, targetField, null, rowIndex, field, null);
  }

  const newIndex = opts.onAppend();
  return moveToCell(grid, opts, newIndex, opts.leftmostDataField, null, null, null, null);
}

/**
 * Move to previous/next editable column.
 * `wrapRows` (Tab): wrap across rows and append on last cell of last row.
 * Arrows: stay on the same row.
 */
export function navigateLinesHorizontal(
  grid: dxDataGrid,
  direction: -1 | 1,
  opts: LinesArrowOpts,
  activeDataField?: string | null,
  rowIndexHint?: number | null,
  editor?: any | null,
  wrapRows = false
): boolean {
  if (opts.isPosted) return false;
  const pos = focusedCellPos(grid);
  const rowIndex = syncNav?.row ?? activeEditRowIndex(grid, rowIndexHint ?? pos?.rowIndex);
  if (rowIndex < 0) return false;

  const { fields } = editableLineFields(grid);
  if (!fields.length) return false;

  let from = -1;
  if (syncNav && syncNav.row === rowIndex) {
    from = fields.findIndex((f) => f === syncNav!.field);
  }
  if (from < 0 && activeDataField) {
    from = fields.findIndex((f) => f === activeDataField);
  }
  if (from < 0 && pos?.columnIndex != null) {
    const { indexes } = editableLineFields(grid);
    from = indexes.indexOf(pos.columnIndex);
  }
  if (from < 0) from = 0;

  const next = from + direction;
  const fromField = String(fields[from] || '');
  const editorToFlush =
    editor && activeDataField && String(activeDataField) === fromField
      ? editor
      : editorInstanceInCell(grid, rowIndex, fromField);

  if (next >= 0 && next < fields.length) {
    return moveToCell(
      grid,
      opts,
      rowIndex,
      fields[next],
      direction,
      rowIndex,
      fromField,
      editorToFlush
    );
  }

  if (!wrapRows) return false;

  const rows = dataRowCount(grid);
  if (direction === 1) {
    if (rowIndex < rows - 1) {
      if (editorToFlush) flushEditorValueToGrid(grid, editorToFlush, fromField, rowIndex);
      return moveToCell(grid, opts, rowIndex + 1, fields[0], 1, rowIndex, fromField, null);
    }
    if (editorToFlush) flushEditorValueToGrid(grid, editorToFlush, fromField, rowIndex);
    const newIndex = opts.onAppend();
    return moveToCell(grid, opts, newIndex, opts.leftmostDataField, 1, null, null, null);
  }

  if (rowIndex <= 0) return false;
  if (editorToFlush) flushEditorValueToGrid(grid, editorToFlush, fromField, rowIndex);
  return moveToCell(
    grid,
    opts,
    rowIndex - 1,
    fields[fields.length - 1],
    -1,
    rowIndex,
    fromField,
    null
  );
}

function shouldLeaveHorizontally(
  key: 'ArrowLeft' | 'ArrowRight',
  isLookupCol: boolean,
  input: HTMLInputElement | null | undefined
): boolean {
  if (isLookupCol) return true;
  const dir: -1 | 1 = key === 'ArrowLeft' ? -1 : 1;
  if (hopArmed(dir)) return true;
  if (dir === 1 && pendingCaretMode === 'start') return true;
  if (dir === -1 && pendingCaretMode === 'end') return true;
  // Numbers arrive select-all — one arrow should leave (Excel-like).
  const { atStart, atEnd, allSelected } = caretEdgeState(input);
  const empty = !String(input?.value ?? '').length;
  return empty || allSelected || (dir === -1 && atStart) || (dir === 1 && atEnd);
}

function handleGlobalLinesKey(ev: KeyboardEvent) {
  if ((ev as any).__atlasArrowHandled) return;
  const grid = activeLinesGrid;
  const opts = activeLinesOpts;
  if (!grid || !opts || opts.isPosted) return;
  if (!syncNav) return;

  const key = ev.key;
  if (key !== 'ArrowLeft' && key !== 'ArrowRight' && key !== 'Tab') return;

  // Tab always leaves an open lookup (Excel/ERP). Don't let the popup steal Tab.
  if (key === 'Tab') {
    if (isLookupListVisible()) {
      const ed = editorInstanceInCell(grid, syncNav.row, syncNav.field);
      if (ed) closeEditorDropdown(ed);
    }
    (ev as any).__atlasArrowHandled = true;
    const dir: -1 | 1 = ev.shiftKey ? -1 : 1;
    if (
      navigateLinesHorizontal(grid, dir, opts, syncNav.field, syncNav.row, null, true)
    ) {
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation();
    }
    return;
  }

  if (isLookupListVisible()) return;

  const input = rowsViewInput();
  const focusInRowsInput = !!(input && document.activeElement === input);
  const field = syncNav.field || opts.leftmostDataField;
  const isLookup = isLookupField(grid, field, opts);
  const leave = shouldLeaveHorizontally(key as 'ArrowLeft' | 'ArrowRight', isLookup, input);
  if (focusInRowsInput && !leave) return;

  const dir: -1 | 1 = key === 'ArrowLeft' ? -1 : 1;
  (ev as any).__atlasArrowHandled = true;
  if (navigateLinesHorizontal(grid, dir, opts, field, syncNav.row, null, false)) {
    ev.preventDefault();
    ev.stopPropagation();
    ev.stopImmediatePropagation();
  }
}

function ensureGridKeyCapture(grid: dxDataGrid, opts: LinesArrowOpts) {
  activeLinesGrid = grid;
  activeLinesOpts = opts;
  if (!documentKeyBound) {
    documentKeyBound = true;
    document.addEventListener('keydown', handleGlobalLinesKey, true);
  }
  let el: any;
  try {
    el = typeof (grid as any).element === 'function' ? (grid as any).element() : (grid as any).element;
  } catch {
    return;
  }
  if (!el || gridKeyBound.has(el)) return;
  gridKeyBound.add(el);
  el.addEventListener('keydown', handleGlobalLinesKey, true);
}

/** DataGrid onKeyDown — cell focused (may not be editing yet). */
export function handleLinesArrowKey(e: DataGridTypes.KeyDownEvent, opts: LinesArrowOpts): void {
  const key = eventKey(e);
  const grid = e.component as dxDataGrid;
  ensureGridKeyCapture(grid, opts);

  if ((e.event as any)?.__atlasArrowHandled) return;

  if (key === 'Tab') {
    const pos = focusedCellPos(grid);
    const row = activeEditRowIndex(grid, syncNav?.row ?? pos?.rowIndex);
    const field =
      (syncNav && syncNav.row === row ? syncNav.field : null) ||
      (pos ? columnField(grid, pos.columnIndex) : '') ||
      opts.leftmostDataField;
    if (isLookupListVisible() && field) {
      const ed = editorInstanceInCell(grid, row, String(field));
      if (ed) closeEditorDropdown(ed);
    }
    const dir: -1 | 1 = e.event?.shiftKey ? -1 : 1;
    if (navigateLinesHorizontal(grid, dir, opts, field || null, row, null, true)) {
      e.event?.preventDefault?.();
      e.event?.stopPropagation?.();
      e.event?.stopImmediatePropagation?.();
      if (e.event) (e.event as any).__atlasArrowHandled = true;
    }
    return;
  }

  if (key === 'Enter') {
    if (isLookupListVisible()) return;
    const pos = focusedCellPos(grid);
    if (!pos) return;
    const field = columnField(grid, pos.columnIndex);
    const row = activeEditRowIndex(grid, syncNav?.row ?? pos.rowIndex);
    const lookupField =
      (syncNav && syncNav.row === row ? syncNav.field : null) || field;
    if (lookupField && isLookupField(grid, lookupField, opts)) {
      openLookupInCell(grid, row, lookupField);
      e.event?.preventDefault?.();
      e.event?.stopPropagation?.();
      e.event?.stopImmediatePropagation?.();
      if (e.event) (e.event as any).__atlasArrowHandled = true;
    }
    // Non-lookup: leave to DX enterKeyAction/moveFocus (column).
    return;
  }

  if (isLookupListVisible()) return;

  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    const pos = focusedCellPos(grid);
    const row = activeEditRowIndex(grid, syncNav?.row ?? pos?.rowIndex);
    const field =
      (syncNav && syncNav.row === row ? syncNav.field : null) ||
      (pos ? columnField(grid, pos.columnIndex) : '') ||
      opts.leftmostDataField;
    const isLookup = field !== '' && isLookupField(grid, field, opts);
    const input = rowsViewInput();
    if (!shouldLeaveHorizontally(key, isLookup, input)) return;
    if (navigateLinesHorizontal(grid, key === 'ArrowLeft' ? -1 : 1, opts, field || null, row, null, false)) {
      e.event?.preventDefault?.();
      e.event?.stopPropagation?.();
      e.event?.stopImmediatePropagation?.();
    }
    return;
  }

  if (key !== 'ArrowDown' && key !== 'ArrowUp') return;
  const ev = e.event as (KeyboardEvent & { __atlasArrowHandled?: boolean }) | undefined;
  if (ev?.__atlasArrowHandled) return;
  if (ev) (ev as any).__atlasArrowHandled = true;
  const handled = navigateLinesArrow(grid, key, opts);
  if (!handled) return;
  e.event?.preventDefault?.();
  e.event?.stopPropagation?.();
  e.event?.stopImmediatePropagation?.();
}

/**
 * Hook into cell editors for ↑↓←→ Tab Enter + select-on-focus for lookup/number.
 */
export function attachLinesArrowOnEditorPreparing(
  e: DataGridTypes.EditorPreparingEvent,
  opts: LinesArrowOpts
): void {
  if (opts.isPosted) return;
  if (e.parentType !== 'dataRow') return;
  if (!e.editorOptions) return;

  ensureGridKeyCapture(e.component as dxDataGrid, opts);

  const dataField = String(e.dataField || '');
  const editorIsSelect =
    e.editorName === 'dxSelectBox' ||
    e.editorName === 'dxLookup' ||
    e.editorName === 'dxDropDownBox' ||
    !!(e as any).lookup;
  if (editorIsSelect && dataField) noteLookupField(e.component as dxDataGrid, dataField);

  const isLookupCol =
    dataField !== '' &&
    (isLookupField(e.component as dxDataGrid, dataField, opts) || editorIsSelect);
  const isNumberCol =
    e.editorName === 'dxNumberBox' || isNumberDataField(e.component as dxDataGrid, dataField);
  const editorRowIndex =
    (e as any).row?.rowIndex ??
    (e as any).rowIndex ??
    focusedCellPos(e.component as dxDataGrid)?.rowIndex ??
    0;
  const prevKeyDown = e.editorOptions.onKeyDown;
  const prevFocusIn = e.editorOptions.onFocusIn;
  const prevInit = e.editorOptions.onInitialized;

  const applyFocusCaret = (component: any, element?: HTMLElement | null) => {
    // Never close an already-open list here — Enter-open would lose to focusIn.
    // Also don't force-close on focusIn: that fought SelectBox search typing (SO ITEM / JE Acc).
    const row = activeEditRowIndex(e.component as dxDataGrid, editorRowIndex);
    if (!syncNav || syncNav.field !== dataField || syncNav.row !== row) {
      setSyncNav(row, dataField, null, navGen);
    }
    if (isLookupCol || isNumberCol) {
      if (!isNumberCol && (pendingCaretMode === 'start' || pendingCaretMode === 'end')) return;
      // Don't select-all while the dropdown is open — that erases in-progress search text.
      if (isLookupCol && isLookupListVisible()) return;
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
    // Enter opens the list; plain field click must not (avoids Enter toggling a just-opened list).
    e.editorOptions.openOnFieldClick = false;
    e.editorOptions.openOnKeyDown = false;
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

  const onEditorKeyDown = (args: any) => {
    const key = eventKey(args);
    const editor = args?.component;
    const listOpen = isLookupCol && isLookupListVisible();
    const shift = !!args?.event?.shiftKey;

    if (listOpen && (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Enter')) {
      try {
        prevKeyDown?.(args);
      } catch {
        /* ignore */
      }
      return;
    }

    if (key.length === 1 || key === 'Backspace' || key === 'Delete') {
      // Stop select-on-focus timers so typing isn't wiped.
      clearCaretTimers();
      pendingCaretMode = null;
      if (syncNav) {
        syncNav.hopDir = null;
        syncNav.hopUntil = 0;
      }
      // Lookup search: openOnKeyDown is false (Enter-open), but typing should still
      // open the list so the caret doesn't vanish into a closed SelectBox.
      if (
        isLookupCol &&
        key.length === 1 &&
        !listOpen &&
        !args?.event?.ctrlKey &&
        !args?.event?.metaKey &&
        !args?.event?.altKey
      ) {
        openEditorDropdown(editor);
      }
    }

    if (key === 'Tab') {
      const ev = args?.event as (KeyboardEvent & { __atlasArrowHandled?: boolean }) | undefined;
      if (ev?.__atlasArrowHandled) return;
      if (isLookupCol && isLookupListVisible()) closeEditorDropdown(editor);
      const fromField = syncNav && syncNav.row === liveRowIndex() ? syncNav.field : dataField;
      navigateLinesHorizontal(
        e.component as dxDataGrid,
        shift ? -1 : 1,
        opts,
        fromField,
        liveRowIndex(),
        fromField === dataField ? editor : null,
        true
      );
      stopKey(args);
      return;
    }

    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const ev = args?.event as (KeyboardEvent & { __atlasArrowHandled?: boolean }) | undefined;
      if (ev?.__atlasArrowHandled) return;

      const input =
        (args?.event?.target as HTMLInputElement | undefined) ||
        resolveEditorInput(editor) ||
        rowsViewInput();

      if (!shouldLeaveHorizontally(key, isLookupCol, input)) {
        args?.event?.stopPropagation?.();
        return;
      }

      if (isLookupCol && isLookupListVisible()) closeEditorDropdown(editor);
      const fromField = syncNav && syncNav.row === liveRowIndex() ? syncNav.field : dataField;
      navigateLinesHorizontal(
        e.component as dxDataGrid,
        key === 'ArrowLeft' ? -1 : 1,
        opts,
        fromField,
        liveRowIndex(),
        fromField === dataField ? editor : null,
        false
      );
      stopKey(args);
      return;
    }

    if (key === 'Enter' && isLookupCol) {
      if (openEditorDropdown(editor)) {
        stopKey(args);
        return;
      }
      // Editor not ready — still block DX moveFocus and open via cell.
      openLookupInCell(e.component as dxDataGrid, liveRowIndex(), dataField);
      stopKey(args);
      return;
    }

    if (key === 'ArrowDown' || key === 'ArrowUp') {
      const ev = args?.event as (KeyboardEvent & { __atlasArrowHandled?: boolean }) | undefined;
      if (ev?.__atlasArrowHandled) return;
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
      stabilizeSelectDropdownOpen(args?.element);
    } catch {
      /* ignore */
    }
    try {
      prevInit?.(args);
    } catch {
      /* ignore */
    }
    try {
      if (isLookupCol) {
        args?.component?.option?.('openOnFieldClick', false);
        args?.component?.option?.('opened', false);
      }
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
      if (input && !(input as any).__atlasLinesNavBound) {
        (input as any).__atlasLinesNavBound = true;
        input.addEventListener(
          'keydown',
          (ev: KeyboardEvent) => {
            if (
              ev.key !== 'ArrowLeft' &&
              ev.key !== 'ArrowRight' &&
              ev.key !== 'Tab' &&
              ev.key !== 'Enter' &&
              ev.key !== 'ArrowDown' &&
              ev.key !== 'ArrowUp'
            ) {
              // Typing cancels pending select-all so it doesn't fight the user.
              if (ev.key.length === 1 || ev.key === 'Backspace' || ev.key === 'Delete') {
                clearCaretTimers();
                pendingCaretMode = null;
              }
              return;
            }
            onEditorKeyDown({ event: ev, component: args.component, key: ev.key });
          },
          true
        );
        if (!isLookupCol) {
          input.addEventListener('focus', () => {
            if (isNumberCol) {
              const paint = () => placeCaretInInput(input, 'select');
              paint();
              requestAnimationFrame(paint);
              // Single delayed paint — cancelled if user types.
              scheduleCaret(paint, 30);
              return;
            }
            const mode = pendingCaretMode;
            if (mode !== 'start' && mode !== 'end' && mode !== 'select') return;
            const paint = () => placeCaretInInput(input, mode);
            paint();
            requestAnimationFrame(paint);
            scheduleCaret(paint, 30);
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
