import React from 'react';
import { SalesOrdersPage } from '../components/sales/SalesOrdersPage';
import { DeliveryOrdersPage } from '../components/delivery/DeliveryOrdersPage';
import { PurchasesPage } from '../components/purchases/PurchasesPage';
import { VouchersPage } from '../components/vouchers/VouchersPage';
import { JournalsPage } from '../components/journals/JournalsPage';
import { useActiveAccount } from '../contexts/ActiveAccountContext';
import { useTransactScopedActiveAccount } from '../hooks/useTransactScopedActiveAccount';
import { ACCOUNT_OP_GROUPS, type AccountOpId } from './accountOperations';
import type { SalesDocType } from '../types';

/** Sidebar path for a Minerva-style account operation. */
export function accountOpPath(op: AccountOpId): string {
  return `/accounts/ops/${op}`;
}

function StickyScopeGate({
  children,
}: {
  children: (party: {
    id: string | null;
    code: string | null;
    name: string | null;
    blockedCode: string | null;
  }) => React.ReactNode;
}) {
  const { account: sticky } = useActiveAccount();
  const { account, ready, blocked } = useTransactScopedActiveAccount(sticky);
  if (!ready) {
    return (
      <div className="p-6 text-sm text-slate-500">Checking account create/post scope…</div>
    );
  }
  return (
    <>
      {blocked ? (
        <div className="mx-3 mt-2 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
          Active account <strong>{blocked.code}</strong> is view-only (Chart of Accounts). It was
          not preselected as the party — pick an account allowed for create/post
          {account ? ` (e.g. ${account.code})` : ''}.
        </div>
      ) : null}
      {children({
        id: account?.id || null,
        code: account?.code || null,
        name: account?.name || null,
        blockedCode: blocked?.code || null,
      })}
    </>
  );
}

function SalesOpWithActiveAccount({ docType }: { docType: SalesDocType }) {
  return (
    <StickyScopeGate>
      {(party) => (
        <SalesOrdersPage
          docType={docType}
          startNew
          customerAccountId={party.id}
          customerCode={party.code}
          customerName={party.name}
        />
      )}
    </StickyScopeGate>
  );
}

function PurchaseOpWithActiveAccount({
  docType,
}: {
  docType: 'purchase_order' | 'purchase_invoice' | 'purchase_return';
}) {
  return (
    <StickyScopeGate>
      {(party) => (
        <PurchasesPage
          docType={docType}
          startNew
          supplierAccountId={party.id}
          supplierCode={party.code}
          supplierName={party.name}
        />
      )}
    </StickyScopeGate>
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
  return (
    <StickyScopeGate>
      {(party) => (
        <VouchersPage
          docType={docType}
          startNew
          partyAccountId={party.id}
          partyCode={party.code}
          partyName={party.name}
        />
      )}
    </StickyScopeGate>
  );
}

function JournalOpWithActiveAccount({
  docType,
}: {
  docType: 'journal_entry' | 'opening_entry' | 'multi_credit' | 'multi_debit';
}) {
  return (
    <StickyScopeGate>
      {(party) => (
        <JournalsPage
          docType={docType}
          startNew
          controlAccountId={party.id || undefined}
          controlAccountCode={party.code || undefined}
          controlAccountName={party.name || undefined}
        />
      )}
    </StickyScopeGate>
  );
}

/** Sidebar ops open on the New form (document entry), not the list. */
export function accountOpComponent(op: AccountOpId): React.ReactNode {
  switch (op) {
    case 'sales_order':
    case 'sales_invoice':
    case 'sales_return':
      return <SalesOpWithActiveAccount docType={op} />;
    case 'delivery_order':
      return <DeliveryOrdersPage startNew />;
    case 'delivery_pending':
      return <DeliveryOrdersPage pendingDepot />;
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
