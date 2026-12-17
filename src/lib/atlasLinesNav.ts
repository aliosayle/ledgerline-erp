/**
 * ATLAS line-grid keyboard helpers (Ali 2026-12-09).
 *
 * Stock DevExtreme editing, plus:
 * 1. ITEM/lookup Enter → wait for pending search if needed, select best match, stay on cell
 * 2. Enter again (match already selected) → next editable cell (Tab-like)
 * 3. Enter on last editable of row → next row ITEM, or append + ITEM on last row
 * 4. ArrowDown on lookup (list closed) → open dropdown
 * 5. ArrowDown on other cells → same column on row below; last row → append + ITEM
 * 6. Tab / focus into a cell editor → select contents so typing replaces
 *
 * No Excel-style ←→ hops, Acc→Cur sticky focus, or document capture layer.
 */
import type { DataGridTypes } from 'devextreme-react/data-grid';
import type dxDataGrid from 'devextreme/ui/data_grid';

type StabilizedEl = HTMLElement & { __atlasSelectStabilize?: boolean };

/** Keep SelectBox arrow-click from bubbling closed by a wrapping label/field. */
function stabilizeSelectDropdownOpen(element: Element | null | undefined) {
  const el = element as StabilizedEl | null;
  if (!el || el.__atlasSelectStabilize) return;
  el.__atlasSelectStabilize = true;
  const stopIfArrow = (ev: Event) => {
    const t = ev.target as HTMLElement | null;
    if (t?.closest?.('.dx-dropdowneditor-button, .dx-dropdowneditor-icon, .dx-clear-button-area')) {
      ev.stopPropagation();
    }
  };
  el.addEventListener('mousedown', stopIfArrow, false);
  el.addEventListener('click', stopIfArrow, false);
}

export type LinesArrowOpts = {
  isPosted?: boolean;
  leftmostDataField: string;
  lookupDataFields?: string[];
  /** @deprecated use lookupDataFields */
  dropdownDataFields?: string[];
  onAppend: () => number;
};

const discoveredLookups = new WeakMap<object, Set<string>>();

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

function configuredLookupFields(opts: LinesArrowOpts): string[] {
  if (opts.lookupDataFields?.length) return opts.lookupDataFields;
  if (opts.dropdownDataFields?.length) return opts.dropdownDataFields;
  return [opts.leftmostDataField];
}

function isLookupField(
  grid: dxDataGrid,
  field: string | null | undefined,
  opts: LinesArrowOpts
): boolean {
  const f = String(field || '');
  if (!f) return false;
  if (configuredLookupFields(opts).includes(f)) return true;
  if (discoveredLookups.get(grid as unknown as object)?.has(f)) return true;
  try {
    const cols = (grid.getVisibleColumns?.() || []) as any[];
    const col = cols.find((c) => c?.dataField === f);
    if (col?.lookup) {
      noteLookupField(grid, f);
      return true;
    }
  } catch {
    /* ignore */
  }
  return false;
}

function lookupOverlaySelector(): string {
  return [
    '.dx-selectbox-popup-wrapper:not(.dx-state-invisible)',
    '.dx-overlay-wrapper.dx-selectbox-popup-wrapper:not(.dx-state-invisible)',
    '.dx-lookup-popup-wrapper:not(.dx-state-invisible)',
    '.dx-dropdowneditor-overlay:not(.dx-state-invisible)',
  ].join(', ');
}

function isLookupDropdownOpen(): boolean {
  return !!document.querySelector(lookupOverlaySelector());
}

/** Hide overlays DX leaves visible after async CustomStore select (Loading…). */
function hideStuckLookupOverlays(): void {
  try {
    document.querySelectorAll(lookupOverlaySelector()).forEach((node) => {
      const el = node as HTMLElement;
      el.classList.add('dx-state-invisible');
      el.style.visibility = 'hidden';
      el.style.pointerEvents = 'none';
    });
  } catch {
    /* ignore */
  }
}

function forceCloseLookup(editor?: any | null): void {
  closeEditorDropdown(editor);
  hideStuckLookupOverlays();
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => window.setTimeout(resolve, ms));
}

function readEditorInputText(editor: any): string {
  try {
    const root =
      typeof editor?.element === 'function' ? editor.element() : editor?.element;
    const input = root?.querySelector?.('input.dx-texteditor-input') as HTMLInputElement | null;
    if (input) return String(input.value ?? '').trim();
  } catch {
    /* ignore */
  }
  try {
    return String(editor?.option?.('text') ?? '').trim();
  } catch {
    return '';
  }
}

