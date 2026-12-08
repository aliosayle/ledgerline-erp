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
  FolderTree,
  BookOpen,
  ArrowLeftRight,
  PlusCircle,
  MinusCircle,
  CircleDot,
  UserCog,
  Settings,
  Warehouse,
} from 'lucide-react';
import { Dashboard } from '../components/dashboard/Dashboard';
import { UsersPage } from '../components/users/UsersPage';
import { PermissionsPage } from '../components/users/PermissionsPage';
import { RolesPage } from '../components/users/RolesPage';
import { AuditLogsPage } from '../components/admin/AuditLogsPage';
import { CurrenciesPage } from '../components/currencies/CurrenciesPage';
import { AccountsPage } from '../components/accounts/AccountsPage';
import { StockItemsPage } from '../components/stock/StockItemsPage';
import { DeliveryOrdersPage } from '../components/delivery/DeliveryOrdersPage';
import { JournalsListPage } from '../components/journals/JournalsListPage';
import {
  JobsPage,
  DepartmentsPage,
  ContactsPage,
  TransactionScopesPage,
} from '../components/masters/VoucherMasterPage';
import { WarehousesPage } from '../components/masters/WarehousesPage';
import { CategoriesPage } from '../components/masters/CategoriesPage';
import { SettingsPage } from '../components/settings/SettingsPage';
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
  delivery_order: Package,
  delivery_pending: Package,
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

/** Phase 3/5: per-op page gates (view_list opens nav; create/edit/delete/post gate buttons). */
function opRequiredPermissions(opId: AccountOpId): Permission[] {
  switch (opId) {
    case 'sales_order':
      return ['sales_orders:view_list', 'sales_orders:create', 'sales_orders:read'];
    case 'sales_invoice':
    case 'sales_return':
      return ['sales_invoices:view_list', 'sales_invoices:create', 'sales_orders:read'];
    case 'delivery_order':
      return ['delivery_orders:view_list', 'delivery_orders:create'];
    case 'delivery_pending':
      return ['delivery_orders:view_list', 'delivery_orders:confirm'];
    case 'purchase_order':
      return ['purchase_orders:view_list', 'purchase_orders:create', 'purchase_orders:read'];
    case 'purchase_invoice':
    case 'purchase_return':
      return ['purchase_invoices:view_list', 'purchase_invoices:create', 'purchase_orders:read'];
    case 'receipt':
    case 'receipt_cheque':
    case 'credit_note':
    case 'payment':
    case 'payment_cheque':
    case 'debit_note':
      return ['vouchers:view_list', 'vouchers:create', 'vouchers:read'];
    case 'journal_entry':
    case 'opening_entry':
    case 'multi_credit':
    case 'multi_debit':
      return ['journals:view_list', 'journals:create', 'journals:read'];
    default:
      return ['accounts:view_list', 'accounts:read'];
  }
}

function buildAccountsChildren(): NavChild[] {
  const children: NavChild[] = [
    {
      kind: 'link',
      path: '/accounts',
      label: 'Chart of Accounts',
      icon: Landmark,
      component: <AccountsPage />,
      requiredPermissions: ['accounts:view_list', 'accounts:read'],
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
        requiredPermissions: opRequiredPermissions(item.id),
      });
    }
  }
  return children;
}

/** Opened from the header profile menu — not listed in the sidebar. */
export const settingsNavItem: NavItem = {
  path: '/settings',
  icon: Settings,
  label: 'Settings',
  component: <SettingsPage />,
};

