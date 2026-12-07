import type { SalesDocType } from '../types';

export type AccountOpId =
  | 'sales_order'
  | 'sales_invoice'
  | 'sales_return'
  | 'delivery_order'
  | 'delivery_pending'
  | 'purchase_order'
  | 'purchase_invoice'
  | 'purchase_return'
  | 'receipt'
  | 'receipt_cheque'
  | 'credit_note'
  | 'payment'
  | 'payment_cheque'
  | 'debit_note'
  | 'journal_entry'
  | 'opening_entry'
  | 'multi_credit'
  | 'multi_debit';

export type AccountOpGroup = {
  id: string;
  label: string | null;
  items: {
    id: AccountOpId;
    label: string;
    family: 'sales' | 'purchase' | 'voucher' | 'journal' | 'delivery';
  }[];
};

/** Minerva-ordered Operations menu for Accounts. */
export const ACCOUNT_OP_GROUPS: AccountOpGroup[] = [
  {
    id: 'invoice',
    label: 'Invoice',
    items: [
      { id: 'sales_order', label: 'Sales Order', family: 'sales' },
      { id: 'sales_invoice', label: 'Sales Invoice', family: 'sales' },
      { id: 'sales_return', label: 'Return Sale', family: 'sales' },
      { id: 'delivery_order', label: 'Delivery Order', family: 'delivery' },
      { id: 'delivery_pending', label: 'Pending Depot', family: 'delivery' },
    ],
  },
  {
    id: 'purchase',
    label: null,
    items: [
      { id: 'purchase_order', label: 'Order', family: 'purchase' },
      { id: 'purchase_invoice', label: 'Purchase Invoice', family: 'purchase' },
      { id: 'purchase_return', label: 'Return Purchase', family: 'purchase' },
    ],
  },
  {
    id: 'voucher',
    label: 'Voucher',
    items: [
      { id: 'receipt', label: 'Receipt', family: 'voucher' },
      { id: 'receipt_cheque', label: 'Receipt Check', family: 'voucher' },
      { id: 'credit_note', label: 'Credit Note', family: 'voucher' },
    ],
  },
  {
    id: 'payment',
    label: null,
    items: [
      { id: 'payment', label: 'Payment', family: 'voucher' },
      { id: 'payment_cheque', label: 'Pay Check', family: 'voucher' },
      { id: 'debit_note', label: 'Debit Note', family: 'voucher' },
      { id: 'journal_entry', label: 'Journal Entry', family: 'journal' },
    ],
  },
  {
    id: 'opening',
    label: null,
    items: [{ id: 'opening_entry', label: 'Opening Entry', family: 'journal' }],
  },
  {
    id: 'multi',
    label: null,
    items: [
      { id: 'multi_credit', label: 'Multi Credit', family: 'journal' },
      { id: 'multi_debit', label: 'Multi Debit', family: 'journal' },
    ],
  },
];

export function isSalesDocOp(op: AccountOpId): op is SalesDocType {
  return op === 'sales_order' || op === 'sales_invoice' || op === 'sales_return';
}

export const SALES_DOC_LABELS: Record<SalesDocType, string> = {
  sales_order: 'Sales Order',
  sales_invoice: 'Sales Invoice',
  sales_return: 'Return Sale',
};
