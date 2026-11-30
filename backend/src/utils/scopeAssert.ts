import type { EffectiveAccess } from '../services/effectiveAccessService';
import {
  assertEntityInScope,
  resolveStockItemScopeCodes,
  scopeDeniedError,
} from '../services/effectiveAccessService';
import { executeQuerySingle } from '../database/connection';

/** Collect account ids from a voucher payload (party + cash + optional line accounts). */
export function voucherAccountIds(body: any): string[] {
  const ids: string[] = [];
  const push = (v: unknown) => {
    if (typeof v === 'string' && v.trim()) ids.push(v.trim());
  };
  push(body?.partyAccountId);
  push(body?.cashAccountId);
  push(body?.cashAccount2Id);
  push(body?.cash_account_id);
  push(body?.cash_account_2_id);
  for (const line of body?.lines || []) {
    push(line?.accountId);
    push(line?.account_id);
  }
  return [...new Set(ids)];
}

export function journalAccountIds(body: any): string[] {
  const ids: string[] = [];
  for (const line of body?.lines || []) {
    if (typeof line?.accountId === 'string' && line.accountId.trim()) {
      ids.push(line.accountId.trim());
    }
  }
  return [...new Set(ids)];
}

export async function assertAccountsInScope(
  access: EffectiveAccess | undefined,
  accountIds: string[],
  pageResource?: string | null
): Promise<void> {
  if (!access || !accountIds.length) return;
  for (const id of accountIds) {
    const ok = await assertEntityInScope(access, 'account', id, pageResource);
    if (!ok) throw scopeDeniedError(`Account out of scope (${id})`);
  }
}

export function stockDocumentItemCodes(body: any): string[] {
  const codes: string[] = [];
  for (const line of body?.lines || []) {
    const c = String(line?.itemCode || line?.item_code || '').trim();
    if (c) codes.push(c);
  }
  return [...new Set(codes)];
}

export async function assertStockItemCodesInScope(
  access: EffectiveAccess | undefined,
  itemCodes: string[],
  pageResource?: string | null
): Promise<void> {
  if (!access || !itemCodes.length) return;
  const allowed = await resolveStockItemScopeCodes(access, pageResource);
  if (allowed === null) return;
  for (const code of itemCodes) {
    if (!allowed.has(code)) throw scopeDeniedError(`Stock item out of scope (${code})`);
  }
}

export async function assertStockItemIdInScope(
  access: EffectiveAccess | undefined,
  itemId: string,
  pageResource?: string | null
): Promise<void> {
  if (!access) return;
  const ok = await assertEntityInScope(access, 'stock_item', itemId, pageResource);
  if (!ok) throw scopeDeniedError('Stock item out of scope');
}

export async function assertStockItemCodeInScope(
  access: EffectiveAccess | undefined,
  itemCode: string,
  pageResource?: string | null
): Promise<void> {
  if (!access) return;
  const row = await executeQuerySingle<{ id: string }>(
    `SELECT id FROM stock_items WHERE item_code = ? LIMIT 1`,
    [String(itemCode).trim()]
  );
  if (!row) throw scopeDeniedError(`Stock item not found (${itemCode})`);
  await assertStockItemIdInScope(access, row.id, pageResource);
}
