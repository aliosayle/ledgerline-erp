import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MutableRefObject, RefObject } from 'react';
import type { DataGridTypes } from 'devextreme-react/data-grid';
import {
  Button as GridButton,
  Column,
  ColumnChooser,
  ColumnChooserSearch,
  ColumnChooserSelection,
  Export,
  FilterBuilder,
  FilterPanel,
  FilterRow,
  HeaderFilter,
  Pager,
  Paging,
  SearchPanel,
  StateStoring,
} from 'devextreme-react/data-grid';
import type { DataGridRef } from 'devextreme-react/data-grid';
import type dxDataGrid from 'devextreme/ui/data_grid';
import { exportDataGrid } from 'devextreme/excel_exporter';
import ExcelJS from 'exceljs';
import { saveAs } from 'file-saver';
import { toast } from 'sonner';
import apiService from '../services/apiService';
import { useUserPreferencesOptional } from '../contexts/UserPreferencesContext';

/** Shared ERP DataGrid behavior — reorder, resize, chooser, pager, export, local state. */
export const erpGridProps = {
  showBorders: true,
  rowAlternationEnabled: true,
  columnAutoWidth: true,
  allowColumnResizing: true,
  allowColumnReordering: true,
  columnResizingMode: 'widget' as const,
  hoverStateEnabled: true,
  wordWrapEnabled: false,
  showColumnLines: true,
  showRowLines: true,
};

export type GridLayoutDoc = {
  dxState?: unknown;
  actionsPinned?: boolean;
};

/** UUID / internal key fields — never show in grids, chooser, or exports. */
export const HIDDEN_ID_FIELDS = new Set([
  'id',
  'parentId',
  'currencyId',
  'userId',
  'entityId',
  'grantedBy',
]);

/** Strip UUID columns from a saved DX state and force critical columns visible. */
export function sanitizeDxGridState(
  state: unknown,
  opts?: { forceVisibleFields?: string[] }
): unknown {
  if (!state || typeof state !== 'object') return state;
  const next: any = { ...(state as object) };
  const force = new Set(opts?.forceVisibleFields || []);
  if (Array.isArray(next.columns)) {
    next.columns = next.columns
      .filter((c: any) => {
        const field = c?.dataField || c?.name;
        // Keep unnamed calculated columns; drop known UUID fields.
        if (!field) return true;
        return !HIDDEN_ID_FIELDS.has(String(field));
      })
      .map((c: any) => {
        const field = String(c?.dataField || c?.name || '');
        if (force.has(field)) {
          return { ...c, visible: true };
        }
        if (HIDDEN_ID_FIELDS.has(field)) {
          return { ...c, visible: false, showInColumnChooser: false };
        }
        return c;
      });
    // Ensure required fields exist in state as visible
    for (const field of force) {
      const exists = next.columns.some((c: any) => c?.dataField === field || c?.name === field);
      if (!exists) {
        next.columns.unshift({ dataField: field, visible: true, visibleIndex: 0 });
      }
    }
  }
  // Drop filter expressions that target UUID fields (layout restore / filter panel).
  if (Array.isArray(next.filterValue)) {
    next.filterValue = scrubFilterValue(next.filterValue);
  }
  return next;
}

function scrubFilterValue(filter: any): any {
  if (!Array.isArray(filter)) return filter;
  // Unary: ["!", nested]
  if (filter.length === 2 && filter[0] === '!') {
    const inner = scrubFilterValue(filter[1]);
    return inner == null ? null : ['!', inner];
  }
  // Binary field filter: [field, op, value]
  if (typeof filter[0] === 'string' && filter.length >= 3 && !['and', 'or'].includes(filter[0])) {
    return HIDDEN_ID_FIELDS.has(filter[0]) ? null : filter;
  }
  // Group: [left, 'and'|'or', right, ...]
  const kept: any[] = [];
  for (let i = 0; i < filter.length; i++) {
    const part = filter[i];
    if (part === 'and' || part === 'or') {
      if (kept.length) kept.push(part);
      continue;
    }
    const scrubbed = Array.isArray(part) ? scrubFilterValue(part) : part;
    if (scrubbed == null) continue;
    kept.push(scrubbed);
  }
  // Trim trailing ops / collapse empty
  while (kept.length && (kept[kept.length - 1] === 'and' || kept[kept.length - 1] === 'or')) {
    kept.pop();
  }
  if (!kept.length) return null;
  if (kept.length === 1) return kept[0];
  return kept;
}

