/**
 * Minimal ATLAS line-grid keyboard helpers (Ali 2026-12-08).
 *
 * Stock DevExtreme navigation only, plus:
 * 1. ArrowDown on the last data row → append a line and edit leftmostDataField
 * 2. Tab / focus into a cell editor → select contents so typing replaces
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

function rowsViewRoot(grid: dxDataGrid): HTMLElement | null {
  try {
    const el =
      typeof (grid as any).element === 'function' ? (grid as any).element() : (grid as any).element;
    return (el?.querySelector?.('.dx-datagrid-rowsview') as HTMLElement) || null;
  } catch {
    return null;
  }
}

function isLookupDropdownOpen(): boolean {
  return !!document.querySelector(
    '.dx-selectbox-popup-wrapper:not(.dx-state-invisible), .dx-overlay-wrapper.dx-selectbox-popup-wrapper:not(.dx-state-invisible), .dx-lookup-popup-wrapper:not(.dx-state-invisible)'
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
    const info = (grid as any).option?.('focusedRowIndex');
    if (typeof info === 'number' && info >= 0) return info;
  } catch {
    /* ignore */
  }
  try {
    const cell = (grid as any).option?.('focusedColumnIndex');
    const row = (grid as any).option?.('focusedRowIndex');
    if (typeof row === 'number' && row >= 0) return row;
    void cell;
  } catch {
    /* ignore */
  }
  // Fallback: editing cell
  try {
    const edit = (grid as any).getController?.('editing')?.getEditRowKey?.();
    if (edit != null) {
      const idx = grid.getRowIndexByKey?.(edit);
      if (typeof idx === 'number' && idx >= 0) return idx;
    }
  } catch {
    /* ignore */
  }
  const root = rowsViewRoot(grid);
  const tr = root?.querySelector?.('tr.dx-data-row.dx-row-focused, tr.dx-data-row td.dx-focused')?.closest?.(
    'tr'
  ) as HTMLElement | null;
  if (tr?.parentElement) {
    const dataRows = [...tr.parentElement.querySelectorAll('tr.dx-data-row')];
    return dataRows.indexOf(tr);
  }
  return -1;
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

/**
 * ArrowDown on last data row → append + focus leftmost field.
 * Returns true if handled.
 */
export function navigateLinesArrow(
  grid: dxDataGrid,
  key: string,
  opts: LinesArrowOpts,
  _activeDataField?: string | null,
  _editor?: any | null,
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
  // Only append when already on the last data row (DX handles mid-grid ↓).
  if (rowIndex < rows - 1) return false;

  let newIndex = -1;
  try {
    newIndex = opts.onAppend();
  } catch {
    return false;
  }
  if (typeof newIndex !== 'number' || newIndex < 0) newIndex = rows;

  const field = opts.leftmostDataField;
  const land = () => {
    try {
      grid.editCell(newIndex, field as any);
    } catch {
      /* ignore */
    }
  };
  land();
  requestAnimationFrame(land);
  window.setTimeout(land, 40);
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

/** Grid-level: ArrowDown on last row appends a line. */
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
 * - SelectBox arrow-click stabilize
 * - Select-all on focus (Tab / click into cell → typing replaces)
 * - ArrowDown on last row from inside the editor → append
 */
export function attachLinesArrowOnEditorPreparing(
  e: DataGridTypes.EditorPreparingEvent,
  opts: LinesArrowOpts
): void {
  if (opts.isPosted) return;
  if (e.parentType !== 'dataRow') return;
  if (!e.editorOptions) return;

  const isSelect =
    e.editorName === 'dxSelectBox' ||
    e.editorName === 'dxLookup' ||
    e.editorName === 'dxDropDownBox' ||
    !!(e as any).lookup;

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

  e.editorOptions.onKeyDown = (args: any) => {
    const key = String(args?.event?.key || args?.key || '');
    if (key === 'ArrowDown' && !isLookupDropdownOpen()) {
      const grid = e.component as dxDataGrid;
      const row =
        typeof editorRowIndex === 'number' && editorRowIndex >= 0
          ? editorRowIndex
          : focusedDataRowIndex(grid);
      if (navigateLinesArrow(grid, 'ArrowDown', opts, null, args?.component, row)) {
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
            const grid = e.component as dxDataGrid;
            const row =
              typeof editorRowIndex === 'number' && editorRowIndex >= 0
                ? editorRowIndex
                : focusedDataRowIndex(grid);
            if (navigateLinesArrow(grid, 'ArrowDown', opts, null, args.component, row)) {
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
