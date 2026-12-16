import React from 'react';
import { SalesOrdersPage } from '../components/sales/SalesOrdersPage';
import { PurchasesPage } from '../components/purchases/PurchasesPage';
import { VouchersPage } from '../components/vouchers/VouchersPage';
import { JournalsPage } from '../components/journals/JournalsPage';
import { JournalDetailsPage } from '../components/journals/JournalDetailsPage';
import type { SalesDocType } from '../types';

export type ResolvedDoc = {
  family: 'sales' | 'purchase' | 'voucher' | 'journal';
  docType: string;
  id: string;
  docNo: string | null;
  label: string;
};

/** Tab chrome for Statement → sales / purchase forms (same pages as Account Statement). */
export function stockStatementDocumentComponent(doc: {
  family: 'sales' | 'purchase';
  docType: string;
  id: string;
}): React.ReactNode {
  if (doc.family === 'sales') {
    return <SalesOrdersPage docType={doc.docType as SalesDocType} documentId={doc.id} />;
  }
  return (
    <PurchasesPage
      docType={doc.docType as 'purchase_order' | 'purchase_invoice' | 'purchase_return'}
      documentId={doc.id}
    />
  );
}

export function stockStatementDocumentTabMeta(doc: {
  family: 'sales' | 'purchase';
  docType: string;
  id: string;
  docNo: string | null;
  label: string;
}) {
  const no = doc.docNo || doc.id.slice(0, 8);
  return {
    title: `${doc.label} ${no}`,
    path: `/stock/statement-doc/${doc.family}/${doc.docType}/${doc.id}`,
  };
}

/** Render the ATLAS form for a resolved document, or ledger-line details fallback. */
export function journalDocumentComponent(
  doc: ResolvedDoc | null,
  fallback: { journalId: string; transNo?: string | null }
): React.ReactNode {
  if (!doc) {
    return (
      <JournalDetailsPage
        journalId={fallback.journalId}
        transNo={fallback.transNo || null}
      />
    );
  }
  switch (doc.family) {
    case 'sales':
      return (
        <SalesOrdersPage docType={doc.docType as SalesDocType} documentId={doc.id} />
      );
    case 'purchase':
      return (
        <PurchasesPage
          docType={doc.docType as 'purchase_order' | 'purchase_invoice' | 'purchase_return'}
          documentId={doc.id}
        />
      );
    case 'voucher':
      return (
        <VouchersPage
          docType={
            doc.docType as
              | 'receipt'
              | 'receipt_cheque'
              | 'credit_note'
              | 'payment'
              | 'payment_cheque'
              | 'debit_note'
          }
          documentId={doc.id}
        />
      );
    case 'journal':
      return (
        <JournalsPage
          docType={
            doc.docType as
              | 'journal_entry'
              | 'opening_entry'
              | 'multi_credit'
              | 'multi_debit'
          }
          documentId={doc.id}
        />
      );
    default:
      return (
        <JournalDetailsPage
          journalId={fallback.journalId}
          transNo={fallback.transNo || null}
        />
      );
  }
}

export function journalDocumentTabMeta(
  doc: ResolvedDoc | null,
  fallback: { journalId: string; transNo?: string | null }
) {
  if (doc) {
    const no = doc.docNo || doc.id.slice(0, 8);
    return {
      title: `${doc.label} ${no}`,
      path: `/journals/doc/${doc.family}/${doc.docType}/${doc.id}`,
    };
  }
  const label = fallback.transNo || fallback.journalId;
  return {
    title: `Journal ${label}`,
    path: `/journals/detail/${fallback.journalId}`,
  };
}
