import React from 'react';
import { SalesOrdersPage } from '../components/sales/SalesOrdersPage';
import { PurchasesPage } from '../components/purchases/PurchasesPage';
import { VouchersPage } from '../components/vouchers/VouchersPage';
import { JournalsPage } from '../components/journals/JournalsPage';
import { ACCOUNT_OP_GROUPS, type AccountOpId } from './accountOperations';

/** Sidebar path for a Minerva-style account operation. */
export function accountOpPath(op: AccountOpId): string {
  return `/accounts/ops/${op}`;
}

/** Sidebar ops open on the New form (document entry), not the list. */
export function accountOpComponent(op: AccountOpId): React.ReactNode {
  switch (op) {
    case 'sales_order':
    case 'sales_invoice':
    case 'sales_return':
      return <SalesOrdersPage docType={op} startNew />;
    case 'purchase_order':
    case 'purchase_invoice':
    case 'purchase_return':
      return <PurchasesPage docType={op} startNew />;
    case 'receipt':
    case 'receipt_cheque':
    case 'credit_note':
    case 'payment':
    case 'payment_cheque':
    case 'debit_note':
      return <VouchersPage docType={op} startNew />;
    case 'journal_entry':
    case 'opening_entry':
    case 'multi_credit':
    case 'multi_debit':
      return <JournalsPage docType={op} startNew />;
    default:
      return null;
  }
}

export function allAccountOps(): { id: AccountOpId; label: string; family: string }[] {
  return ACCOUNT_OP_GROUPS.flatMap((g) => g.items);
}
