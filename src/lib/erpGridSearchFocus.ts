/**
 * DevExtreme DataGrid search focus helpers.
 *
 * Known issue class (DevExpress #2019 / T301205 / T1160219 / T1079144):
 * search/filter editors lose focus when the grid (or custom cell/input) remounts
 * during filter/data refresh. Solid fix: keep the page search input outside the
 * remounting DataGrid subtree and sync `searchPanel.text` into the grid.
 */

export const ERP_PAGE_SEARCH_ATTR = 'data-erp-page-search';

const PAGE_SEARCH_SELECTOR = `input[${ERP_PAGE_SEARCH_ATTR}]`;
const DX_SEARCH_PANEL_SELECTOR = '.dx-datagrid-search-panel .dx-texteditor-input';
const DX_TOOLBAR_SEARCH_SELECTOR = '.dx-datagrid .dx-toolbar .dx-texteditor-input';

function isVisibleInput(input: HTMLInputElement): boolean {
  if (input.disabled || input.type === 'hidden') return false;
  if (input.closest('.hidden, [hidden], [aria-hidden="true"]')) return false;
  const rect = input.getBoundingClientRect();
  return rect.width > 0 || rect.height > 0;
}

function collect(root: ParentNode, selector: string): HTMLInputElement[] {
  const out: HTMLInputElement[] = [];
  root.querySelectorAll(selector).forEach((el) => {
    if (el instanceof HTMLInputElement && isVisibleInput(el)) out.push(el);
  });
  return out;
}

function collectPageSearchInputs(root: ParentNode): HTMLInputElement[] {
  return collect(root, PAGE_SEARCH_SELECTOR);
}

function collectDxSearchInputs(root: ParentNode): HTMLInputElement[] {
  const seen = new Set<HTMLInputElement>();
  const out: HTMLInputElement[] = [];
  for (const sel of [DX_SEARCH_PANEL_SELECTOR, DX_TOOLBAR_SEARCH_SELECTOR]) {
    for (const el of collect(root, sel)) {
      if (seen.has(el)) continue;
      // Prefer dedicated search panel; skip filter-row editors mistaken as toolbar search.
      if (el.closest('.dx-datagrid-filter-row')) continue;
      seen.add(el);
      out.push(el);
    }
  }
  return out;
}

export function isErpPageSearchInput(element: Element | null | undefined): boolean {
  if (!element || !(element instanceof Element)) return false;
  return !!element.closest(`[${ERP_PAGE_SEARCH_ATTR}], .erp-page-search`);
}

export function isDevExtremeSearchPanelInput(element: Element | null | undefined): boolean {
  if (!element || !(element instanceof Element)) return false;
  if (isErpPageSearchInput(element)) return true;
  return !!element.closest('.dx-datagrid-search-panel');
}

/** True when focus is in a normal editor / form line cell — do not hijack `/`. */
export function isTypingEditableTarget(element: EventTarget | null | undefined): boolean {
  if (!element || !(element instanceof Element)) return false;
  if (isErpPageSearchInput(element) || isDevExtremeSearchPanelInput(element)) return false;
  if (element.closest('[contenteditable="true"]')) return true;
  if (element.closest('textarea, select')) return true;
  if (element.closest('.dx-editor-cell, .dx-datagrid-rowsview .dx-texteditor, .dx-overlay-wrapper')) {
    return true;
  }
  const input = element.closest('input');
  if (!input) return false;
  // Filter-row / header-filter / popup editors count as typing contexts.
  if (input.closest('.dx-datagrid-filter-row, .dx-header-filter, .dx-popup-content, .dx-dropdowneditor-overlay')) {
    return true;
  }
  return true;
}

export function focusSearchInput(input: HTMLInputElement, caret?: { start: number; end: number }): void {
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
  const page = collectPageSearchInputs(root);
  if (page.length) return page[page.length - 1];
  const dx = collectDxSearchInputs(root);
  if (dx.length) return dx[dx.length - 1];
  return null;
}

/**
 * Focus the most relevant visible grid page search field.
 * Dialog/popup grids win over the active tab; external page search wins over DX SearchPanel.
 */
export function focusErpGridPageSearch(): boolean {
  const dialogRoots = document.querySelectorAll(
    '.dx-overlay-wrapper .dx-popup-content, [role="dialog"][data-state="open"], [role="dialog"]:not([hidden])'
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