function lookupValueExprKey(editor: any): string {
  try {
    const ve = editor?.option?.('valueExpr');
    if (typeof ve === 'string' && ve && ve !== 'this') return ve;
  } catch {
    /* ignore */
  }
  return 'itemCode';
}

function itemField(item: any, field: string): string {
  if (item == null) return '';
  if (typeof item !== 'object') return String(item);
  if (field in item) return String(item[field] ?? '');
  return '';
}

/** Human-typed codes for Acc/ITEM/etc. even when valueExpr is `id`. */
function lookupMatchTokens(item: any, valueKey: string): string[] {
  if (item == null) return [];
  if (typeof item !== 'object') return [String(item)];
  const keys = [valueKey, 'code', 'itemCode', 'name', 'description', 'description2'];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const k of keys) {
    if (!k) continue;
    const v = itemField(item, k).trim();
    if (!v) continue;
    const low = v.toLowerCase();
    if (seen.has(low)) continue;
    seen.add(low);
    out.push(v);
  }
  return out;
}

function pickBestLookupMatch(items: any[], typed: string, valueKey: string): any | null {
  if (!items?.length) return null;
  const q = typed.trim().toLowerCase();
  if (!q) return items[0] ?? null;
  // Prefer exact / prefix on business codes (code, itemCode) before opaque ids.
  const exactCode = items.find((it) => {
    const code = itemField(it, 'code').toLowerCase() || itemField(it, 'itemCode').toLowerCase();
    return code === q;
  });
  if (exactCode) return exactCode;
  const exact = items.find((it) =>
    lookupMatchTokens(it, valueKey).some((t) => t.toLowerCase() === q)
  );
  if (exact) return exact;
  const startsCode = items.find((it) => {
    const code = itemField(it, 'code').toLowerCase() || itemField(it, 'itemCode').toLowerCase();
    return !!code && code.startsWith(q);
  });
  if (startsCode) return startsCode;
  const starts = items.find((it) =>
    lookupMatchTokens(it, valueKey).some((t) => t.toLowerCase().startsWith(q))
  );
  if (starts) return starts;
  const contains = items.find((it) =>
    lookupMatchTokens(it, valueKey).some((t) => t.toLowerCase().includes(q))
  );
  // Never fall back to items[0] on a typed query — stale open-list rows (e.g. Acc ".")
  // would win before CustomStore search returns the real code match.
  return contains || null;
}

function getLookupDataSourceItems(editor: any): any[] {
  try {
    const ds = editor?.getDataSource?.();
    const items = ds?.items?.();
    if (Array.isArray(items) && items.length) return items;
  } catch {
    /* ignore */
  }
  try {
    const items = editor?.option?.('items');
    if (Array.isArray(items) && items.length) return items;
  } catch {
    /* ignore */
  }
  return [];
}

async function loadLookupItemsForSearch(editor: any, typed: string): Promise<any[]> {
  const q = typed.trim();
  try {
    const ds = editor?.getDataSource?.();
    const store = ds?.store?.() ?? ds?.store;
    if (store && typeof store.load === 'function') {
      const result = await store.load({
        searchValue: q,
        skip: 0,
        take: 50,
        filter: q ? undefined : undefined,
      });
      if (Array.isArray(result)) return result;
      if (result && Array.isArray(result.data)) return result.data;
    }
  } catch {
    /* ignore */
  }
  try {
    const ds = editor?.getDataSource?.();
    if (ds && typeof ds.load === 'function') {
      // Force search text into the SelectBox so DX filters/loads.
      try {
        editor.option?.('searchValue', q);
      } catch {
        /* ignore */
      }
      await ds.load();
      const items = ds.items?.();
      if (Array.isArray(items)) return items;
    }
  } catch {
    /* ignore */
  }
  return getLookupDataSourceItems(editor);
}

function applyLookupMatch(editor: any, item: any): boolean {
  if (!editor || item == null) return false;
  try {
    const valueKey = lookupValueExprKey(editor);
    const ve = editor.option?.('valueExpr');
    let key: any;
    if (typeof ve === 'function') key = ve(item);
    else if (typeof ve === 'string' && ve && ve !== 'this') key = item?.[ve];
    else if (typeof item !== 'object') key = item;
    else key = item?.[valueKey] ?? item?.id ?? item?.code;
    if (key == null || key === '') return false;
    editor.option('value', key);
    try {
      const code = itemField(item, 'code') || itemField(item, 'itemCode');
      if (code) editor.option?.('text', code);
    } catch {
      /* ignore */
    }
    // Cur / Acc SelectBox: push value into the grid edit row (setCellValue).
    try {
      editor.option?.('onValueChanged')?.({ value: key, component: editor, event: null });
    } catch {
      /* ignore */
    }
    forceCloseLookup(editor);
    return true;
  } catch {
    return false;
  }
}

