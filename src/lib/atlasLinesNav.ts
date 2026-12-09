/**
 * ATLAS line-grid keyboard helpers (Ali 2026-12-09).
 *
 * Stock DevExtreme editing, plus:
 * 1. ITEM/lookup Enter while list open → DX selects highlighted item (we do not intercept)
 * 2. Enter with list closed → next editable cell in the row (Tab-like)
 * 3. Enter on last editable of row → next row ITEM, or append + ITEM on last row
 * 4. ArrowDown on lookup (list closed) → open dropdown
 * 5. ArrowDown on other cells → same column on row below; last row → append + ITEM
 * 6. Tab / focus into a cell editor → select contents so typing replaces
 *
 * No Excel-style ←→ hops, Acc→Cur sticky focus, or document capture layer.
 */
import type { DataGridTypes } from 'devextreme-react/data-grid';
import type dxDataGrid from 'devextreme/ui/data_grid';
import { stabilizeSelectDropdownOpen } from './masterLookups';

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

function isLookupDropdownOpen(): boolean {
  return !!document.querySelector(
    '.dx-selectbox-popup-wrapper:not(.dx-state-invisible), .dx-overlay-wrapper.dx-selectbox-popup-wrapper:not(.dx-state-invisible), .dx-lookup-popup-wrapper:not(.dx-state-invisible), .dx-dropdowneditor-overlay:not(.dx-state-invisible)'
  );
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
  };
  land();
  requestAnimationFrame(land);
  window.setTimeout(land, 40);
  window.setTimeout(() => {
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
  }, 60);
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
export function navigateLinesEnter(
  grid: dxDataGrid,
  opts: LinesArrowOpts,
  activeDataField?: string | null,
  editor?: any | null,
  rowIndexHint?: number | null
): boolean {
  if (opts.isPosted) return false;
  if (isLookupDropdownOpen()) return false;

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

  // Last row: append + ITEM.
  let newIndex = -1;
  try {
    newIndex = opts.onAppend();
  } catch {
    return false;
  }
  if (typeof newIndex !== 'number' || newIndex < 0) newIndex = rows;
  commitAndCloseEditor(grid, editor);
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

  // After ITEM/lookup select (mouse or Enter-in-list), keep focus in the cell ready for next Enter.
  if (isSelect) {
    e.editorOptions.onValueChanged = (args: any) => {
      try {
        prevValueChanged?.(args);
      } catch {
        /* ignore */
      }
      // Defer so DX can close the popup first; then refocus + select without reopening.
      window.setTimeout(() => {
        try {
          if (isLookupDropdownOpen()) return;
          const grid = e.component as dxDataGrid;
          const row =
            typeof editorRowIndex === 'number' && editorRowIndex >= 0
              ? editorRowIndex
              : focusedDataRowIndex(grid);
          if (row < 0 || !dataField) return;
          landEditCell(grid, row, dataField);
        } catch {
          /* ignore */
        }
      }, 30);
    };
  }

  const handleNavKey = (args: any, key: string): boolean => {
    const grid = e.component as dxDataGrid;
    const row =
      typeof editorRowIndex === 'number' && editorRowIndex >= 0
        ? editorRowIndex
        : focusedDataRowIndex(grid);
    if (key === 'Enter') {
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
            if (isLookupDropdownOpen()) return;
            const grid = e.component as dxDataGrid;
            const row =
              typeof editorRowIndex === 'number' && editorRowIndex >= 0
                ? editorRowIndex
                : focusedDataRowIndex(grid);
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
