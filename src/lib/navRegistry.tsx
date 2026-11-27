import React from 'react';
import {
  LayoutDashboard,
  Users,
  Shield,
  ScrollText,
  Coins,
  Landmark,
  Package,
  ClipboardList,
  FileText,
  Receipt,
  Wallet,
  NotebookPen,
  Briefcase,
  Building2,
  Contact,
  Tags,
  BookOpen,
  ArrowLeftRight,
  PlusCircle,
  MinusCircle,
  CircleDot,
} from 'lucide-react';
import { Dashboard } from '../components/dashboard/Dashboard';
import { UsersPage } from '../components/users/UsersPage';
import { PermissionsPage } from '../components/users/PermissionsPage';
import { AuditLogsPage } from '../components/admin/AuditLogsPage';
import { CurrenciesPage } from '../components/currencies/CurrenciesPage';
import { AccountsPage } from '../components/accounts/AccountsPage';
import { StockItemsPage } from '../components/stock/StockItemsPage';
import { StockDocumentsPage } from '../components/stock/StockDocumentsPage';
import { JournalsListPage } from '../components/journals/JournalsListPage';
import {
  JobsPage,
  DepartmentsPage,
  ContactsPage,
  TransactionScopesPage,
} from '../components/masters/VoucherMasterPage';
import { ACCOUNT_OP_GROUPS, type AccountOpId } from './accountOperations';
import { accountOpComponent, accountOpPath } from './accountOpNav';
import type { Permission } from '../types';

export interface NavItem {
  path: string;
  icon: React.ElementType;
  label: string;
  requiredPermissions?: Permission[];
  adminOnly?: boolean;
  component: React.ReactNode;
  /** When set, sidebar renders an expandable section (Minerva CoA pattern). */
  children?: NavChild[];
}

export type NavChild =
  | {
      kind: 'link';
      path: string;
      label: string;
      icon?: React.ElementType;
      component: React.ReactNode;
      requiredPermissions?: Permission[];
    }
  | { kind: 'group'; id: string; label: string | null }
  | { kind: 'section'; id: string; label: string };

const OP_ICONS: Partial<Record<AccountOpId, React.ElementType>> = {
  sales_order: ClipboardList,
  sales_invoice: FileText,
  sales_return: FileText,
  purchase_order: ClipboardList,
  purchase_invoice: FileText,
  purchase_return: FileText,
  receipt: Receipt,
  receipt_cheque: Receipt,
  credit_note: Receipt,
  payment: Wallet,
  payment_cheque: Wallet,
  debit_note: Wallet,
  journal_entry: NotebookPen,
  opening_entry: NotebookPen,
  multi_credit: NotebookPen,
  multi_debit: NotebookPen,
};

function buildAccountsChildren(): NavChild[] {
  const children: NavChild[] = [
    {
      kind: 'link',
      path: '/accounts',
      label: 'Chart of Accounts',
      icon: Landmark,
      component: <AccountsPage />,
      requiredPermissions: ['accounts:read'],
    },
    { kind: 'section', id: 'transaction', label: 'Transaction' },
  ];
  for (const group of ACCOUNT_OP_GROUPS) {
    children.push({ kind: 'group', id: group.id, label: group.label });
    for (const item of group.items) {
      children.push({
        kind: 'link',
        path: accountOpPath(item.id),
        label: item.label,
        icon: OP_ICONS[item.id] || FileText,
        component: accountOpComponent(item.id),
        // Visible with CoA access; API still enforces family-specific perms.
        requiredPermissions: ['accounts:read'],
      });
    }
  }
  return children;
}

export const mainNavItems: NavItem[] = [
  {
    path: '/dashboard',
    icon: LayoutDashboard,
    label: 'Dashboard',
    component: <Dashboard />,
  },
  {
    path: '/currencies',
    icon: Coins,
    label: 'Currencies',
    requiredPermissions: ['currencies:read'],
    component: <CurrenciesPage />,
  },
  {
    path: '/jobs',
    icon: Briefcase,
    label: 'Jobs',
    requiredPermissions: ['masters:read', 'accounts:read'],
    component: <JobsPage />,
  },
  {
    path: '/departments',
    icon: Building2,
    label: 'Departments',
    requiredPermissions: ['masters:read', 'accounts:read'],
    component: <DepartmentsPage />,
  },
  {
    path: '/contacts',
    icon: Contact,
    label: 'Contacts',
    requiredPermissions: ['masters:read', 'accounts:read'],
    component: <ContactsPage />,
  },
  {
    path: '/transaction-scopes',
    icon: Tags,
    label: 'Transaction',
    requiredPermissions: ['masters:read', 'accounts:read'],
    component: <TransactionScopesPage />,
  },
  {
    path: '/accounts',
    icon: Landmark,
    label: 'Accounts',
    requiredPermissions: ['accounts:read'],
    component: <AccountsPage />,
    children: buildAccountsChildren(),
  },
  {
    path: '/journals',
    icon: BookOpen,
    label: 'Journals',
    requiredPermissions: ['accounts:read', 'journals:read'],
    component: <JournalsListPage />,
  },
  {
    path: '/stock',
    icon: Package,
    label: 'Stock',
    requiredPermissions: ['stock:read'],
    component: <StockItemsPage />,
    children: [
      {
        kind: 'link',
        path: '/stock',
        label: 'Items',
        icon: Package,
        component: <StockItemsPage />,
        requiredPermissions: ['stock:read'],
      },
      { kind: 'section', id: 'stock-ops', label: 'Operations' },
      {
        kind: 'link',
        path: '/stock/ops/transfer',
        label: 'Transfer',
        icon: ArrowLeftRight,
        component: <StockDocumentsPage docType="stock_transfer" startNew />,
        requiredPermissions: ['stock:write', 'stock:read'],
      },
      {
        kind: 'link',
        path: '/stock/ops/adjust-in',
        label: 'Adjust In',
        icon: PlusCircle,
        component: <StockDocumentsPage docType="stock_adjust_in" startNew />,
        requiredPermissions: ['stock:write', 'stock:read'],
      },
      {
        kind: 'link',
        path: '/stock/ops/adjust-out',
        label: 'Adjust Out',
        icon: MinusCircle,
        component: <StockDocumentsPage docType="stock_adjust_out" startNew />,
        requiredPermissions: ['stock:write', 'stock:read'],
      },
      {
        kind: 'link',
        path: '/stock/ops/opening',
        label: 'Opening Qty',
        icon: CircleDot,
        component: <StockDocumentsPage docType="stock_opening" startNew />,
        requiredPermissions: ['stock:write', 'stock:read'],
      },
    ],
  },
];

export const settingsNavItems: NavItem[] = [
  {
    path: '/users',
    icon: Users,
    label: 'Users',
    requiredPermissions: ['users:read'],
    component: <UsersPage />,
  },
  {
    path: '/permissions',
    icon: Shield,
    label: 'Permissions',
    requiredPermissions: ['permissions:read'],
    component: <PermissionsPage />,
  },
  {
    path: '/audit-logs',
    icon: ScrollText,
    label: 'Audit Logs',
    requiredPermissions: ['audit:read'],
    component: <AuditLogsPage />,
  },
];
