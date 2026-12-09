import type { ReactNode } from 'react';
import type { DataGridTypes } from 'devextreme-react/data-grid';
import { FilterRow } from 'devextreme-react/data-grid';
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

/**
 * Labeled dense field used across ATLAS document forms.
 * Use a div (not label): wrapping SelectBox in <label> makes the dropdown
 * arrow open-then-close (label re-activates the field / openOnFieldClick).
 */
export function atlasSoField(label: string, child: ReactNode, className?: string) {
  return (
    <div className={cn('atlas-so-field', className)}>
      <span className="atlas-so-label">{label}</span>
      <span className="atlas-so-control">{child}</span>
    </div>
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
          {/* Inline SVG — DXIcons column-chooser glyph has uneven bearings */}
          <svg
            className="atlas-so-cols-icon"
            width="12"
            height="12"
            viewBox="0 0 12 12"
            aria-hidden
            focusable="false"
          >
            <rect x="1.25" y="1.5" width="2.75" height="9" rx="0.4" fill="currentColor" />
            <rect x="4.625" y="1.5" width="2.75" height="9" rx="0.4" fill="currentColor" />
            <rect x="8" y="1.5" width="2.75" height="9" rx="0.4" fill="currentColor" />
          </svg>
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

/** Line-grid keyboard — Enter Tab-like + ArrowDown-append + Tab select-on-focus. */
export type { LinesArrowOpts } from './atlasLinesNav';
export {
  navigateLinesArrow,
  navigateLinesEnter,
  navigateLinesHorizontal,
  handleLinesArrowKey,
  attachLinesArrowOnEditorPreparing,
  relandActiveLinesFocus,
  scheduleRelandActiveLinesFocus,
  handleLinesArrowDown,
} from './atlasLinesNav';