/**
 * Typed "f001" + Enter before CustomStore results land → wait, then select F001.
 * Returns true if a match was applied (caller should stay on the cell).
 */
async function waitAndSelectLookupMatch(editor: any, typed: string): Promise<boolean> {
  const q = typed.trim();
  if (!q || !editor) return false;

  const valueKey = lookupValueExprKey(editor);
  const finish = (match: any): boolean => {
    if (!match || !applyLookupMatch(editor, match)) return false;
    // Async load can reopen "Loading…" overlay after close — stamp it shut.
    forceCloseLookup(editor);
    window.setTimeout(() => forceCloseLookup(editor), 0);
    window.setTimeout(() => forceCloseLookup(editor), 40);
    return true;
  };

  // Prefer store load without opening UI (avoids stuck Loading overlay).
  let match = pickBestLookupMatch(getLookupDataSourceItems(editor), q, valueKey);
  if (finish(match)) return true;

  try {
    const loaded = await loadLookupItemsForSearch(editor, q);
    match = pickBestLookupMatch(loaded, q, valueKey);
    if (finish(match)) return true;
  } catch {
    /* ignore */
  }

  // Fall back: open list + poll while DX search debounce catches up.
  try {
    openEditorDropdown(editor);
  } catch {
    /* ignore */
  }

  for (let i = 0; i < 24; i++) {
    await sleep(50);
    match = pickBestLookupMatch(getLookupDataSourceItems(editor), q, valueKey);
    if (finish(match)) return true;
    if (i === 4 || i === 12) {
      try {
        const loaded = await loadLookupItemsForSearch(editor, q);
        match = pickBestLookupMatch(loaded, q, valueKey);
        if (finish(match)) return true;
      } catch {
        /* ignore */
      }
    }
  }
  return false;
}

function lookupAlreadyMatched(editor: any, typed: string): boolean {
  try {
    const value = editor?.option?.('value');
    if (value == null || value === '') return false;
    const valueStr = String(value).trim().toLowerCase();
    if (!valueStr) return false;
    const q = typed.trim().toLowerCase();
    if (!q) return true; // value set, empty search text → confirmed
    if (valueStr === q) return true;
    // Display text often "F001 — DESC…"; accept when it starts with the code.
    const text = readEditorInputText(editor).toLowerCase();
    if (text === valueStr) return true;
    if (text.startsWith(valueStr)) return true;
    // Typed code equals/prefixes selected key (e.g. still "f001" after select before display refresh)
    if (valueStr === q || valueStr.startsWith(q) || q.startsWith(valueStr)) return true;
    // "F001 — …" typed/display contains exact code token
    if (new RegExp(`(^|\\s)${valueStr}(\\s|—|-)`, 'i').test(typed) || text.startsWith(valueStr))
      return true;

    // Acc / voucher lookups: valueExpr is often `id` while the input shows "CODE — name".
    // Treat enriched display (or matching business code) as a confirmed selection.
    if (text.includes('—') || /\s[-–]\s/.test(text)) return true;
    const valueKey = lookupValueExprKey(editor);
    const items = getLookupDataSourceItems(editor);
    const selected =
      items.find((it) => String(itemField(it, valueKey)).toLowerCase() === valueStr) ||
      items.find((it) => String(it?.id ?? '').toLowerCase() === valueStr);
    if (selected) {
      const tokens = lookupMatchTokens(selected, valueKey).map((t) => t.toLowerCase());
      if (tokens.some((t) => t === q || text.startsWith(t) || q.startsWith(t))) return true;
    }
    return false;
  } catch {
    return false;
  }
}

function dataRowCount(grid: dxDataGrid): number {
  try {
    const rows = grid.getVisibleRows?.() || [];
    return rows.filter((r: any) => r?.rowType === 'data').length;
  } catch {
    return 0;
  }
}

function focusedDataRowIndex(grid: dxDataGrid): number {
  try {
    const nav = (grid as any).getController?.('keyboardNavigation');
    const fromNav = nav?.getVisibleRowIndex?.();
    if (typeof fromNav === 'number' && fromNav >= 0) return fromNav;
  } catch {
    /* ignore */
  }
  try {
    const row = (grid as any).option?.('focusedRowIndex');
    if (typeof row === 'number' && row >= 0) return row;
  } catch {
    /* ignore */
  }
  try {
    const edit = (grid as any).getController?.('editing');
    const key = edit?.getEditRowKey?.();
    if (key != null) {
      const idx = grid.getRowIndexByKey?.(key);
      if (typeof idx === 'number' && idx >= 0) return idx;
    }
  } catch {
    /* ignore */
  }
  return -1;
}

