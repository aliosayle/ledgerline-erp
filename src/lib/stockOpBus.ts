import type { StockDocType } from '../components/stock/StockDocumentsPage';

export type StockOpRequest = { docType: StockDocType };

const EVENT = 'atlas-stock-op';
const CLOSE_EVENT = 'atlas-stock-op-close';

/**
 * Optional unsaved-data guard registered by StockOpModal while open.
 * `confirmDiscard` — prompt only (keep modal open; used when replacing op type).
 * `close` — prompt if dirty, then close the modal (used when leaving for another page).
 */
export type StockOpCloseGuard = {
  confirmDiscard: () => Promise<boolean>;
  close: () => Promise<boolean>;
};

let closeGuard: StockOpCloseGuard | null = null;

export function setStockOpCloseGuard(guard: StockOpCloseGuard | null) {
  closeGuard = guard;
}

export function getStockOpCloseGuard(): StockOpCloseGuard | null {
  return closeGuard;
}

/** Ask the Items page to open a stock-op modal over the grid. */
export function requestStockOp(docType: StockDocType) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<StockOpRequest>(EVENT, { detail: { docType } }));
}

/** Ask the Items page to close the stock-op modal (after leave-guard already passed). */
export function requestStockOpClose() {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(CLOSE_EVENT));
}

export function subscribeStockOp(handler: (docType: StockDocType) => void) {
  const listener = (ev: Event) => {
    const detail = (ev as CustomEvent<StockOpRequest>).detail;
    if (detail?.docType) handler(detail.docType);
  };
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}

export function subscribeStockOpClose(handler: () => void) {
  const listener = () => handler();
  window.addEventListener(CLOSE_EVENT, listener);
  return () => window.removeEventListener(CLOSE_EVENT, listener);
}

export function stockOpFromPath(path: string): StockDocType | null {
  if (path.includes('/stock/ops/transfer')) return 'stock_transfer';
  if (path.includes('/stock/ops/adjust-in')) return 'stock_adjust_in';
  if (path.includes('/stock/ops/adjust-out')) return 'stock_adjust_out';
  if (path.includes('/stock/ops/opening')) return 'stock_opening';
  return null;
}
