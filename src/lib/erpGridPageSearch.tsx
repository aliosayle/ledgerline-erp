import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FocusEvent,
  type RefObject,
} from 'react';
import type { DataGridRef } from 'devextreme-react/data-grid';
import { Search } from 'lucide-react';
import { cn } from './utils';
import {
  ERP_PAGE_SEARCH_ATTR,
  focusSearchInput,
  isErpPageSearchInput,
} from './erpGridSearchFocus';

type Caret = { start: number; end: number };

function readCaret(el: HTMLInputElement | null): Caret {
  if (!el) return { start: 0, end: 0 };
  try {
    return {
      start: el.selectionStart ?? el.value.length,
      end: el.selectionEnd ?? el.value.length,
    };
  } catch {
    return { start: el.value.length, end: el.value.length };
  }
}

function resolveGrid(gridRef?: RefObject<DataGridRef | null>) {
  return gridRef?.current?.instance?.() ?? null;
}

export type ErpGridPageSearchApi = {
  inputRef: RefObject<HTMLInputElement | null>;
  value: string;
  setValue: (next: string) => void;
  onChange: (e: ChangeEvent<HTMLInputElement>) => void;
  onFocus: () => void;
  onBlur: (e: FocusEvent<HTMLInputElement>) => void;
  focus: () => void;
  /** Call from DataGrid onContentReady so remounts re-sync without stealing blur. */
  onGridContentReady: () => void;
  searchTimeout: number;
};

/**
 * Page search that lives outside the DataGrid remounting subtree.
 * Syncs into `searchPanel.text` (DX still filters); preserves caret; does not
 * steal focus after an intentional blur.
 */
export function useErpGridPageSearch(
  gridRef: RefObject<DataGridRef | null>,
  opts?: { searchTimeout?: number }
): ErpGridPageSearchApi {
  const searchTimeout = opts?.searchTimeout ?? 300;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [value, setValueState] = useState('');
  const valueRef = useRef(value);
  valueRef.current = value;

  const holdFocusRef = useRef(false);
  const intentionalBlurRef = useRef(false);
  const caretRef = useRef<Caret>({ start: 0, end: 0 });
  const debounceRef = useRef<number | null>(null);
  const seededRef = useRef(false);

  const rememberCaret = useCallback(() => {
    caretRef.current = readCaret(inputRef.current);
  }, []);

  const applyToGrid = useCallback(
    (text: string) => {
      const grid = resolveGrid(gridRef);
      if (!grid) return;
      try {
        if (String(grid.option('searchPanel.text') ?? '') !== text) {
          grid.option('searchPanel.text', text);
        }
      } catch {
        /* grid not ready */
      }
    },
    [gridRef]
  );

  const restoreFocusIfHeld = useCallback(() => {
    if (!holdFocusRef.current || intentionalBlurRef.current) return;
    const el = inputRef.current;
    if (!el) return;

    const active = document.activeElement as HTMLElement | null;
    if (active === el) return;

    // User moved focus to another real editor — drop the hold (don't steal).
    if (
      active &&
      active !== document.body &&
      !isErpPageSearchInput(active) &&
      active.closest(
        'input, textarea, select, [contenteditable="true"], .dx-texteditor-input, button, a, [role="button"]'
      )
    ) {
      holdFocusRef.current = false;
      intentionalBlurRef.current = true;
      return;
    }

    focusSearchInput(el, caretRef.current);
  }, []);

  const setValue = useCallback(
    (next: string) => {
      setValueState(next);
      valueRef.current = next;
      if (debounceRef.current != null) window.clearTimeout(debounceRef.current);
      debounceRef.current = window.setTimeout(() => applyToGrid(next), searchTimeout);
    },
    [applyToGrid, searchTimeout]
  );

  // Seed once from restored DX state (session / layout).
  useEffect(() => {
    if (seededRef.current) return;
    const grid = resolveGrid(gridRef);
    if (!grid) return;
    try {
      const text = String(grid.option('searchPanel.text') ?? '');
      seededRef.current = true;
      if (text) {
        setValueState(text);
        valueRef.current = text;
      }
    } catch {
      /* ignore */
    }
  });

  useLayoutEffect(() => {
    restoreFocusIfHeld();
  });

  useEffect(() => {
    return () => {
      if (debounceRef.current != null) window.clearTimeout(debounceRef.current);
    };
  }, []);

  const onChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const next = e.target.value;
      caretRef.current = {
        start: e.target.selectionStart ?? next.length,
        end: e.target.selectionEnd ?? next.length,
      };
      holdFocusRef.current = true;
      intentionalBlurRef.current = false;
      setValue(next);
      requestAnimationFrame(rememberCaret);
    },
    [rememberCaret, setValue]
  );

  const onFocus = useCallback(() => {
    holdFocusRef.current = true;
    intentionalBlurRef.current = false;
    rememberCaret();
  }, [rememberCaret]);

  const onBlur = useCallback(
    (e: FocusEvent<HTMLInputElement>) => {
      rememberCaret();
      const next = e.relatedTarget as Node | null;
      if (next && inputRef.current && next !== inputRef.current) {
        // Focus moved to another element — intentional leave.
        intentionalBlurRef.current = true;
        holdFocusRef.current = false;
        return;
      }
      // relatedTarget null is common on remount — keep hold and restore.
      if (!next) {
        requestAnimationFrame(() => {
          requestAnimationFrame(restoreFocusIfHeld);
        });
      }
    },
    [rememberCaret, restoreFocusIfHeld]
  );

  const focus = useCallback(() => {
    holdFocusRef.current = true;
    intentionalBlurRef.current = false;
    const el = inputRef.current;
    if (el) focusSearchInput(el, caretRef.current);
  }, []);

  const onGridContentReady = useCallback(() => {
    // Re-apply text if DX state wiped the panel; restore focus only when holding.
    applyToGrid(valueRef.current);
    restoreFocusIfHeld();
  }, [applyToGrid, restoreFocusIfHeld]);

  return {
    inputRef,
    value,
    setValue,
    onChange,
    onFocus,
    onBlur,
    focus,
    onGridContentReady,
    searchTimeout,
  };
}

export function ErpPageSearchBar({
  api,
  placeholder = 'Search…',
  className,
  width = 260,
}: {
  api: ErpGridPageSearchApi;
  placeholder?: string;
  className?: string;
  width?: number;
}) {
  return (
    <div
      className={cn(
        'erp-page-search flex shrink-0 items-center gap-2 border-b border-slate-200 bg-white px-2 py-1.5',
        className
      )}
    >
      <label className="relative flex min-w-0 items-center">
        <Search
          className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400"
          aria-hidden
        />
        <input
          ref={api.inputRef}
          type="search"
          value={api.value}
          onChange={api.onChange}
          onFocus={api.onFocus}
          onBlur={api.onBlur}
          placeholder={placeholder}
          autoComplete="off"
          spellCheck={false}
          {...{ [ERP_PAGE_SEARCH_ATTR]: '' }}
          className="h-8 rounded border border-slate-300 bg-white pl-8 pr-2 text-sm text-slate-800 outline-none ring-slate-400 placeholder:text-slate-400 focus:border-slate-400 focus:ring-1"
          style={{ width }}
          aria-label={placeholder}
        />
      </label>
      <span className="hidden text-[11px] text-slate-400 sm:inline" title="Press / to focus search">
        /
      </span>
    </div>
  );
}
