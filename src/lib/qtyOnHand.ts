/**
 * Live Qty on Hand for document line grids.
 * Uses stock_item_sites via GET /stock-items/by-code/:code/sites?all=1.
 * Effective warehouse = line WH, else form/header warehouse.
 */
import apiService from '../services/apiService';
import {
  effectiveWarehouse,
  resolveQtyOnHand,
  type SiteQtyRow,
} from './qtyOnHandResolve';

export type { SiteQtyRow };
export { effectiveWarehouse, resolveQtyOnHand };

const siteCache = new Map<string, SiteQtyRow[]>();
const inflight = new Map<string, Promise<SiteQtyRow[]>>();

export function clearQtyOnHandCache(itemCode?: string) {
  if (itemCode) {
    const code = String(itemCode || '').trim();
    siteCache.delete(code);
    inflight.delete(code);
    return;
  }
  siteCache.clear();
  inflight.clear();
}

export async function fetchItemSiteQtys(itemCode: string): Promise<SiteQtyRow[]> {
  const code = String(itemCode || '').trim();
  if (!code) return [];
  const cached = siteCache.get(code);
  if (cached) return cached;
  const pending = inflight.get(code);
  if (pending) return pending;

  const p = (async () => {
    try {
      const res = await apiService.getStockItemSites(code, { all: true });
      const rows: SiteQtyRow[] = (res.data || []).map((r: any) => ({
        siteCode: String(r.siteCode || r.site_code || '').trim(),
        qty: Number(r.qty ?? r.onHand ?? 0) || 0,
      }));
      siteCache.set(code, rows);
      return rows;
    } catch {
      return [] as SiteQtyRow[];
    } finally {
      inflight.delete(code);
    }
  })();
  inflight.set(code, p);
  return p;
}

/** Sync helper: compute qtyOnHand for one line from cache/API. */
export async function qtyOnHandForLine(
  itemCode: string | null | undefined,
  lineWh?: string | null,
  headerWh?: string | null
): Promise<number | null> {
  const code = String(itemCode || '').trim();
  if (!code) return null;
  const sites = await fetchItemSiteQtys(code);
  return resolveQtyOnHand(sites, effectiveWarehouse(lineWh, headerWh));
}