/** Sentinel path used in sidebar_nav prefs for the Administration block. */
export const ADMIN_NAV_PATH = '__admin__';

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
    requiredPermissions: ['currencies:view_list', 'currencies:read'],
    component: <CurrenciesPage />,
  },
  {
    path: '/jobs',
    icon: Briefcase,
    label: 'Jobs',
    requiredPermissions: ['masters_jobs:view_list', 'masters:read'],
    component: <JobsPage />,
  },
  {
    path: '/departments',
    icon: Building2,
    label: 'Departments',
    requiredPermissions: ['masters_departments:view_list', 'masters:read'],
    component: <DepartmentsPage />,
  },
  {
    path: '/contacts',
    icon: Contact,
    label: 'Contacts',
    requiredPermissions: ['masters_contacts:view_list', 'masters:read'],
    component: <ContactsPage />,
  },
  {
    path: '/warehouses',
    icon: Warehouse,
    label: 'Warehouses',
    requiredPermissions: ['masters_warehouses:view_list', 'masters:read', 'stock:view_list', 'stock:read'],
    component: <WarehousesPage />,
  },
  {
    path: '/transaction-scopes',
    icon: Tags,
    label: 'Transaction',
    requiredPermissions: ['masters_scopes:view_list', 'masters:read'],
    component: <TransactionScopesPage />,
  },
  {
    path: '/categories',
    icon: FolderTree,
    label: 'Categories',
    requiredPermissions: ['masters_categories:view_list', 'masters:read'],
    component: <CategoriesPage />,
  },
  {
    path: '/accounts',
    icon: Landmark,
    label: 'Accounts',
    // Parent visible if CoA or any common form family is allowed
    requiredPermissions: [
      'accounts:view_list',
      'accounts:read',
      'vouchers:view_list',
      'vouchers:read',
      'journals:view_list',
      'journals:read',
      'sales_orders:view_list',
      'sales_orders:read',
      'delivery_orders:view_list',
      'purchase_orders:view_list',
      'purchase_orders:read',
    ],
    component: <AccountsPage />,
    children: buildAccountsChildren(),
  },
  {
    path: '/journals',
    icon: BookOpen,
    label: 'Journals',
    // Orthogonal to CoA — accounts:view_* alone must not reveal ledger browser.
    requiredPermissions: [
      'journals:view_list',
      'journals:read',
      'account_movements:view_list',
      'account_movements:view_history',
    ],
    component: <JournalsListPage />,
  },
  {
    path: '/stock',
    icon: Package,
    label: 'Stock',
    requiredPermissions: ['stock:view_list', 'stock:read'],
    component: <StockItemsPage />,
    children: [
      {
        kind: 'link',
        path: '/stock',
        label: 'Items',
        icon: Package,
        component: <StockItemsPage />,
        requiredPermissions: ['stock:view_list', 'stock:read'],
      },
      { kind: 'section', id: 'stock-ops', label: 'Operations' },
      {
        kind: 'link',
        path: '/stock/ops/transfer',
        label: 'Transfer',
        icon: ArrowLeftRight,
        component: <StockItemsPage />,
        requiredPermissions: ['stock_ops:transfer', 'stock:write'],
      },
      {
        kind: 'link',
        path: '/stock/ops/adjust-in',
        label: 'Adjust In',
        icon: PlusCircle,
        component: <StockItemsPage />,
        requiredPermissions: ['stock_ops:adjust', 'stock:write'],
      },
      {
        kind: 'link',
        path: '/stock/ops/adjust-out',
        label: 'Adjust Out',
        icon: MinusCircle,
        component: <StockItemsPage />,
        requiredPermissions: ['stock_ops:adjust', 'stock:write'],
      },
      {
        kind: 'link',
        path: '/stock/ops/opening',
        label: 'Opening Qty',
        icon: CircleDot,
        component: <StockItemsPage />,
        requiredPermissions: ['stock_ops:opening', 'stock:write'],
      },
      { kind: 'section', id: 'stock-delivery', label: 'Delivery' },
      {
        kind: 'link',
        path: '/stock/delivery/pending',
        label: 'Pending Depot',
        icon: Package,
        component: <DeliveryOrdersPage pendingDepot />,
        requiredPermissions: ['delivery_orders:view_list', 'delivery_orders:confirm'],
      },
    ],
  },
];

export const settingsNavItems: NavItem[] = [
  {
    path: '/users',
    icon: Users,
    label: 'Users',
    requiredPermissions: ['users:view_list', 'users:read'],
    component: <UsersPage />,
  },
  {
    path: '/roles',
    icon: UserCog,
    label: 'Roles',
    requiredPermissions: ['roles:view_list', 'roles:manage', 'users:read'],
    component: <RolesPage />,
  },
  {
    path: '/permissions',
    icon: Shield,
    label: 'Permissions',
    requiredPermissions: ['permissions:view_list', 'permissions:read'],
    component: <PermissionsPage />,
  },
  {
    path: '/audit-logs',
    icon: ScrollText,
    label: 'Audit Logs',
    requiredPermissions: ['audit:view_list', 'audit:read'],
    component: <AuditLogsPage />,
  },
];
