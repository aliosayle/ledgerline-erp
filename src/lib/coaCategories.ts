import type { Account } from '../types';

export type CoaCategoryId =
  | 'customers'
  | 'suppliers'
  | 'cashier'
  | 'banks'
  | 'assets'
  | 'income'
  | 'expenses'
  | 'employees'
  | 'capital'
  | 'all';

export const COA_CATEGORY_TABS: { id: CoaCategoryId; label: string }[] = [
  { id: 'customers', label: 'Customers' },
  { id: 'suppliers', label: 'Suppliers' },
  { id: 'cashier', label: 'Cashier' },
  { id: 'banks', label: 'Banks' },
  { id: 'assets', label: 'Assets' },
  { id: 'income', label: 'Income' },
  { id: 'expenses', label: 'Expenses' },
  { id: 'employees', label: 'Employees' },
  { id: 'capital', label: 'Capital' },
  { id: 'all', label: 'All' },
];

export type CoaViewId =
  | 'list'
  | 'statement'
  | 'monthly'
  | 'dues'
  | 'items'
  | 'audit'
  | 'graph'
  | 'orders'
  | 'open_invoices';

export const COA_VIEW_FILTERS: { id: CoaViewId; label: string }[] = [
  { id: 'list', label: 'List' },
  { id: 'statement', label: 'Statement' },
  { id: 'monthly', label: 'Monthly' },
  { id: 'dues', label: 'Dues' },
  { id: 'items', label: 'Items' },
  { id: 'audit', label: 'Audit' },
  { id: 'graph', label: 'Graph' },
  { id: 'orders', label: 'Orders' },
  { id: 'open_invoices', label: 'Open Invoices' },
];

export function isCoaAccountDataView(view: CoaViewId) {
  return (
    view === 'dues' ||
    view === 'items' ||
    view === 'orders' ||
    view === 'open_invoices' ||
    view === 'graph' ||
    view === 'audit'
  );
}

function startsWithAny(code: string, prefixes: string[]) {
  return prefixes.some((p) => code === p || code.startsWith(p));
}

/** SYSCOHADA / Minerva Chart of Accounts class mapping used by ATLAS codes. */
export function accountMatchesCoaCategory(account: Pick<Account, 'code'>, category: CoaCategoryId) {
  const code = String(account.code || '').trim();
  if (!code || category === 'all') return true;
  switch (category) {
    case 'customers':
      return startsWithAny(code, ['41']);
    case 'suppliers':
      return startsWithAny(code, ['40']);
    case 'cashier':
      return startsWithAny(code, ['53']);
    case 'banks':
      return startsWithAny(code, ['51', '52']);
    case 'assets':
      return startsWithAny(code, ['2', '3']);
    case 'income':
      return startsWithAny(code, ['7']);
    case 'expenses':
      return startsWithAny(code, ['6']);
    case 'employees':
      return startsWithAny(code, ['42', '43']);
    case 'capital':
      return startsWithAny(code, ['1']);
    default:
      return true;
  }
}

export function isCoaStatementView(view: CoaViewId) {
  return view === 'statement' || view === 'monthly';
}
