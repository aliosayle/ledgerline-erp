import type { ReactNode } from 'react';
import type { DataGridTypes } from 'devextreme-react/data-grid';
import type dxDataGrid from 'devextreme/ui/data_grid';
import SelectBox from 'devextreme/ui/select_box';
import { cn } from './utils';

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
   * Columns where Arrow Down opens the lookup dropdown instead of leaving the cell.
   * Defaults to `[leftmostDataField]`.
   */
  dropdownDataFields?: string[];
  /** Append a blank line; return the new 0-based visible row index. */
  onAppend: () => number;
};

function dropdownFields(opts: LinesArrowOpts): string[] {
  return opts.dropdownDataFields?.length ? opts.dropdownDataFields : [opts.leftmostDataField];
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
      const dx = SelectBox.getInstance(node as Element) as { open?: () => void; option?: (n: string, v?: unknown) => unknown } | undefined;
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
    if (editor.option?.('opened')) return true; // already open — let list handle keys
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
 * Arrow Up/Down while editing or focused in the lines grid.
 *
 * Arrow Down on a lookup/ITEM column → open dropdown (do not append / change cell).
 * Arrow Down on other columns → same column below, or append + focus ITEM on new last row.
 * Arrow Up → same column above (unless dropdown is open — caller should skip).
 */
export function navigateLinesArrow(
  grid: dxDataGrid,
  key: string,
  opts: LinesArrowOpts,
  activeDataField?: string | null
): boolean {
  if (opts.isPosted) return false;
  if (key !== 'ArrowDown' && key !== 'ArrowUp') return false;

  const pos = focusedCellPos(grid);
  if (!pos) return false;

  const rows = dataRowCount(grid);
  if (rows <= 0) return false;

  const field = activeDataField || columnField(grid, pos.columnIndex);
  const isDropdownCol = field !== '' && dropdownFields(opts).includes(field);

  // ITEM / lookup: Arrow Down opens list — never append or leave the cell.
  if (key === 'ArrowDown' && isDropdownCol) {
    openLookupInCell(grid, pos.rowIndex, field);
    return true;
  }

  if (key === 'ArrowUp') {
    if (pos.rowIndex <= 0) return false;
    try {
      grid.closeEditCell();
    } catch {
      /* ignore */
    }
    focusEditCell(grid, pos.rowIndex - 1, field || opts.leftmostDataField);
    return true;
  }

  // ArrowDown on non-lookup columns
  if (pos.rowIndex < rows - 1) {
    try {
      grid.closeEditCell();
    } catch {
      /* ignore */
    }
    focusEditCell(grid, pos.rowIndex + 1, field || opts.leftmostDataField);
    return true;
  }

  const newIndex = opts.onAppend();
  try {
    grid.closeEditCell();
  } catch {
    /* ignore */
  }
  focusEditCell(grid, newIndex, opts.leftmostDataField);
  return true;
}

function eventKey(e: any): string {
  if (e?.key) return String(e.key);
  return String(e?.event?.key || '');
}

/** DataGrid onKeyDown — when cell focused (may not be editing yet). */
export function handleLinesArrowKey(
  e: DataGridTypes.KeyDownEvent,
  opts: LinesArrowOpts
): void {
  const key = eventKey(e);
  if (key !== 'ArrowDown' && key !== 'ArrowUp') return;
  const handled = navigateLinesArrow(e.component as dxDataGrid, key, opts);
  if (!handled) return;
  e.event?.preventDefault?.();
  e.event?.stopPropagation?.();
  e.event?.stopImmediatePropagation?.();
}

/**
 * Hook into cell editors so Arrow Up/Down work while editing (DX swallows grid onKeyDown).
 * On lookup/ITEM columns, Arrow Down opens the dropdown; if already open, leave keys to the list.
 */
export function attachLinesArrowOnEditorPreparing(
  e: DataGridTypes.EditorPreparingEvent,
  opts: LinesArrowOpts
): void {
  if (opts.isPosted) return;
  if (e.parentType !== 'dataRow') return;
  if (!e.editorOptions) return;

  const dataField = String(e.dataField || '');
  const isDropdownCol = dataField !== '' && dropdownFields(opts).includes(dataField);
  const prev = e.editorOptions.onKeyDown;

  e.editorOptions.onKeyDown = (args: any) => {
    try {
      prev?.(args);
    } catch {
      /* ignore */
    }
    const key = eventKey(args);
    if (key !== 'ArrowDown' && key !== 'ArrowUp') return;

    const editor = args?.component;
    const opened = !!(editor?.option?.('opened') || editor?.option?.('opened') === true);

    // While dropdown list is open, Arrow keys navigate the list — do not steal.
    if (opened && isDropdownCol) return;

    if (key === 'ArrowDown' && isDropdownCol) {
      if (openEditorDropdown(editor)) {
        args?.event?.preventDefault?.();
        args?.event?.stopPropagation?.();
        args?.event?.stopImmediatePropagation?.();
      }
      return;
    }

    const handled = navigateLinesArrow(e.component as dxDataGrid, key, opts, dataField);
    if (!handled) return;
    args?.event?.preventDefault?.();
    args?.event?.stopPropagation?.();
    args?.event?.stopImmediatePropagation?.();
  };
}

/** @deprecated use handleLinesArrowKey */
export const handleLinesArrowDown = handleLinesArrowKey;
