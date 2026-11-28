import React from 'react';
import { SalesOrdersPage } from '../components/sales/SalesOrdersPage';
import { PurchasesPage } from '../components/purchases/PurchasesPage';
import { VouchersPage } from '../components/vouchers/VouchersPage';
import { JournalsPage } from '../components/journals/JournalsPage';
import { useActiveAccount } from '../contexts/ActiveAccountContext';
import { ACCOUNT_OP_GROUPS, type AccountOpId } from './accountOperations';
import type { SalesDocType } from '../types';

/** Sidebar path for a Minerva-style account operation. */
export function accountOpPath(op: AccountOpId): string {
  return `/accounts/ops/${op}`;
}

function SalesOpWithActiveAccount({ docType }: { docType: SalesDocType }) {
  const { account } = useActiveAccount();
  return (
    <SalesOrdersPage
      docType={docType}
      startNew
      customerAccountId={account?.id || null}
      customerCode={account?.code || null}
      customerName={account?.name || null}
    />
  );
}

function PurchaseOpWithActiveAccount({
  docType,
}: {
  docType: 'purchase_order' | 'purchase_invoice' | 'purchase_return';
}) {
  const { account } = useActiveAccount();
  return (
    <PurchasesPage
      docType={docType}
      startNew
      supplierAccountId={account?.id || null}
      supplierCode={account?.code || null}
      supplierName={account?.name || null}
    />
  );
}

function VoucherOpWithActiveAccount({
  docType,
}: {
  docType:
    | 'receipt'
    | 'receipt_cheque'
    | 'credit_note'
    | 'payment'
    | 'payment_cheque'
    | 'debit_note';
}) {
  const { account } = useActiveAccount();
  return (
    <VouchersPage
      docType={docType}
      startNew
      partyAccountId={account?.id || null}
      partyCode={account?.code || null}
      partyName={account?.name || null}
    />
  );
}

function JournalOpWithActiveAccount({
  docType,
}: {
  docType: 'journal_entry' | 'opening_entry' | 'multi_credit' | 'multi_debit';
}) {
  const { account } = useActiveAccount();
  return (
    <JournalsPage
      docType={docType}
      startNew
      controlAccountId={account?.id || undefined}
      controlAccountCode={account?.code || undefined}
      controlAccountName={account?.name || undefined}
    />
  );
}

/** Sidebar ops open on the New form (document entry), not the list. */
export function accountOpComponent(op: AccountOpId): React.ReactNode {
  switch (op) {
    case 'sales_order':
    case 'sales_invoice':
    case 'sales_return':
      return <SalesOpWithActiveAccount docType={op} />;
    case 'purchase_order':
    case 'purchase_invoice':
    case 'purchase_return':
      return <PurchaseOpWithActiveAccount docType={op} />;
    case 'receipt':
    case 'receipt_cheque':
    case 'credit_note':
    case 'payment':
    case 'payment_cheque':
    case 'debit_note':
      return <VoucherOpWithActiveAccount docType={op} />;
    case 'journal_entry':
    case 'opening_entry':
    case 'multi_credit':
    case 'multi_debit':
      return <JournalOpWithActiveAccount docType={op} />;
    default:
      return null;
  }
}

export function allAccountOps(): { id: AccountOpId; label: string; family: string }[] {
  return ACCOUNT_OP_GROUPS.flatMap((g) => g.items);
}
