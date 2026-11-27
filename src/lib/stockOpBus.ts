import type { StockDocType } from '../components/stock/StockDocumentsPage';

export type StockOpRequest = { docType: StockDocType };

const EVENT = 'atlas-stock-op';

/** Ask the Items page to open a stock-op modal over the grid. */
export function requestStockOp(docType: StockDocType) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<StockOpRequest>(EVENT, { detail: { docType } }));
}

export function subscribeStockOp(handler: (docType: StockDocType) => void) {
  const listener = (ev: Event) => {
    const detail = (ev as CustomEvent<StockOpRequest>).detail;
    if (detail?.docType) handler(detail.docType);
  };
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}

export function stockOpFromPath(path: string): StockDocType | null {
  if (path.includes('/stock/ops/transfer')) return 'stock_transfer';
  if (path.includes('/stock/ops/adjust-in')) return 'stock_adjust_in';
  if (path.includes('/stock/ops/adjust-out')) return 'stock_adjust_out';
  if (path.includes('/stock/ops/opening')) return 'stock_opening';
  return null;
}
