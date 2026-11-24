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
  secondaryRate?: number | null;
  sourceCode?: string | null;
  notes?: string | null;
}

export interface Account {
  id: string;
  code: string;
  name: string;
  parentId?: string | null;
  parentCode?: string | null;
  parentName?: string | null;
  currencyId?: string | null;
  currencyCode?: string | null;
  level: number;
  isHeader: boolean;
  isActive: boolean;
  controlType?: string | null;
  contact?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  category?: string | null;
  description?: string | null;
  sortOrder: number;
}

/** Minerva SACCOUNT journal line mapped for ERP account movements. */
export interface AccountMovement {
  id: string;
  journalId: string;
  accountId?: string | null;
  accountCode: string;
  entryDate: string;
  valueDate?: string | null;
  docType?: number | null;
  docTypeLabel?: string | null;
  transNo?: string | null;
  refNo?: string | null;
  note?: string | null;
  note2?: string | null;
  currencyId?: string | null;
  currencyCode?: string | null;
  exchangeRate?: number | null;
  debit: number;
  credit: number;
  debitLc: number;
  creditLc: number;
  amount: number;
  balance?: number | null;
  qty?: number | null;
  postedBy?: string | null;
  jobId?: string | null;
  contactId?: string | null;
  salesmanId?: string | null;
  mgroupId?: string | null;
  isClosing?: boolean;
  edited?: string | null;
  serverAt?: string | null;
  autoNo?: string | null;
}

export interface AccountMovementSummary {
  debit: number;
  credit: number;
  balance: number;
  debitLc: number;
  creditLc: number;
  balanceLc: number;
  count: number;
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