function focusedDataField(grid: dxDataGrid): string {
  try {
    const colIdx = (grid as any).option?.('focusedColumnIndex');
    if (typeof colIdx === 'number' && colIdx >= 0) {
      const cols = (grid.getVisibleColumns?.() || []) as any[];
      const f = cols[colIdx]?.dataField;
      if (f) return String(f);
    }
  } catch {
    /* ignore */
  }
  try {
    const edit = (grid as any).getController?.('editing');
    const col = edit?._editColumnIndex ?? edit?.option?.('editColumnName');
    if (typeof col === 'string' && col) return col;
    if (typeof col === 'number' && col >= 0) {
      const cols = (grid.getVisibleColumns?.() || []) as any[];
      const f = cols[col]?.dataField;
      if (f) return String(f);
    }
  } catch {
    /* ignore */
  }
  return '';
}

/** Visible, editable data fields in display order (skips command / read-only). */
function editableDataFields(grid: dxDataGrid): string[] {
  try {
    const cols = (grid.getVisibleColumns?.() || []) as any[];
    const out: string[] = [];
    for (const c of cols) {
      const field = c?.dataField != null ? String(c.dataField) : '';
      if (!field) continue;
      if (c?.type === 'buttons' || c?.type === 'drag' || c?.command) continue;
      if (c?.allowEditing === false) continue;
      // DX marks calculated / non-edit columns with allowEditing false; default is editable.
      out.push(field);
    }
    return out;
  } catch {
    return [];
  }
}

function selectInputContents(input: HTMLInputElement | null | undefined) {
  if (!input || input.disabled || input.readOnly) return;
  try {
    if (typeof input.select === 'function') input.select();
    else if (typeof input.setSelectionRange === 'function') {
      input.setSelectionRange(0, (input.value || '').length);
    }
  } catch {
    /* ignore */
  }
}

function selectEditorContents(component: any, element?: HTMLElement | null) {
  try {
    const root =
      element ||
      (typeof component?.element === 'function' ? component.element() : component?.element);
    const input = root?.querySelector?.('input.dx-texteditor-input') as HTMLInputElement | null;
    selectInputContents(input);
  } catch {
    /* ignore */
  }
}

function openEditorDropdown(editor: any): boolean {
  if (!editor) return false;
  try {
    if (typeof editor.open === 'function') {
      editor.open();
      return true;
    }
  } catch {
    /* ignore */
  }
  try {
    editor.option?.('opened', true);
    return !!editor.option?.('opened');
  } catch {
    return false;
  }
}

function closeEditorDropdown(editor: any): void {
  if (!editor) return;
  try {
    if (typeof editor.close === 'function') editor.close();
    else editor.option?.('opened', false);
  } catch {
    /* ignore */
  }
}

function editorRoot(editor: any): HTMLElement | null {
  try {
    const el =
      typeof editor?.element === 'function' ? editor.element() : editor?.element;
    return (el as HTMLElement) || null;
  } catch {
    return null;
  }
}

/**
 * Flush typed input into the DX editor *before* leaving the cell.
 * Enter/ArrowDown capture runs before NumberBox commits, so without this the
 * grid closes the edit buffer and the typed QTY/PRICE/etc. resets.
 */
