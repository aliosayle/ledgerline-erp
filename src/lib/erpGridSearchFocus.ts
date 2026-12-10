/**
 * DevExtreme DataGrid toolbar SearchPanel focus helpers.
 *
 * Known issue class (DevExpress #2019 / T301205 / T1160219 / T1079144):
 * SearchPanel / filter editors lose focus when the grid remounts or custom
 * templates are recreated during filter/data refresh.
 *
 * Approach (toolbar SearchPanel kept in place — Ali): hold focus + caret across
 * remounts; do not steal after intentional blur; `/` focuses the toolbar search.
 */

const DX_SEARCH_PANEL_SELECTOR = '.dx-datagrid-search-panel .dx-texteditor-input';

function isVisibleInput(input: HTMLInputElement): boolean {
  if (input.disabled || input.type === 'hidden') return false;
  // Hidden keep-alive panes (Accounts↔Movements nested hosts) + display:none.
  if (input.closest('.hidden, [hidden], [inert], [aria-hidden="true"]')) return false;
  const rect = input.getBoundingClientRect();
  return rect.width > 0 || rect.height > 0;
}

function collectDxSearchInputs(root: ParentNode): HTMLInputElement[] {
  const out: HTMLInputElement[] = [];
  root.querySelectorAll(DX_SEARCH_PANEL_SELECTOR).forEach((el) => {
    if (el instanceof HTMLInputElement && isVisibleInput(el)) out.push(el);
  });
  return out;
}

export function isDevExtremeSearchPanelInput(element: Element | null | undefined): boolean {
  if (!element || !(element instanceof Element)) return false;
  return !!element.closest('.dx-datagrid-search-panel');
}

/** True when focus is in a normal editor / form line cell — do not hijack `/`. */
export function isTypingEditableTarget(element: EventTarget | null | undefined): boolean {
  if (!element || !(element instanceof Element)) return false;
  if (isDevExtremeSearchPanelInput(element)) return false;
  if (element.closest('[contenteditable="true"]')) return true;
  if (element.closest('textarea, select')) return true;
  if (element.closest('.dx-editor-cell, .dx-datagrid-rowsview .dx-texteditor, .dx-overlay-wrapper')) {
    return true;
  }
  const input = element.closest('input');
  if (!input) return false;
  if (
    input.closest(
      '.dx-datagrid-filter-row, .dx-header-filter, .dx-popup-content, .dx-dropdowneditor-overlay'
    )
  ) {
    return true;
  }
  return true;
}

export type SearchCaret = { start: number; end: number };

export function readSearchCaret(input: HTMLInputElement): SearchCaret {
  try {
    return {
      start: input.selectionStart ?? input.value.length,
      end: input.selectionEnd ?? input.value.length,
    };
  } catch {
    return { start: input.value.length, end: input.value.length };
  }
}

export function focusSearchInput(input: HTMLInputElement, caret?: SearchCaret): void {
  const start = caret?.start ?? input.value.length;
  const end = caret?.end ?? input.value.length;
  input.focus({ preventScroll: true });
  try {
    input.setSelectionRange(start, end);
  } catch {
    /* unsupported input types */
  }
}

function pickSearchInput(root: ParentNode | Document): HTMLInputElement | null {
  const dx = collectDxSearchInputs(root);
  if (!dx.length) return null;
  return dx[dx.length - 1];
}

/**
 * Focus the most relevant visible DevExtreme toolbar SearchPanel input.
 * Dialog/popup grids win over the active tab panel.
 */
export function focusErpGridPageSearch(): boolean {
  const dialogRoots = document.querySelectorAll(
    '.dx-overlay-wrapper .dx-popup-content:not([aria-hidden="true"]), [role="dialog"][data-state="open"], [role="dialog"]:not([hidden])'
  );
  for (let i = dialogRoots.length - 1; i >= 0; i -= 1) {
    const hit = pickSearchInput(dialogRoots[i]);
    if (hit) {
      focusSearchInput(hit);
      return true;
    }
  }

  const activeTabPanel =
    document.querySelector('main [aria-hidden="false"]') ||
    document.querySelector('main .erp-grid-host:not([hidden])') ||
    document.querySelector('main');
  const scoped = activeTabPanel ? pickSearchInput(activeTabPanel) : null;
  const hit = scoped || pickSearchInput(document);
  if (!hit) return false;
  focusSearchInput(hit);
  return true;
}

export function findVisibleDxSearchPanelInput(
  root: ParentNode | Document = document
): HTMLInputElement | null {
  return pickSearchInput(root);
}