export async function onErpGridExporting(e: DataGridTypes.ExportingEvent, fileName: string) {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet('Data');
  // Ensure UUID / internal FK columns never land in Excel even if a layout made them visible.
  const hiddenOpts: Array<{ field: string; prev: unknown }> = [];
  for (const field of HIDDEN_ID_FIELDS) {
    try {
      const prev = e.component.columnOption(field);
      if (prev) {
        hiddenOpts.push({ field, prev });
        e.component.columnOption(field, {
          visible: false,
          allowExporting: false,
          showInColumnChooser: false,
        });
      }
    } catch {
      /* column may not exist */
    }
  }
  try {
    await exportDataGrid({
      component: e.component,
      worksheet,
      autoFilterEnabled: true,
    });
  } finally {
    for (const { field, prev } of hiddenOpts) {
      try {
        e.component.columnOption(field, prev as object);
      } catch {
        /* ignore */
      }
    }
  }
  const buffer = await workbook.xlsx.writeBuffer();
  saveAs(
    new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    `${fileName}.xlsx`
  );
  e.cancel = true;
}

function resolveGrid(gridRef?: RefObject<DataGridRef | null> | MutableRefObject<DataGridRef | null>) {
  return gridRef?.current?.instance?.() ?? null;
}

/**
 * Per-user DB-backed grid layout + Actions pin.
 * Save writes current DX state; Reset restores last saved (or app defaults).
 */
