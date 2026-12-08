/**
 * ATLAS document line-grid keyboard helpers (stubs).
 *
 * Custom Excel-style ←→↑↓ / Tab / Acc→Cur sticky focus was removed (Ali 2026-12-08).
 * Grids use stock DevExtreme DataGrid keyboardNavigation only.
 * This module keeps the previous export surface so call sites compile, and still
 * applies SelectBox arrow-click stabilize (dropdown stay-open — not key nav).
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

/** @deprecated Custom vertical arrow nav removed — DX default only. */
export function navigateLinesArrow(
  _grid: dxDataGrid,
  _key: string,
  _opts: LinesArrowOpts,
  _activeDataField?: string | null,
  _editor?: any | null,
  _rowIndexHint?: number | null
): boolean {
  return false;
}

/** @deprecated Custom horizontal arrow/Tab nav removed — DX default only. */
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

/** No-op: custom cell arrow / Tab / Enter-open layer removed. */
export function handleLinesArrowKey(
  _e: DataGridTypes.KeyDownEvent,
  _opts: LinesArrowOpts
): void {
  /* stock DX keyboardNavigation only */
}

/** @deprecated use handleLinesArrowKey */
export const handleLinesArrowDown = handleLinesArrowKey;

/** No-op remount focus recovery (was Acc→Cur sticky focus). */
export function relandActiveLinesFocus(_retries = 0): void {
  /* no custom focus land */
}

export function scheduleRelandActiveLinesFocus(): void {
  /* no custom focus land */
}

/**
 * Editor preparing: do not intercept Arrow/Tab/Enter for cell moves.
 * Only stabilize SelectBox dropdown open-on-arrow-click (unrelated to key nav).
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
  if (!isSelect) return;

  const prevInit = e.editorOptions.onInitialized;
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
  };
}
