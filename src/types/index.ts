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
  | 'sales_orders:read'
  | 'sales_orders:write'
  | 'stock:read'
  | 'stock:write'
  | string;

export type TimeWindowLimits = {
  resource: 'stock' | 'accounts';
  createBackdateDays: number | null;
  updateMaxAgeDays: number | null;
  viewHistoryDays: number | null;
};

export interface User {
  id: string;
  username: string;
  email: string;
  firstName?: string | null;
  lastName?: string | null;
  role: string;
  permissions: Permission[];
  /** Server-computed from DB on profile — UX only; API re-checks. */
  isAdmin?: boolean;
  roleCodes?: string[];
  /** Effective create/update/view day windows (UX hints; API enforces). */
  timeWindows?: TimeWindowLimits[];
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

export interface CurrencyRateHistoryEntry {
  id: string;
  currencyId: string;
  oldRate: number | null;
  newRate: number;
  oldSecondaryRate?: number | null;
  newSecondaryRate?: number | null;
  changedAt: string;
  changedByUserId?: string | null;
  changedByUsername?: string | null;
  note?: string | null;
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
  /** SUM(account_movements.debit) — refreshed on CoA list load */
  debit?: number;
  /** SUM(account_movements.credit) — refreshed on CoA list load */
  credit?: number;
  /** debit − credit */
  balance?: number;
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
  contactId?: string | null;
  transactionType?: string | null;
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

export interface StockItem {
  id: string;
  itemCode: string;
  description: string;
  description2?: string | null;
  price?: number | null;
  priceA?: number | null;
  priceB?: number | null;
  priceC?: number | null;
  priceD?: number | null;
  priceE?: number | null;
  priceF?: number | null;
  price1?: number | null;
  price2?: number | null;
  price3?: number | null;
  price4?: number | null;
  oldPrice?: number | null;
  profitPct?: number | null;
  freeQty: number;
  reserveQty: number;
  qty: number;
  vatPct?: number | null;
  orderQty: number;
  bQty: number;
  salesUnit?: string | null;
  categoryCode?: string | null;
  categoryName?: string | null;
  categoryId?: string | null;
  subcat1?: string | null;
  subcat1Name?: string | null;
  subcategoryId?: string | null;
  subcat2?: string | null;
  supplierCode?: string | null;
  supplierName?: string | null;
  minStock?: number | null;
  maxStock?: number | null;
  stockType?: string | null;
  masdar?: string | null;
  pack?: number | null;
  pack1?: number | null;
  pack2?: number | null;
  pack3?: number | null;
  pack4?: number | null;
  barcode?: string | null;
  barcode2?: string | null;
  barcode3?: string | null;
  barcode4?: string | null;
  costUs?: number | null;
  costLc?: number | null;
  bcostUs?: number | null;
  bcostLc?: number | null;
  maxDisc?: number | null;
  salesDisc?: number | null;
  purchDisc?: number | null;
  gweight?: number | null;
  nweight?: number | null;
  volume?: number | null;
  vatRaison?: string | null;
  warehouse?: string | null;
  isActive: boolean;
}

export interface StockSitePrice {
  id: string;
  itemCode: string;
  siteCode: string;
  siteName?: string | null;
  price: number;
  note?: string | null;
  updatedByUserId?: string | null;
  updatedByUsername?: string | null;
  updatedAt?: string | null;
  createdAt?: string | null;
}

export interface StockSitePriceHistoryEntry {
  id: string;
  itemCode: string;
  siteCode: string;
  siteName?: string | null;
  oldPrice: number | null;
  newPrice: number;
  changedAt: string;
  changedByUserId?: string | null;
  changedByUsername?: string | null;
  note?: string | null;
}

/** Item-level POS / list price (stock_items.price ← Minerva POSPRICE1). */
export interface StockPosPriceHistoryEntry {
  id: string;
  itemCode: string;
  oldPrice: number | null;
  newPrice: number;
  changedAt: string;
  changedByUserId?: string | null;
  changedByUsername?: string | null;
  note?: string | null;
}

export interface StockIntpriceSite {
  id: string;
  siteCode: string;
  siteName: string;
  isActive: boolean;
  sortOrder: number;
  source?: string | null;
}

export type SalesDocType = 'sales_order' | 'sales_invoice' | 'sales_return';
export type SalesOrderStatus = 'draft' | 'confirmed' | 'cancelled' | 'closed';

export interface SalesOrderLine {
  id?: string;
  salesOrderId?: string;
  lineNo: number;
  itemCode: string;
  description?: string | null;
  qty: number;
  frac: number;
  pack: number;
  price: number;
  discountPct: number;
  /** @deprecated removed from UI; folded into discountPct / discountAmt */
  discount2Pct?: number;
  /** Absolute discount (synced with discountPct). */
  discountAmt?: number;
  totalQty: number;
  vatPct: number;
  lineTotal: number;
  warehouse?: string | null;
  onPrice?: number | null;
  extraNote?: string | null;
  sortOrder?: number;
}

export interface SalesOrder {
  id: string;
  docType: SalesDocType;
  status: SalesOrderStatus;
  docNo?: string | null;
  refNo?: string | null;
  orderDate?: string | null;
  dueDate?: string | null;
  customerAccountId: string;
  customerCode: string;
  customerName?: string | null;
  currencyId?: string | null;
  currencyCode?: string | null;
  currRate?: number | null;
  rate2?: number | null;
  job?: string | null;
  contact?: string | null;
  department?: string | null;
  address?: string | null;
  phone?: string | null;
  warehouse?: string | null;
  priceCategory?: string | null;
  shipName?: string | null;
  invAccountId?: string | null;
  invAccountCode?: string | null;
  vatAccountId?: string | null;
  vatAccountCode?: string | null;
  transactionType?: string | null;
  orderNo?: string | null;
  overCostPct?: number | null;
  note?: string | null;
  extraNote?: string | null;
  toPrint?: boolean;
  closed?: boolean;
  subtotal: number;
  vatAmt: number;
  discountAmt: number;
  taxAmt: number;
  netAmt: number;
  postedJournalId?: string | null;
  postedAt?: string | null;
  postedBy?: string | null;
  /** SI linked to SO — post consumes reserve */
  sourceOrderId?: string | null;
  stockCommitted?: boolean;
  lines?: SalesOrderLine[];
  createdAt?: string;
  updatedAt?: string;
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
