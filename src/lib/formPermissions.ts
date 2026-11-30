/** Resolve RBAC resource names for account-operation forms (Phase 5). */

export function salesResourceForDocType(
  docType?: string | null
): 'sales_orders' | 'sales_invoices' {
  if (docType === 'sales_invoice' || docType === 'sales_return') return 'sales_invoices';
  return 'sales_orders';
}

export function purchaseResourceForDocType(
  docType?: string | null
): 'purchase_orders' | 'purchase_invoices' {
  if (docType === 'purchase_invoice' || docType === 'purchase_return') return 'purchase_invoices';
  return 'purchase_orders';
}

export type FormMutateVerb = 'create' | 'edit' | 'delete' | 'post';

export function salesVerbPerms(
  docType: string | null | undefined,
  verb: FormMutateVerb | 'view_list' | 'view_detail'
): string[] {
  const resource = salesResourceForDocType(docType);
  return [`${resource}:${verb}`];
}

export function purchaseVerbPerms(
  docType: string | null | undefined,
  verb: FormMutateVerb | 'view_list' | 'view_detail'
): string[] {
  const resource = purchaseResourceForDocType(docType);
  return [`${resource}:${verb}`];
}
