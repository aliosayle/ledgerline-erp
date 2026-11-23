export type Permission =
  | 'admin:all'
  | 'users:read'
  | 'users:write'
  | 'permissions:read'
  | 'permissions:write'
  | 'audit:read'
  | 'currencies:read'
  | 'currencies:write'
  | 'accounts:read'
  | 'accounts:write'
  | string;

export interface User {
  id: string;
  username: string;
  email: string;
  firstName?: string | null;
  lastName?: string | null;
  role: string;
  permissions: Permission[];
  isActive: boolean;
  department?: string | null;
  phoneNumber?: string | null;
  avatar?: string | null;
  lastLogin?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface Currency {
  id: string;
  code: string;
  name: string;
  symbol?: string | null;
  decimalPlaces: number;
  isBase: boolean;
  isActive: boolean;
  exchangeRate: number;
  notes?: string | null;
}

export interface Account {
  id: string;
  code: string;
  name: string;
  accountType: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense' | string;
  parentId?: string | null;
  currencyId?: string | null;
  currencyCode?: string | null;
  isActive: boolean;
  description?: string | null;
  sortOrder: number;
}

export interface AuditLog {
  id: string;
  userId?: string | null;
  username?: string | null;
  action: string;
  actionCategory?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  entityReference?: string | null;
  page?: string | null;
  route?: string | null;
  status?: string | null;
  createdAt: string;
}

export interface PermissionRow {
  id: string;
  name: string;
  description?: string | null;
  resource: string;
  action: string;
  createdAt?: string;
}