function commitEditorValue(grid: dxDataGrid, editor?: any | null): void {
  try {
    const root = editorRoot(editor);
    const input = (root?.querySelector?.('input.dx-texteditor-input') ||
      document.activeElement) as HTMLInputElement | null;
    if (input?.matches?.('input.dx-texteditor-input') && editor?.option) {
      const raw = String(input.value ?? '');
      const isSelect =
        editor.NAME === 'dxSelectBox' ||
        editor.NAME === 'dxLookup' ||
        editor.NAME === 'dxDropDownBox' ||
        root?.classList?.contains?.('dx-selectbox') ||
        root?.classList?.contains?.('dx-lookup') ||
        input.closest?.('.dx-selectbox, .dx-lookup, .dx-dropdowneditor') != null;
      // Never rewrite SelectBox from display text (would wipe valueExpr / break ITEM→QTY).
      if (!isSelect) {
        const isNum =
          editor.NAME === 'dxNumberBox' ||
          root?.classList?.contains?.('dx-numberbox') ||
          input.closest?.('.dx-numberbox') != null;
        if (isNum) {
          const cleaned = raw.replace(/,/g, '').trim();
          const n = cleaned === '' ? 0 : Number(cleaned);
          if (!Number.isNaN(n)) editor.option('value', n);
        } else {
          editor.option('value', raw);
        }
        try {
          input.dispatchEvent(new Event('change', { bubbles: true }));
        } catch {
          /* ignore */
        }
      }
    }
  } catch {
    /* ignore */
  }

  // Push pending editor value into the grid edit row / cell.
  try {
    const editing = (grid as any).getController?.('editing');
    if (editing) {
      try {
        editing._updateEditData?.();
      } catch {
        /* ignore */
      }
      try {
        // Cell mode: apply current editor to edit data before close/move.
        editing._saveEditDataBasedOnChange?.();
      } catch {
        /* ignore */
      }
      try {
        const params = editing.getEditDataParams?.() || editing._editData;
        void params;
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* ignore */
  }
}

function landEditCell(grid: dxDataGrid, rowIndex: number, field: string) {
  const land = () => {
    try {
      grid.focus?.(grid.getCellElement?.(rowIndex, field as any) as any);
    } catch {
      /* ignore */
    }
    try {
      grid.editCell(rowIndex, field as any);
    } catch {
      /* ignore */
    }
    try {
      const cell = grid.getCellElement?.(rowIndex, field as any) as HTMLElement | undefined;
      const input = cell?.querySelector?.(
        'input.dx-texteditor-input'
      ) as HTMLInputElement | null;
      if (input) {
        input.focus();
        selectInputContents(input);
      }
    } catch {
      /* ignore */
    }
  };
  land();
  requestAnimationFrame(land);
  // Extra retries: JE/voucher setState + DataGrid remount often lags past 60ms.
  for (const ms of [40, 80, 140, 220]) {
    window.setTimeout(land, ms);
  }
}

/** Commit typed value, then close the active cell editor (does not discard). */
function commitAndCloseEditor(grid: dxDataGrid, editor?: any | null) {
  commitEditorValue(grid, editor);
  try {
    closeEditorDropdown(editor);
  } catch {
    /* ignore */
  }
  try {
    // Prefer save path: closeEditCell after value flush keeps the committed value.
    grid.closeEditCell?.();
  } catch {
    /* ignore */
  }
  try {
    (grid as any).getController?.('editing')?.closeEditCell?.();
  } catch {
    /* ignore */
  }
}

/**
 * Enter (list closed): next editable cell in the row (Tab-like).
 * On last editable of the row → next row leftmost, or append + leftmost.
 * Enter while lookup list is open → not handled here (DX selects highlighted item).
 */
function editorDropdownOpened(editor?: any | null): boolean {
  try {
    return !!editor?.option?.('opened');
  } catch {
    return false;
  }
}

export function navigateLinesEnter(
  grid: dxDataGrid,
  opts: LinesArrowOpts,
  activeDataField?: string | null,
  editor?: any | null,
  rowIndexHint?: number | null
): boolean {
  if (opts.isPosted) return false;
  if (isLookupDropdownOpen()) {
    const typed = editor ? readEditorInputText(editor) : '';
    const matched = !!(editor && lookupAlreadyMatched(editor, typed));
    // After Acc/ITEM early-Enter select, DX often leaves opened=true + a stuck overlay.
    // If the value is already confirmed, force-close and continue Tab-like advance.
    if (matched || (editor && editor.option?.('value') != null && String(editor.option('value')).trim() !== '')) {
      forceCloseLookup(editor);
    } else if (editorDropdownOpened(editor)) {
      // Real open list with no confirmed value → leave Enter to DX / wait path.
      return false;
    } else {
      return false;
    }
  }

  const rows = dataRowCount(grid);
  if (rows <= 0) return false;
  const rowIndex =
    typeof rowIndexHint === 'number' && rowIndexHint >= 0
      ? rowIndexHint
      : focusedDataRowIndex(grid);
  if (rowIndex < 0) return false;

  const fields = editableDataFields(grid);
  if (!fields.length) return false;

  const field =
    String(activeDataField || '') || focusedDataField(grid) || opts.leftmostDataField;
  let colIdx = fields.indexOf(field);
  if (colIdx < 0) {
    // Current field not in editable list — start from leftmost.
    colIdx = -1;
  }

  const nextCol = colIdx + 1;
  if (nextCol < fields.length) {
    commitAndCloseEditor(grid, editor);
    landEditCell(grid, rowIndex, fields[nextCol]);
    return true;
  }

  // End of row → next row leftmost, or append.
  commitAndCloseEditor(grid, editor);
  if (rowIndex < rows - 1) {
    landEditCell(grid, rowIndex + 1, opts.leftmostDataField || fields[0]);
    return true;
  }

  let newIndex = -1;
  try {
    newIndex = opts.onAppend();
  } catch {
    return false;
  }
  if (typeof newIndex !== 'number' || newIndex < 0) newIndex = rows;
  landEditCell(grid, newIndex, opts.leftmostDataField || fields[0]);
  return true;
}

/**
 * ArrowDown:
 * - lookup/ITEM (list closed) → open dropdown
 * - row below exists → edit same column on next row (stops NumberBox spin)
 * - last row → append + leftmost field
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
  if (key !== 'ArrowDown') return false;
  if (isLookupDropdownOpen()) return false;

  const rows = dataRowCount(grid);
  if (rows <= 0) return false;
  const rowIndex =
    typeof rowIndexHint === 'number' && rowIndexHint >= 0
      ? rowIndexHint
      : focusedDataRowIndex(grid);
  if (rowIndex < 0) return false;

  const field =
    String(activeDataField || '') || focusedDataField(grid) || opts.leftmostDataField;

  // ITEM / Acc / other lookups: ↓ opens the list (never append / never leave).
  if (isLookupField(grid, field, opts)) {
    if (editor && openEditorDropdown(editor)) return true;
    try {
      grid.editCell(rowIndex, field as any);
    } catch {
      /* ignore */
    }
    window.setTimeout(() => {
      try {
        const cell = grid.getCellElement?.(rowIndex, field as any) as HTMLElement | undefined;
        const root = cell?.querySelector?.('.dx-selectbox, .dx-lookup, .dx-dropdowneditor') as any;
        const instance =
          (root && (window as any).DevExpress?.ui?.dxSelectBox?.getInstance?.(root)) ||
          (root && (window as any).DevExpress?.ui?.dxLookup?.getInstance?.(root));
        if (instance) openEditorDropdown(instance);
        else {
          const input = cell?.querySelector?.('input.dx-texteditor-input') as HTMLElement | null;
          input?.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
          );
        }
      } catch {
        /* ignore */
      }
    }, 0);
    return true;
  }

  // Mid-grid: leave editor and go to same column on the row below.
  if (rowIndex < rows - 1) {
    commitAndCloseEditor(grid, editor);
    landEditCell(grid, rowIndex + 1, field);
    return true;
  }

  // Last row: commit amounts first, then append + leftmost (JE copies Dr↔Cr from prev).
  commitAndCloseEditor(grid, editor);
  let newIndex = -1;
  try {
    newIndex = opts.onAppend();
  } catch {
    return false;
  }
  if (typeof newIndex !== 'number' || newIndex < 0) newIndex = rows;
  landEditCell(grid, newIndex, opts.leftmostDataField);
  return true;
}

