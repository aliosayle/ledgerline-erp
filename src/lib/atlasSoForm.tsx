import type { ReactNode } from 'react';
import type { DataGridTypes } from 'devextreme-react/data-grid';
import type dxDataGrid from 'devextreme/ui/data_grid';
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
  leftmostDataField: string;
  /** Append a blank line; return the new 0-based visible row index. */
  onAppend: () => number;
};

function focusedCellPos(grid: dxDataGrid): { rowIndex: number; columnIndex: number } | null {
  const nav = (grid as any).getController?.('keyboardNavigation');
  const pos = nav?._focusedCellPosition as { rowIndex?: number; columnIndex?: number } | undefined;
  if (!pos || pos.rowIndex == null || pos.columnIndex == null) return null;
  return { rowIndex: pos.rowIndex, columnIndex: pos.columnIndex };
}

function dataRowCount(grid: dxDataGrid): number {
  return grid.getVisibleRows().filter((r) => r.rowType === 'data').length;
}

function focusEditCell(grid: dxDataGrid, rowIndex: number, dataFieldOrCol: string | number) {
  const run = () => {
    try {
      const el = grid.getCellElement(rowIndex, dataFieldOrCol as any);
      if (el) grid.focus(el as any);
      grid.editCell(rowIndex, dataFieldOrCol as any);
    } catch {
      try {
        grid.editCell(rowIndex, 0);
      } catch {
        /* ignore */
      }
    }
  };
  requestAnimationFrame(() => requestAnimationFrame(run));
}

function columnField(grid: dxDataGrid, columnIndex: number): string | number {
  try {
    const col = grid.getVisibleColumns()?.[columnIndex] as { dataField?: string } | undefined;
    return col?.dataField ?? columnIndex;
  } catch {
    return columnIndex;
  }
}

/**
 * Arrow Up/Down while editing or focused in the lines grid.
 * Down on last row → append blank line and focus leftmost cell.
 * Returns true if the event was handled.
 */
export function navigateLinesArrow(
  grid: dxDataGrid,
  key: string,
  opts: LinesArrowOpts
): boolean {
  if (opts.isPosted) return false;
  if (key !== 'ArrowDown' && key !== 'ArrowUp') return false;

  const pos = focusedCellPos(grid);
  if (!pos) return false;

  const rows = dataRowCount(grid);
  if (rows <= 0) return false;

  const field = columnField(grid, pos.columnIndex);

  if (key === 'ArrowUp') {
    if (pos.rowIndex <= 0) return false;
    try {
      grid.closeEditCell();
    } catch {
      /* ignore */
    }
    focusEditCell(grid, pos.rowIndex - 1, field);
    return true;
  }

  // ArrowDown
  if (pos.rowIndex < rows - 1) {
    try {
      grid.closeEditCell();
    } catch {
      /* ignore */
    }
    focusEditCell(grid, pos.rowIndex + 1, field);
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

/** DataGrid onKeyDown — works when cell is focused but not always while typing in an editor. */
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
 */
export function attachLinesArrowOnEditorPreparing(
  e: DataGridTypes.EditorPreparingEvent,
  opts: LinesArrowOpts
): void {
  if (opts.isPosted) return;
  if (e.parentType !== 'dataRow') return;
  if (!e.editorOptions) return;

  const prev = e.editorOptions.onKeyDown;
  e.editorOptions.onKeyDown = (args: any) => {
    try {
      prev?.(args);
    } catch {
      /* ignore */
    }
    const key = eventKey(args);
    if (key !== 'ArrowDown' && key !== 'ArrowUp') return;
    const handled = navigateLinesArrow(e.component as dxDataGrid, key, opts);
    if (!handled) return;
    args?.event?.preventDefault?.();
    args?.event?.stopPropagation?.();
    args?.event?.stopImmediatePropagation?.();
  };
}

/** @deprecated use handleLinesArrowKey */
export const handleLinesArrowDown = handleLinesArrowKey;
