/**
 * Minimal ATLAS line-grid keyboard helpers (Ali 2026-12-08).
 *
 * Stock DevExtreme navigation, plus:
 * 1. ArrowDown on a lookup/ITEM cell → open the dropdown (not append / not leave)
 * 2. ArrowDown on other cells → same column on the row below; last row → append
 * 3. Tab / focus into a cell editor → select contents so typing replaces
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

function landEditCell(grid: dxDataGrid, rowIndex: number, field: string) {
  const land = () => {
    try {
      grid.editCell(rowIndex, field as any);
    } catch {
      /* ignore */
    }
  };
  land();
  requestAnimationFrame(land);
  window.setTimeout(land, 40);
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
        // Prefer live widget instance if DX attached it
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
    landEditCell(grid, rowIndex + 1, field);
    return true;
  }

  // Last row: append.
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

/** @deprecated horizontal custom nav not restored. */
export function navigateLinesHorizontal(
  _grid: dxDataGrid,
  _dir: -1 | 1,
  _opts: LinesArrowOpts,
  _fromField?: string | null,
  _rowIndexHint?: number | null,
  _editor?: any | null,
  _isTab?: boolean
): boolean {
  return false;
}

/** Grid-level ArrowDown (when cell focused / not always in editor). */
export function handleLinesArrowKey(
  e: DataGridTypes.KeyDownEvent,
  opts: LinesArrowOpts
): void {
  if (opts.isPosted) return;
  const key = String((e.event as KeyboardEvent | undefined)?.key || '');
  if (key !== 'ArrowDown') return;
  if (isLookupDropdownOpen()) return;
  const grid = e.component as dxDataGrid;
  const handled = navigateLinesArrow(grid, key, opts);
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
 * - ArrowDown: open list (lookups) / move below / append on last row
 *   (capture stops NumberBox from spinning the value)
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

  const handleArrowDown = (args: any): boolean => {
    if (isLookupDropdownOpen()) return false;
    const grid = e.component as dxDataGrid;
    const row =
      typeof editorRowIndex === 'number' && editorRowIndex >= 0
        ? editorRowIndex
        : focusedDataRowIndex(grid);
    return navigateLinesArrow(
      grid,
      'ArrowDown',
      opts,
      dataField || null,
      args?.component,
      row
    );
  };

  e.editorOptions.onKeyDown = (args: any) => {
    const key = String(args?.event?.key || args?.key || '');
    if (key === 'ArrowDown') {
      if (handleArrowDown(args)) {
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

  // NumberBox: prevent spin buttons / value change on ArrowDown before DX handles it.
  if (e.editorName === 'dxNumberBox') {
    e.editorOptions.step = 0;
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
      if (input && !(input as any).__atlasSimpleNavBound) {
        (input as any).__atlasSimpleNavBound = true;
        input.addEventListener('focus', () => {
          selectInputContents(input);
          requestAnimationFrame(() => selectInputContents(input));
        });
        input.addEventListener(
          'keydown',
          (ev: KeyboardEvent) => {
            if (ev.key !== 'ArrowDown') return;
            if (isLookupDropdownOpen()) return;
            if (
              navigateLinesArrow(
                e.component as dxDataGrid,
                'ArrowDown',
                opts,
                dataField || null,
                args.component,
                typeof editorRowIndex === 'number' && editorRowIndex >= 0
                  ? editorRowIndex
                  : focusedDataRowIndex(e.component as dxDataGrid)
              )
            ) {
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