/** @deprecated horizontal custom nav not restored as ←→; Enter uses navigateLinesEnter. */
export function navigateLinesHorizontal(
  grid: dxDataGrid,
  dir: -1 | 1,
  opts: LinesArrowOpts,
  fromField?: string | null,
  rowIndexHint?: number | null,
  editor?: any | null,
  _isTab?: boolean
): boolean {
  if (dir !== 1) return false;
  return navigateLinesEnter(grid, opts, fromField, editor, rowIndexHint);
}

/** Grid-level ArrowDown / Enter (when cell focused / not always in editor). */
export function handleLinesArrowKey(
  e: DataGridTypes.KeyDownEvent,
  opts: LinesArrowOpts
): void {
  if (opts.isPosted) return;
  const key = String((e.event as KeyboardEvent | undefined)?.key || '');
  if (key !== 'ArrowDown' && key !== 'Enter') return;
  if (isLookupDropdownOpen()) return;
  const grid = e.component as dxDataGrid;
  const handled =
    key === 'Enter'
      ? navigateLinesEnter(grid, opts)
      : navigateLinesArrow(grid, key, opts);
  if (!handled) return;
  e.event?.preventDefault?.();
  e.event?.stopPropagation?.();
  e.event?.stopImmediatePropagation?.();
}

/** @deprecated use handleLinesArrowKey */
export const handleLinesArrowDown = handleLinesArrowKey;

export function relandActiveLinesFocus(_retries = 0): void {
  /* not restored */
}

export function scheduleRelandActiveLinesFocus(): void {
  /* not restored */
}

/**
 * Editor preparing:
 * - SelectBox arrow-click stabilize + note lookup fields
 * - Select-all on focus
 * - Enter: Tab-like next cell (list open → leave to DX select)
 * - ArrowDown: open list (lookups) / move below / append on last row
 */
