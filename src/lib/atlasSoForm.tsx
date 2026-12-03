import type { ReactNode } from 'react';
import type { DataGridTypes } from 'devextreme-react/data-grid';
import { FilterRow } from 'devextreme-react/data-grid';
import type dxDataGrid from 'devextreme/ui/data_grid';
import NumberBox from 'devextreme/ui/number_box';
import SelectBox from 'devextreme/ui/select_box';
import TextBox from 'devextreme/ui/text_box';
import { showAtlasConfirm } from './atlasConfirm';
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
  // Lookups + date columns: force TextBox. DX DateBox mask in the filter row can throw
  // getComputedStyle(null) during clear-button measure and leave the lines grid blank.
  if (
    field === 'itemCode' ||
    field === 'accountId' ||
    field === 'accountCode' ||
    field === 'warehouse' ||
    field === 'dueDate' ||
    field === 'lineDate' ||
    e.editorName === 'dxDateBox'
  ) {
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
  opts?: { disabled?: boolean; title?: string; onColumns?: () => void; columnsTitle?: string }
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
      {opts?.onColumns ? (
        <button
          type="button"
          className="atlas-so-cols-btn"
          title={opts.columnsTitle || 'Columns'}
          aria-label={opts.columnsTitle || 'Columns'}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            opts.onColumns?.();
          }}
        >
          <i className="dx-icon dx-icon-column-chooser" aria-hidden />
        </button>
      ) : null}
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
  pack?: number | null;
  price?: number | null;
  lineTotal?: number | null;
  /** Stock txn modal lines use `total` instead of `lineTotal`. */
  total?: number | null;
}): boolean {
  const code = String(row.itemCode || '').trim();
  const desc = String(row.description || '').trim();
  if (code || desc) return false;
  const qty = Number(row.qty) || 0;
  const frac = Number(row.frac) || 0;
  const pack = Number(row.pack) || 0;
  const price = Number(row.price) || 0;
  const total = Number(row.lineTotal ?? row.total) || 0;
  // Blank lines often default qty=1 / pack=1 with no item — still empty.
  const qtyDefault = qty === 0 || qty === 1;
  const packDefault = pack === 0 || pack === 1;
  if (frac === 0 && price === 0 && total === 0 && qtyDefault && packDefault) return true;
  return qty === 0 && frac === 0 && pack === 0 && price === 0 && total === 0;
}

/** Normalize Lookup setCellValue payloads (string id or full account row). */
export function normalizeAccountId(value: unknown): string {
  if (value == null || value === '') return '';
  if (typeof value === 'object') {
    const row = value as { id?: string | null };
    return String(row.id || '').trim();
  }
  return String(value).trim();
}

/** Display label for journal Account cells / lookup rows: "CODE — Name". */
export function formatGlAccountLabel(
  accountCode?: string | null,
  accountName?: string | null
): string {
  const code = String(accountCode || '').trim();
  if (!code) return '';
  const name = String(accountName || '').trim();
  return name ? `${code} — ${name}` : code;
}

/** Lookup displayExpr that tolerates object rows or raw account ids. */
export function glAccountLookupDisplayExpr(
  row: { id?: string | null; code?: string | null; name?: string | null } | string | null | undefined,
  cache?: Map<string, { id?: string | null; code?: string | null; name?: string | null }>
): string {
  if (row == null || row === '') return '';
  if (typeof row === 'string') {
    const cached = cache?.get(row.trim());
    if (cached) return formatGlAccountLabel(cached.code, cached.name);
    return row.trim();
  }
  return formatGlAccountLabel(row.code, row.name);
}

