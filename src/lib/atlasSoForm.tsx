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

type ArrowDownOpts = {
  isPosted?: boolean;
  leftmostDataField: string;
  onAppend: () => number; // returns new row index (0-based visible)
};

/**
 * Arrow Down on last editable row → append a blank line and focus leftmost cell.
 * Otherwise let DX move to the cell below.
 */
export function handleLinesArrowDown(
  e: DataGridTypes.KeyDownEvent,
  opts: ArrowDownOpts
): void {
  if (opts.isPosted) return;
  const key = e.event?.key;
  if (key !== 'ArrowDown') return;

  const grid = e.component as dxDataGrid;
  const nav = (grid as any).getController?.('keyboardNavigation');
  const pos = nav?._focusedCellPosition as { rowIndex?: number; columnIndex?: number } | undefined;
  if (!pos || pos.rowIndex == null) return;

  const visible = grid.getVisibleRows().filter((r) => r.rowType === 'data');
  if (pos.rowIndex < visible.length - 1) return;

  e.event?.preventDefault?.();
  e.event?.stopPropagation?.();

  const newIndex = opts.onAppend();
  requestAnimationFrame(() => {
    try {
      grid.focus(grid.getCellElement(newIndex, opts.leftmostDataField) as any);
      grid.editCell(newIndex, opts.leftmostDataField);
    } catch {
      try {
        grid.editCell(newIndex, 0);
      } catch {
        /* ignore */
      }
    }
  });
}