export function attachLinesArrowOnEditorPreparing(
  e: DataGridTypes.EditorPreparingEvent,
  opts: LinesArrowOpts
): void {
  if (opts.isPosted) return;
  if (e.parentType !== 'dataRow') return;
  if (!e.editorOptions) return;

  const dataField = String(e.dataField || '');
  const isSelect =
    e.editorName === 'dxSelectBox' ||
    e.editorName === 'dxLookup' ||
    e.editorName === 'dxDropDownBox' ||
    !!(e as any).lookup;
  if (isSelect && dataField) noteLookupField(e.component as dxDataGrid, dataField);

  const prevInit = e.editorOptions.onInitialized;
  const prevFocusIn = e.editorOptions.onFocusIn;
  const prevKeyDown = e.editorOptions.onKeyDown;
  const prevValueChanged = e.editorOptions.onValueChanged;
  const editorRowIndex =
    (e as any).row?.rowIndex ?? (e as any).rowIndex ?? focusedDataRowIndex(e.component as dxDataGrid);

  const applySelect = (component: any, element?: HTMLElement | null) => {
    if (isLookupDropdownOpen()) return;
    selectEditorContents(component, element);
  };

  e.editorOptions.onFocusIn = (args: any) => {
    try {
      prevFocusIn?.(args);
    } catch {
      /* ignore */
    }
    applySelect(args?.component, args?.element);
    requestAnimationFrame(() => applySelect(args?.component, args?.element));
  };

  const markLookupReadyToAdvance = (grid: dxDataGrid) => {
    (grid as any).__atlasLookupReadyAt = { field: dataField, at: Date.now() };
  };
  const lookupReadyToAdvance = (grid: dxDataGrid): boolean => {
    const ready = (grid as any).__atlasLookupReadyAt as
      | { field?: string; at?: number }
      | undefined;
    if (!ready || ready.field !== dataField) return false;
    // Ignore the same Enter that just selected (DX moveFocus / reopen races).
    return Date.now() - (ready.at || 0) > 100;
  };
  const clearLookupReady = (grid: dxDataGrid) => {
    const ready = (grid as any).__atlasLookupReadyAt;
    if (ready?.field === dataField) (grid as any).__atlasLookupReadyAt = null;
  };

  // After ITEM/lookup select (mouse), soft-focus. Ready-to-advance is set only from
  // Enter select paths — ArrowDown instant value must NOT mark ready (would skip stay).
  if (isSelect) {
    e.editorOptions.onValueChanged = (args: any) => {
      try {
        prevValueChanged?.(args);
      } catch {
        /* ignore */
      }
      window.setTimeout(() => {
        try {
          if (isLookupDropdownOpen()) return;
          const ed = args?.component;
          const root =
            typeof ed?.element === 'function' ? ed.element() : ed?.element;
          const input = root?.querySelector?.(
            'input.dx-texteditor-input'
          ) as HTMLInputElement | null;
          if (input && document.activeElement !== input) {
            input.focus();
            selectInputContents(input);
          }
        } catch {
          /* ignore */
        }
      }, 30);
    };
  }

  /** After ITEM select, DX enterKeyAction:moveFocus may already have hopped to QTY — pull back. */
  const stayOnLookupCell = (editor: any, grid: dxDataGrid, row: number) => {
    markLookupReadyToAdvance(grid);
    const rebound = () => {
      try {
        const current = focusedDataField(grid);
        if (dataField && current && current !== dataField) {
          landEditCell(grid, row, dataField);
          return;
        }
        const root =
          typeof editor?.element === 'function' ? editor.element() : editor?.element;
        const input = root?.querySelector?.(
          'input.dx-texteditor-input'
        ) as HTMLInputElement | null;
        if (input && document.body.contains(input)) {
          input.focus();
          selectInputContents(input);
          return;
        }
        if (dataField) landEditCell(grid, row, dataField);
      } catch {
        /* ignore */
      }
    };
    rebound();
    requestAnimationFrame(rebound);
    window.setTimeout(rebound, 40);
  };

  const runLookupEnter = (editor: any, grid: dxDataGrid, row: number) => {
    const typed = readEditorInputText(editor);
    const hasValue = (() => {
      try {
        const v = editor?.option?.('value');
        return v != null && String(v).trim() !== '';
      } catch {
        return false;
      }
    })();
    // Confirmed match (or prior early-Enter select stamped ready): first Enter stays;
    // next Enter (≥100ms) advances — works for ITEM (valueExpr=code) and Acc (valueExpr=id).
    if (lookupAlreadyMatched(editor, typed) || (hasValue && lookupReadyToAdvance(grid))) {
      if (lookupReadyToAdvance(grid)) {
        forceCloseLookup(editor);
        const moved = navigateLinesEnter(grid, opts, dataField || null, editor, row);
        if (moved) clearLookupReady(grid);
        else {
          // Overlay/focus race — keep ready and rebound so the next Enter can advance.
          stayOnLookupCell(editor, grid, row);
        }
        return;
      }
      forceCloseLookup(editor);
      stayOnLookupCell(editor, grid, row);
      return;
    }
    // Typed search (or empty list still loading) → wait + select; stay on cell.
    if (typed) {
      if ((editor as any).__atlasLookupEnterBusy) return;
      (editor as any).__atlasLookupEnterBusy = true;
      void (async () => {
        try {
          const ok = await waitAndSelectLookupMatch(editor, typed);
          if (ok) {
            forceCloseLookup(editor);
            stayOnLookupCell(editor, grid, row);
          }
        } finally {
          (editor as any).__atlasLookupEnterBusy = false;
        }
      })();
      return;
    }
    // No text — normal leave.
    if (!isLookupDropdownOpen()) {
      navigateLinesEnter(grid, opts, dataField || null, editor, row);
    }
  };

  const handleNavKey = (args: any, key: string): boolean => {
    const grid = e.component as dxDataGrid;
    const row =
      typeof editorRowIndex === 'number' && editorRowIndex >= 0
        ? editorRowIndex
        : focusedDataRowIndex(grid);
    if (key === 'Enter') {
      if (isSelect) {
        runLookupEnter(args?.component, grid, row);
        return true; // always handle on lookup — includes early Enter wait
      }
      if (isLookupDropdownOpen()) return false;
      return navigateLinesEnter(grid, opts, dataField || null, args?.component, row);
    }
    if (key === 'ArrowDown') {
      if (isLookupDropdownOpen()) return false;
      return navigateLinesArrow(grid, 'ArrowDown', opts, dataField || null, args?.component, row);
    }
    return false;
  };

  e.editorOptions.onKeyDown = (args: any) => {
    const key = String(args?.event?.key || args?.key || '');
    if (key === 'Enter' || key === 'ArrowDown') {
      if (handleNavKey(args, key)) {
        args?.event?.preventDefault?.();
        args?.event?.stopPropagation?.();
        args?.event?.stopImmediatePropagation?.();
        return;
      }
    }
    try {
      prevKeyDown?.(args);
    } catch {
      /* ignore */
    }
  };

  // NumberBox: no spin on ArrowDown; flush typed value on focus-out (click away).
  if (e.editorName === 'dxNumberBox') {
    e.editorOptions.step = 0;
    const prevFocusOut = e.editorOptions.onFocusOut;
    e.editorOptions.onFocusOut = (args: any) => {
      try {
        commitEditorValue(e.component as dxDataGrid, args?.component);
      } catch {
        /* ignore */
      }
      try {
        prevFocusOut?.(args);
      } catch {
        /* ignore */
      }
    };
  }

  e.editorOptions.onInitialized = (args: any) => {
    if (isSelect) {
      try {
        stabilizeSelectDropdownOpen(args?.element);
      } catch {
        /* ignore */
      }
    }
    try {
      prevInit?.(args);
    } catch {
      /* ignore */
    }
    try {
      args?.component?.on?.('focusIn', () => applySelect(args.component));
    } catch {
      /* ignore */
    }
    try {
      const root =
        (typeof args?.component?.element === 'function'
          ? args.component.element()
          : args?.component?.element) || args?.element;
      const input = root?.querySelector?.('input.dx-texteditor-input') as HTMLInputElement | null;
      if (input && !(input as any).__atlasEnterNavBound) {
        (input as any).__atlasEnterNavBound = true;
        input.addEventListener('focus', () => {
          selectInputContents(input);
          requestAnimationFrame(() => selectInputContents(input));
        });
        input.addEventListener(
          'keydown',
          (ev: KeyboardEvent) => {
            if (ev.key !== 'ArrowDown' && ev.key !== 'Enter') return;
            const grid = e.component as dxDataGrid;
            const row =
              typeof editorRowIndex === 'number' && editorRowIndex >= 0
                ? editorRowIndex
                : focusedDataRowIndex(grid);
            if (ev.key === 'Enter' && isSelect) {
              ev.preventDefault();
              ev.stopPropagation();
              ev.stopImmediatePropagation();
              runLookupEnter(args.component, grid, row);
              return;
            }
            if (isLookupDropdownOpen()) return;
            const handled =
              ev.key === 'Enter'
                ? navigateLinesEnter(grid, opts, dataField || null, args.component, row)
                : navigateLinesArrow(
                    grid,
                    'ArrowDown',
                    opts,
                    dataField || null,
                    args.component,
                    row
                  );
            if (handled) {
              ev.preventDefault();
              ev.stopPropagation();
              ev.stopImmediatePropagation();
            }
          },
          true
        );
      }
    } catch {
      /* ignore */
    }
  };
}
