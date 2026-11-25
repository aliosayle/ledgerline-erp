import React from 'react';
import {
  LayoutDashboard,
  Users,
  Shield,
  ScrollText,
  Coins,
  Landmark,
  ClipboardList,
  Package,
} from 'lucide-react';
import { Dashboard } from '../components/dashboard/Dashboard';
import { UsersPage } from '../components/users/UsersPage';
import { PermissionsPage } from '../components/users/PermissionsPage';
import { AuditLogsPage } from '../components/admin/AuditLogsPage';
import { CurrenciesPage } from '../components/currencies/CurrenciesPage';
import { AccountsPage } from '../components/accounts/AccountsPage';
import { SalesOrdersPage } from '../components/sales/SalesOrdersPage';
import { StockItemsPage } from '../components/stock/StockItemsPage';
import type { Permission } from '../types';

export interface NavItem {
  path: string;
  icon: React.ElementType;
  label: string;
  requiredPermissions?: Permission[];
  adminOnly?: boolean;
  component: React.ReactNode;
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
    path: '/accounts',
    icon: Landmark,
    label: 'Accounts',
    requiredPermissions: ['accounts:read'],
    component: <AccountsPage />,
  },
  {
    path: '/sales-orders',
    icon: ClipboardList,
    label: 'Sales Orders',
    requiredPermissions: ['sales_orders:read'],
    component: <SalesOrdersPage />,
  },
  {
    path: '/stock',
    icon: Package,
    label: 'Stock',
    requiredPermissions: ['stock:read'],
    component: <StockItemsPage />,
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
