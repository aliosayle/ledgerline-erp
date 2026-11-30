import type { EffectiveAccess } from '../services/effectiveAccessService';
import {
  assertEntityInScope,
  scopeDeniedError,
} from '../services/effectiveAccessService';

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
