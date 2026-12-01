import type { EffectiveAccess } from '../services/effectiveAccessService';
import {
  assertEntityInScope,
  resolveAccountScopeIds,
  resolveAccountTransactScopeIds,
  resolveMasterScopeNames,
  resolveSiteScopeCodes,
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

/** CoA / browse allowlist (`account` view scope). */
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

/**
 * Create/post party allowlist (`account_transact`, legacy fallback to `account`).
 * Use for voucher/journal/SO/PO party (and journal lines), not for CoA browse.
 */
export async function assertAccountsTransactInScope(
  access: EffectiveAccess | undefined,
  accountIds: string[],
  pageResource?: string | null
): Promise<void> {
  if (!access || !accountIds.length) return;
  const allowed = await resolveAccountTransactScopeIds(access, pageResource);
  if (allowed === null) return;
  for (const id of accountIds) {
    if (!allowed.has(id)) throw scopeDeniedError(`Account not allowed for create/post (${id})`);
  }
}

/** View-scope check helper (explicit). */
export async function assertAccountsViewInScope(
  access: EffectiveAccess | undefined,
  accountIds: string[],
  pageResource?: string | null
): Promise<void> {
  if (!access || !accountIds.length) return;
  const allowed = await resolveAccountScopeIds(access, pageResource);
  if (allowed === null) return;
  for (const id of accountIds) {
    if (!allowed.has(id)) throw scopeDeniedError(`Account out of view scope (${id})`);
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

export async function assertMasterValueInScope(
  access: EffectiveAccess | undefined,
  entityType: 'department' | 'job' | 'contact',
  value: string | null | undefined,
  pageResource?: string | null
): Promise<void> {
  const raw = String(value || '').trim();
  if (!access || !raw) return;
  const allowed = await resolveMasterScopeNames(access, entityType, pageResource);
  if (allowed === null) return;
  if (!allowed.has(raw)) throw scopeDeniedError(`${entityType} out of scope (${raw})`);
}

/** Assert job / department / contact header fields from a document body. */
export async function assertDocMasterFieldsInScope(
  access: EffectiveAccess | undefined,
  body: any,
  pageResource?: string | null
): Promise<void> {
  if (!access || !body) return;
  await assertMasterValueInScope(access, 'job', body.job, pageResource);
  await assertMasterValueInScope(access, 'department', body.department, pageResource);
  await assertMasterValueInScope(access, 'contact', body.contact, pageResource);
}

export async function assertSiteCodesInScope(
  access: EffectiveAccess | undefined,
  siteCodes: Array<string | null | undefined>,
  pageResource?: string | null
): Promise<void> {
  if (!access) return;
  const allowed = await resolveSiteScopeCodes(access, pageResource);
  if (allowed === null) return;
  for (const raw of siteCodes) {
    const code = String(raw || '').trim();
    if (!code) continue;
    if (!allowed.has(code)) throw scopeDeniedError(`Site out of scope (${code})`);
  }
}

export function stockDocumentSiteCodes(body: any, existing?: any): string[] {
  const codes: string[] = [];
  const push = (v: unknown) => {
    const s = String(v || '').trim();
    if (s) codes.push(s);
  };
  push(body?.siteFrom);
  push(body?.siteTo);
  push(body?.site_from);
  push(body?.site_to);
  push(existing?.siteFrom);
  push(existing?.siteTo);
  for (const line of body?.lines || existing?.lines || []) {
    push(line?.warehouse);
    push(line?.toSite);
    push(line?.siteTo);
    push(line?.siteFrom);
  }
  return [...new Set(codes)];
}