/** Non-edit cell text from the journal line row (avoids Lookup byKey blank-on-blur). */
export function glLineDisplayValue(rowData: {
  accountCode?: string | null;
  accountName?: string | null;
}): string {
  return formatGlAccountLabel(rowData?.accountCode, rowData?.accountName);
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

/**
 * In-app confirm when the line has content; empty lines skip the prompt.
 * @returns true if delete should proceed (sync or Promise).
 */
export function confirmLineDeleteIfNeeded(
  isEmpty: boolean,
  label = 'this line'
): boolean | Promise<boolean> {
  if (isEmpty) return true;
  return showAtlasConfirm({
    title: 'Delete line',
    message: `Delete ${label}?`,
    confirmText: 'Delete',
    cancelText: 'Cancel',
    danger: true,
  });
}

/**
 * Value for DataGrid `e.cancel` on row removing.
 * `true` / Promise→true cancels; empty lines return false (delete immediately).
 */
export function lineDeleteCancelFlag(
  isEmpty: boolean,
  label = 'this line'
): boolean | Promise<boolean> {
  if (isEmpty) return false;
  return showAtlasConfirm({
    title: 'Delete line',
    message: `Delete ${label}?`,
    confirmText: 'Delete',
    cancelText: 'Cancel',
    danger: true,
  }).then((ok) => !ok);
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
  gen = navGen,
  retries = 0
) {
  if (gen !== navGen) return;
  const run = () => {
    if (gen !== navGen) return;
    const rows = dataRowCount(grid);
    if (rowIndex >= rows && retries < 8) {
      window.setTimeout(() => focusEditCell(grid, rowIndex, dataFieldOrCol, gen, retries + 1), 30);
      return;
    }
    try {
      grid.editCell(rowIndex, dataFieldOrCol as any);
    } catch {
      if (retries < 8) {
        window.setTimeout(() => focusEditCell(grid, rowIndex, dataFieldOrCol, gen, retries + 1), 30);
      }
      return;
    }
    focusRowsEditorInput(grid, rowIndex, dataFieldOrCol);
    if (retries < 4) {
      window.setTimeout(() => {
        if (gen !== navGen) return;
        if (!focusRowsEditorInput(grid, rowIndex, dataFieldOrCol)) {
          focusEditCell(grid, rowIndex, dataFieldOrCol, gen, retries + 1);
        }
      }, 30);
    }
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

/** Logical cursor for rapid ←/→ — updated synchronously, independent of DX editor mount. */
type SyncNav = {
  row: number;
  field: string;
  gen: number;
  hopDir: -1 | 1 | null;
  hopUntil: number;
};
let syncNav: SyncNav | null = null;
let navGen = 0;
const HOP_CHAIN_MS = 280;

function bumpNavGen(): number {
  navGen += 1;
  return navGen;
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
function editorInstanceInCell(
  grid: dxDataGrid,
  rowIndex: number,
  dataField: string
): any | null {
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

  const targetField = field || opts.leftmostDataField;
  const targetSelects =
    lookupFields(opts).includes(String(targetField)) || isNumberDataField(grid, targetField);
  if (key === 'ArrowUp') {
    if (rowIndex <= 0) return false;
    const gen = bumpNavGen();
    closeEditCellSaving(grid, editor, field, rowIndex);
    setSyncNav(rowIndex - 1, targetField, null, gen);
    pendingCaretMode = targetSelects ? 'select' : null;
    focusEditCell(grid, rowIndex - 1, targetField, gen);
    return true;
  }

  // ArrowDown — same column below, or append + focus ITEM/Account
  if (rowIndex < rows - 1) {
    const gen = bumpNavGen();
    closeEditCellSaving(grid, editor, field, rowIndex);
    setSyncNav(rowIndex + 1, targetField, null, gen);
    pendingCaretMode = targetSelects ? 'select' : null;
    focusEditCell(grid, rowIndex + 1, targetField, gen);
    return true;
  }

  const gen = bumpNavGen();
  closeEditCellSaving(grid, editor, field, rowIndex);
  const newIndex = opts.onAppend();
  setSyncNav(newIndex, opts.leftmostDataField, null, gen);
  pendingCaretMode = 'select';
  focusEditCell(grid, newIndex, opts.leftmostDataField, gen);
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

/** True when the column edits via NumberBox (Debit/Credit/rates/etc.). */
function isNumberDataField(grid: dxDataGrid, field: string | number | null | undefined): boolean {
  if (field == null || field === '') return false;
  try {
    const cols = (grid.getVisibleColumns() || []) as any[];
    const col = cols.find((c) => c?.dataField === field);
    if (!col) return false;
    if (col.dataType === 'number') return true;
    // Some money cols omit dataType but still use NumberBox via format/editor.
    return typeof col.format === 'string' && /#/.test(col.format) && col.dataType !== 'date';
  } catch {
    return false;
  }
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
  // syncNav.row wins during rapid hops — live DOM/editor row lags behind.
  const rowIndex =
    syncNav?.row ?? activeEditRowIndex(grid, rowIndexHint ?? pos?.rowIndex);
  if (rowIndex < 0) return false;

  const { fields, indexes } = editableLineFields(grid);
  if (!fields.length) return false;

  // Prefer syncNav so rapid keys advance even while the previous editor is still mounted.
  let from = -1;
  if (syncNav && syncNav.row === rowIndex) {
    from = fields.findIndex((f) => f === syncNav!.field);
  }
  if (from < 0 && activeDataField) {
    from = fields.findIndex((f) => f === activeDataField);
  }
  if (from < 0 && pos?.columnIndex != null) from = indexes.indexOf(pos.columnIndex);
  if (from < 0) from = 0;

  const next = from + direction;
  if (next < 0 || next >= fields.length) return false;

  const nextField = fields[next];
  const nextIsLookup = lookupFields(opts).includes(String(nextField));
  const nextIsNumber = isNumberDataField(grid, nextField);
  // Lookups + number cells: select all so typing replaces (esp. Debit/Credit 0).
  const caretMode: CaretMode =
    nextIsLookup || nextIsNumber ? 'select' : direction === -1 ? 'end' : 'start';

  const gen = bumpNavGen();
  pendingCaretMode = caretMode;
  setSyncNav(rowIndex, String(nextField), direction, gen);

  // Only flush when the editor still matches the cell we're leaving.
  const fromField = String(fields[from] || '');
  const editorToFlush =
    editor && activeDataField && String(activeDataField) === fromField
      ? editor
      : editorInstanceInCell(grid, rowIndex, fromField);
  if (editorToFlush) flushEditorValueToGrid(grid, editorToFlush, fromField, rowIndex);

  try {
    grid.editCell(rowIndex, nextField as any);
  } catch {
    /* retry via focusEditCell */
  }
  focusRowsEditorInput(grid, rowIndex, nextField);
  focusEditCell(grid, rowIndex, nextField, gen);

  const applyCaret = () => {
    if (gen !== navGen) return;
    if (pendingCaretMode !== caretMode) return;
    if (!syncNav || syncNav.gen !== gen || syncNav.field !== String(nextField)) return;
    focusRowsEditorInput(grid, rowIndex, nextField);
    placeCaretInInput(rowsViewInput(), caretMode);
  };
  for (const ms of [0, 16, 40, 90, 160]) {
    window.setTimeout(applyCaret, ms);
  }
  window.setTimeout(() => {
    if (gen === navGen && pendingCaretMode === caretMode) pendingCaretMode = null;
  }, HOP_CHAIN_MS);
  return true;
}

function shouldLeaveHorizontally(
  key: 'ArrowLeft' | 'ArrowRight',
  isLookupCol: boolean,
  input: HTMLInputElement | null | undefined
): boolean {
  if (isLookupCol) return true;
  const dir: -1 | 1 = key === 'ArrowLeft' ? -1 : 1;
  // Same-direction press shortly after a hop → leave again (smooth rapid cell travel).
  if (hopArmed(dir)) return true;
  // Still placing arrival caret → hop again instead of forcing an in-cell walk first.
  if (dir === 1 && pendingCaretMode === 'start') return true;
  if (dir === -1 && pendingCaretMode === 'end') return true;
  const { atStart, atEnd, allSelected } = caretEdgeState(input);
  const empty = !String(input?.value ?? '').length;
  return empty || allSelected || (dir === -1 && atStart) || (dir === 1 && atEnd);
}

const gridArrowBound = new WeakSet<object>();
let activeLinesGrid: dxDataGrid | null = null;
let activeLinesOpts: LinesArrowOpts | null = null;
let documentArrowBound = false;

function handleGlobalLinesArrow(ev: KeyboardEvent) {
  if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
  if ((ev as any).__atlasArrowHandled) return;
  const grid = activeLinesGrid;
  const opts = activeLinesOpts;
  if (!grid || !opts || opts.isPosted) return;
  if (!syncNav) return;
  if (isLookupListVisible()) return;

  const input = rowsViewInput();
  const focusInRowsInput = !!(input && document.activeElement === input);
  const field = syncNav.field || opts.leftmostDataField;
  const isLookup = lookupFields(opts).includes(String(field));
  const leave = shouldLeaveHorizontally(ev.key as 'ArrowLeft' | 'ArrowRight', isLookup, input);

  // Mid-value caret walk inside a focused editor — don't steal.
  if (focusInRowsInput && !leave) return;
  // Focus on body/td after ↓ etc. — still hop so rapid ←/→ isn't dropped.

  const dir: -1 | 1 = ev.key === 'ArrowLeft' ? -1 : 1;
  (ev as any).__atlasArrowHandled = true;
  if (navigateLinesHorizontal(grid, dir, opts, field, syncNav.row, null)) {
    ev.preventDefault();
    ev.stopPropagation();
    ev.stopImmediatePropagation();
  }
}

/** Capture ←/→ so keys aren't lost when focus briefly leaves the input (e.g. after ↓). */
function ensureGridArrowCapture(grid: dxDataGrid, opts: LinesArrowOpts) {
  activeLinesGrid = grid;
  activeLinesOpts = opts;
  if (!documentArrowBound) {
    documentArrowBound = true;
    document.addEventListener('keydown', handleGlobalLinesArrow, true);
  }
  let el: any;
  try {
    el = typeof (grid as any).element === 'function' ? (grid as any).element() : (grid as any).element;
  } catch {
    return;
  }
  if (!el || gridArrowBound.has(el)) return;
  gridArrowBound.add(el);
  el.addEventListener('keydown', handleGlobalLinesArrow, true);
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
    const row = activeEditRowIndex(grid, syncNav?.row ?? pos?.rowIndex);
    const field =
      (syncNav && syncNav.row === row ? syncNav.field : null) ||
      (pos ? columnField(grid, pos.columnIndex) : '') ||
      opts.leftmostDataField;
    const isLookup = field !== '' && lookupFields(opts).includes(field);
    const input = rowsViewInput();
    if (!shouldLeaveHorizontally(key, isLookup, input)) return;
    if (navigateLinesHorizontal(grid, key === 'ArrowLeft' ? -1 : 1, opts, field || null, row, null)) {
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

  ensureGridArrowCapture(e.component as dxDataGrid, opts);

  const dataField = String(e.dataField || '');
  const isLookupCol = dataField !== '' && lookupFields(opts).includes(dataField);
  const isNumberCol =
    e.editorName === 'dxNumberBox' ||
    isNumberDataField(e.component as dxDataGrid, dataField);
  const editorRowIndex =
    (e as any).row?.rowIndex ?? (e as any).rowIndex ?? focusedCellPos(e.component as dxDataGrid)?.rowIndex ?? 0;
  const prevKeyDown = e.editorOptions.onKeyDown;
  const prevFocusIn = e.editorOptions.onFocusIn;
  const prevInit = e.editorOptions.onInitialized;

  const applyFocusCaret = (component: any, element?: HTMLElement | null) => {
    closeEditorDropdown(component);
    const row = activeEditRowIndex(e.component as dxDataGrid, editorRowIndex);
    // Align syncNav to the focused editor; clear hop chain on mouse jumps to another cell.
    if (!syncNav || syncNav.field !== dataField || syncNav.row !== row) {
      setSyncNav(row, dataField, null, navGen);
    }
    if (isLookupCol || isNumberCol) {
      // Number cells: always select (0 / 0.00) so typing replaces — ignore start/end hop caret.
      if (!isNumberCol && (pendingCaretMode === 'start' || pendingCaretMode === 'end')) return;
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
    // Use syncNav field when present so stale editors don't re-leave the same column.
    const fromField =
      syncNav && syncNav.row === liveRowIndex() ? syncNav.field : dataField;
    navigateLinesHorizontal(
      e.component as dxDataGrid,
      key === 'ArrowLeft' ? -1 : 1,
      opts,
      fromField,
      liveRowIndex(),
      // Only pass editor when it still belongs to the from field.
      fromField === dataField ? editor : null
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

    // Typing cancels hop-chain so caret walk resumes after a pause.
    if (key.length === 1 || key === 'Backspace' || key === 'Delete') {
      if (syncNav) {
        syncNav.hopDir = null;
        syncNav.hopUntil = 0;
      }
    }

    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const ev = args?.event as (KeyboardEvent & { __atlasArrowHandled?: boolean }) | undefined;
      if (ev?.__atlasArrowHandled) return;
      if (ev) ev.__atlasArrowHandled = true;

      const input =
        (args?.event?.target as HTMLInputElement | undefined) ||
        resolveEditorInput(editor) ||
        rowsViewInput();

      if (!shouldLeaveHorizontally(key, isLookupCol, input)) {
        // Mid-value caret walk — don't kill NumberBox handlers.
        args?.event?.stopPropagation?.();
        return;
      }

      leaveHorizontal(editor, key);
      stopKey(args);
      return;
    }

    if (key === 'Enter' && isLookupCol) {
      if (openEditorDropdown(editor)) {
        stopKey(args);
        return;
      }
    }

    if (key === 'ArrowDown' || key === 'ArrowUp') {
      const ev = args?.event as (KeyboardEvent & { __atlasArrowHandled?: boolean }) | undefined;
      if (ev?.__atlasArrowHandled) return;
      if (ev) ev.__atlasArrowHandled = true;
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
            if (isNumberCol) {
              const paint = () => placeCaretInInput(input, 'select');
              paint();
              requestAnimationFrame(paint);
              window.setTimeout(paint, 0);
              window.setTimeout(paint, 50);
              window.setTimeout(paint, 120);
              return;
            }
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
