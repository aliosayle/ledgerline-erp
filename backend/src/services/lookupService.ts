import {
  listMasterLookup,
  type MasterKind,
  ensureVoucherMastersSchema,
} from './voucherMasterService';

const KINDS = ['jobs', 'contacts', 'departments', 'transaction_types'] as const;
export type LookupKind = (typeof KINDS)[number];

const KIND_TO_MASTER: Record<LookupKind, MasterKind> = {
  jobs: 'jobs',
  contacts: 'contacts',
  departments: 'departments',
  transaction_types: 'transaction_scopes',
};

function isKind(v: string): v is LookupKind {
  return (KINDS as readonly string[]).includes(v);
}

/**
 * Lookup values from first-class voucher master tables (not document DISTINCT).
 */
export async function listLookupValues(
  kind: string,
  q?: string | null,
  opts?: { allowedNames?: Set<string> | null }
) {
  if (!isKind(kind)) {
    throw Object.assign(new Error('Unknown lookup kind'), { status: 400 });
  }
  await ensureVoucherMastersSchema();
  return listMasterLookup(KIND_TO_MASTER[kind], q, opts);
}

export { KINDS };
