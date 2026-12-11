/** Pure Qty-on-Hand resolve helpers (no API imports). */

export type SiteQtyRow = { siteCode: string; qty: number };

/** Line WH wins; otherwise header / form Ware House (or stock siteFrom). */
export function effectiveWarehouse(
  lineWh?: string | null,
  headerWh?: string | null
): string {
  return String(lineWh || '').trim() || String(headerWh || '').trim() || '';
}

/**
 * Resolve on-hand for a warehouse.
 * - WH set → that site's qty (0 if no balance row)
 * - WH empty → sum of all site balances
 */
export function resolveQtyOnHand(
  sites: SiteQtyRow[] | null | undefined,
  warehouse?: string | null
): number {
  const list = sites || [];
  const wh = String(warehouse || '').trim();
  if (!wh) {
    return Math.round(list.reduce((s, r) => s + (Number(r.qty) || 0), 0) * 10000) / 10000;
  }
  const row = list.find((r) => String(r.siteCode || '').trim() === wh);
  return Math.round((Number(row?.qty) || 0) * 10000) / 10000;
}
