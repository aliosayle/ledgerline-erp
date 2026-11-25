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
  /** Minerva PRICETYPE / PRICEGROUP */
  priceCategory?: string | null;
  /** Minerva DAYS */
  paymentDays?: number | null;
  /** Minerva CREDITLIMIT */
  creditLimit?: number | null;
  /** Minerva DISCOUNT */
  discountPct?: number | null;
  /** Minerva SPDISC */
  specialDiscountPct?: number | null;
  /** Minerva STARTDATE */
  startDate?: string | null;
  /** Minerva ENDDATE */
  endDate?: string | null;
  /** Minerva JOB */
  defaultJob?: string | null;
  /** Minerva DEPARTMENT1 */
  defaultDepartment?: string | null;
  /** Minerva REF */
  refNo?: string | null;
  link?: string | null;
  /** Minerva DOCNO */
  regNo?: string | null;
  /** Minerva ATTENTION */
  attention?: string | null;
  /** Minerva FAX */
  fax?: string | null;
  /** Minerva ENTYPE-ish */
  transactionType?: string | null;
  /** Minerva BANKNOTE / bank label */
  bankInfo?: string | null;
  /** Minerva BANKNAME / BANKACC */
  defaultBank?: string | null;
  autoBillingActive?: boolean;
  autoBillingJob?: string | null;
  autoBillingLines?: string | null;
  autoBillingContact?: string | null;
  autoBillingBox?: string | null;
  autoBillingItem?: string | null;
  autoBillingStartDate?: string | null;
  autoBillingBegCounter?: number | null;
  /** Minerva OBLJOB */
  jobObligatory?: boolean;
  /** Minerva OBLDEPART */
  departObligatory?: boolean;
  /** Minerva OBLCONTACT */
  contactObligatory?: boolean;
  description?: string | null;
  sortOrder: number;
}

/** Minerva SACCOUNT journal line — list payload (no UUID FKs). */
export interface AccountMovement {
  id: string;
  journalId: string;
  accountCode: string;
  entryDate: string;
  valueDate?: string | null;
  docType?: number | null;
  docTypeLabel?: string | null;
  transNo?: string | null;
  refNo?: string | null;
  note?: string | null;
  note2?: string | null;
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