export function useErpGridLayout(
  gridKey: string,
  gridRef: RefObject<DataGridRef | null> | MutableRefObject<DataGridRef | null>,
  defaultPinned = true,
  opts?: { forceVisibleFields?: string[] }
) {
  const [pinned, setPinned] = useState(defaultPinned);
  const [layoutReady, setLayoutReady] = useState(false);
  const [hasSaved, setHasSaved] = useState(false);
  const savedRef = useRef<GridLayoutDoc | null>(null);
  /** DB / Save-layout snapshot — used only when no live session state yet. */
  const initialDxStateRef = useRef<unknown>(null);
  /**
   * Live session DX state (search/filters/sort/page). Updated by customSave so a
   * remount or accidental stateStoring.reload restores what the user last had,
   * not a stale Save-layout snapshot (e.g. old search text).
   */
  const sessionDxStateRef = useRef<unknown>(null);
  const forceVisibleFields = opts?.forceVisibleFields;
  const forceVisibleFieldsRef = useRef(forceVisibleFields);
  forceVisibleFieldsRef.current = forceVisibleFields;

  useEffect(() => {
    let cancelled = false;
    setLayoutReady(false);
    sessionDxStateRef.current = null;
    (async () => {
      try {
        const res = await apiService.getGridLayout(gridKey);
        if (cancelled) return;
        const doc = (res.data || null) as GridLayoutDoc | null;
        const cleanedDx = sanitizeDxGridState(doc?.dxState ?? null, { forceVisibleFields });
        const cleanedDoc = doc ? { ...doc, dxState: cleanedDx } : null;
        savedRef.current = cleanedDoc;
        initialDxStateRef.current = cleanedDx;
        // Seed session from saved so first paint matches last Save layout, then
        // customSave keeps session ahead of that snapshot for the rest of the visit.
        sessionDxStateRef.current = cleanedDx;
        setHasSaved(Boolean(doc?.dxState != null || typeof doc?.actionsPinned === 'boolean'));
        if (typeof doc?.actionsPinned === 'boolean') setPinned(doc.actionsPinned);
        else setPinned(defaultPinned);
      } catch {
        if (cancelled) return;
        savedRef.current = null;
        initialDxStateRef.current = null;
        sessionDxStateRef.current = null;
        setHasSaved(false);
        setPinned(defaultPinned);
      } finally {
        if (!cancelled) setLayoutReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [gridKey, defaultPinned, forceVisibleFields]);

  const togglePinned = useCallback(() => {
    setPinned((prev) => !prev);
  }, []);

  const applyPinToGrid = useCallback(
    (grid: dxDataGrid | null | undefined) => {
      if (!grid) return;
      try {
        grid.columnOption('actions', {
          fixed: pinned,
          fixedPosition: pinned ? 'right' : undefined,
        });
      } catch {
        /* column may not exist yet */
      }
    },
    [pinned]
  );

  useEffect(() => {
    applyPinToGrid(resolveGrid(gridRef));
  }, [pinned, applyPinToGrid, gridRef, layoutReady]);

  const saveLayout = useCallback(async () => {
    const grid = resolveGrid(gridRef);
    if (!grid) {
      toast.error('Grid is not ready');
      return;
    }
    try {
      const dxState = sanitizeDxGridState(grid.state(), { forceVisibleFields });
      const doc: GridLayoutDoc = { dxState, actionsPinned: pinned };
      await apiService.saveGridLayout(gridKey, doc);
      savedRef.current = doc;
      initialDxStateRef.current = dxState;
      sessionDxStateRef.current = dxState;
      setHasSaved(true);
      toast.success('Layout saved');
    } catch (e: any) {
      toast.error(e.message || 'Failed to save layout');
    }
  }, [forceVisibleFields, gridKey, gridRef, pinned]);

  const resetLayout = useCallback(() => {
    const grid = resolveGrid(gridRef);
    if (!grid) {
      toast.error('Grid is not ready');
      return;
    }
    const saved = savedRef.current;
    if (saved?.dxState != null) {
      sessionDxStateRef.current = saved.dxState;
      grid.state(saved.dxState);
      setPinned(typeof saved.actionsPinned === 'boolean' ? saved.actionsPinned : defaultPinned);
      toast.success('Layout restored from saved');
    } else {
      sessionDxStateRef.current = null;
      grid.state(null);
      setPinned(defaultPinned);
      toast.success('Layout reset to defaults');
    }
  }, [defaultPinned, gridRef]);

  // Stable callback identities — DX reloads stateStoring whenever these change
  // (optionChanged → load → dataController.reset → search focus steal).
  const customLoad = useCallback(
    () => Promise.resolve(sessionDxStateRef.current ?? initialDxStateRef.current ?? null),
    []
  );
  const customSave = useCallback((state: unknown) => {
    sessionDxStateRef.current = sanitizeDxGridState(state, {
      forceVisibleFields: forceVisibleFieldsRef.current,
    });
  }, []);

  const stateStoringProps = useMemo(
    () => ({
      enabled: true as const,
      type: 'custom' as const,
      // Debounce session snapshots while typing; still flushes before fast tab switches
      // often enough, and nested keep-alive avoids remount for Accounts↔Movements.
      savingTimeout: 250,
      customLoad,
      customSave,
    }),
    [customLoad, customSave]
  );

  const saveToolbarOptions = useMemo(
    () => ({
      icon: 'save',
      text: 'Save layout',
      hint: 'Save column layout, filters, sort, and page size for your user',
      stylingMode: 'outlined' as const,
      onClick: () => void saveLayout(),
    }),
    [saveLayout]
  );

  const resetToolbarOptions = useMemo(
    () => ({
      icon: 'revert',
      text: 'Reset to saved',
      hint: hasSaved
        ? 'Restore your last saved layout'
        : 'No saved layout yet — resets to app defaults',
      stylingMode: 'outlined' as const,
      onClick: () => resetLayout(),
    }),
    [hasSaved, resetLayout]
  );

  return {
    layoutReady,
    hasSaved,
    pinned,
    togglePinned,
    applyPinToGrid,
    saveLayout,
    resetLayout,
    stateStoringProps,
    saveToolbarOptions,
    resetToolbarOptions,
  };
}

/** @deprecated prefer useErpGridLayout — kept as thin alias for pin-only callers */
export function useActionsColumnPin(storageKey: string, defaultPinned = true) {
  const dummyRef = useRef<DataGridRef | null>(null);
  const layout = useErpGridLayout(storageKey, dummyRef, defaultPinned);
  return {
    pinned: layout.pinned,
    togglePinned: layout.togglePinned,
    applyPinToGrid: layout.applyPinToGrid,
    pinKey: `${storageKey}:actionsPinned`,
  };
}

export function ErpActionsColumn({
  pinned,
  allowDelete = true,
}: {
  pinned: boolean;
  allowDelete?: boolean;
}) {
  return (
    <Column
      type="buttons"
      name="actions"
      caption="Actions"
      width={allowDelete ? 88 : 52}
      fixed={pinned}
      fixedPosition="right"
      allowReordering={false}
      allowResizing={false}
      allowHiding={false}
      showInColumnChooser={false}
    >
      <GridButton name="edit" icon="edit" hint="Edit" text="" />
      {allowDelete ? <GridButton name="delete" icon="trash" hint="Delete" text="" /> : null}
    </Column>
  );
}

export function ErpGridChrome({
  storageKey: _storageKey,
  pageSizes = [25, 50, 100],
  defaultPageSize,
  exportEnabled = true,
  searchPlaceholder = 'Search…',
  /** When false, hide the toolbar search panel (grid filter row / header filters remain). */
  searchPanelVisible = true,
  stateStoringProps,
  /** When false (e.g. virtual scroll ledger), pager is hidden and paging is off. */
  pagingEnabled = true,
}: {
  storageKey: string;
  pageSizes?: number[];
  defaultPageSize?: number;
  exportEnabled?: boolean;
  searchPlaceholder?: string;
  searchPanelVisible?: boolean;
  pagingEnabled?: boolean;
  stateStoringProps?: {
    enabled: boolean;
    type: 'custom';
    savingTimeout?: number;
    customLoad: () => Promise<unknown>;
    customSave: (state: unknown) => void;
  };
}) {
  const userPrefs = useUserPreferencesOptional();
  const pageSize =
    defaultPageSize ??
    userPrefs?.prefs.default_page_size ??
    25;
  const sizes = pageSizes.includes(pageSize)
    ? pageSizes
    : [...pageSizes, pageSize].sort((a, b) => a - b);

  return (
    <>
      <SearchPanel
        visible={searchPanelVisible}
        width={260}
        placeholder={searchPlaceholder}
        highlightSearchText
        searchTimeout={300}
      />
      <FilterRow visible />
      <HeaderFilter
        visible
        allowSelectAll
        height={320}
        search={{ enabled: true, mode: 'contains', timeout: 200 }}
      />
      <FilterPanel visible />
      <FilterBuilder />
      <ColumnChooser enabled mode="select" height={360} title="Columns">
        <ColumnChooserSearch
          enabled
          timeout={200}
          editorOptions={{ placeholder: 'Search columns…', mode: 'text' }}
        />
        <ColumnChooserSelection allowSelectAll selectByClick />
      </ColumnChooser>
      <Paging enabled={pagingEnabled} defaultPageSize={pageSize} />
      <Pager
        visible={pagingEnabled}
        showPageSizeSelector
        allowedPageSizes={sizes}
        showInfo
        showNavigationButtons
      />
      {stateStoringProps ? (
        <StateStoring
          enabled={stateStoringProps.enabled}
          type={stateStoringProps.type}
          savingTimeout={stateStoringProps.savingTimeout}
          customLoad={stateStoringProps.customLoad as any}
          customSave={stateStoringProps.customSave as any}
        />
      ) : null}
      {exportEnabled ? <Export enabled allowExportSelectedData={false} /> : null}
    </>
  );
}

export function pinActionsToolbarOptions(pinned: boolean, onToggle: () => void) {
  return {
    icon: pinned ? 'pin' : 'unpin',
    hint: pinned ? 'Unpin Actions column' : 'Pin Actions column (stay visible when scrolling)',
    stylingMode: 'text' as const,
    onClick: onToggle,
  };
}

export function layoutSaveToolbarOptions(onSave: () => void) {
  return {
    icon: 'save',
    text: 'Save layout',
    hint: 'Save column layout, filters, sort, and page size for your user',
    stylingMode: 'outlined' as const,
    onClick: onSave,
  };
}

export function layoutResetToolbarOptions(onReset: () => void, hasSaved = true) {
  return {
    icon: 'revert',
    text: 'Reset to saved',
    hint: hasSaved
      ? 'Restore your last saved layout'
      : 'No saved layout yet — resets to app defaults',
    stylingMode: 'outlined' as const,
    onClick: onReset,
  };
}
