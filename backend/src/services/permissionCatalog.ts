/**
 * ATLAS permission catalog + legacy aliases (Phases 1–5 compat).
 * Names are `{resource}:{verb}`. Legacy `*:read` / `*:write` remain valid.
 */

export const LEGACY_READ_VERBS = ['view_list', 'view_detail'] as const;
export const LEGACY_WRITE_VERBS = ['create', 'edit', 'post'] as const;

/** Explicit verbs used in the new model. */
export const STANDARD_VERBS = [
  'view_list',
  'view_detail',
  'view_history',
  'view_balance',
  'view_cost',
  'change_price',
  'create',
  'edit',
  'delete',
  'post',
  'unpost',
  'export',
  'manage',
  'transfer',
  'adjust',
  'opening',
  'read',
  'write',
  'all',
] as const;

type SeedPerm = [name: string, description: string, resource: string, action: string];

function verbs(resource: string, pairs: Array<[string, string]>): SeedPerm[] {
  return pairs.map(([action, description]) => [
    `${resource}:${action}`,
    description,
    resource,
    action,
  ]);
}

/** Full catalog to ensure on boot (idempotent INSERT IGNORE by name). */
export const PERMISSION_SEED: SeedPerm[] = [
  ['admin:all', 'Full administrative access (break-glass)', 'admin', 'all'],

  ...verbs('dashboard', [['view_list', 'Open dashboard']]),

  ...verbs('accounts', [
    ['read', 'View chart of accounts (legacy)'],
    ['write', 'Manage chart of accounts (legacy)'],
    ['view_list', 'List chart of accounts'],
    ['view_detail', 'Open account detail'],
    ['view_balance', 'See CoA / running balances'],
    ['create', 'Create accounts'],
    ['edit', 'Edit accounts'],
    ['delete', 'Delete accounts'],
    ['export', 'Export accounts'],
  ]),

  ...verbs('account_movements', [
    ['view_list', 'List account movements'],
    ['view_detail', 'Open movement detail'],
    ['view_history', 'View account history / statement'],
    ['export', 'Export movements'],
  ]),

  ...verbs('sales_orders', [
    ['read', 'View sales orders (legacy)'],
    ['write', 'Manage sales orders (legacy)'],
    ['view_list', 'List sales orders'],
    ['view_detail', 'Open sales order'],
    ['create', 'Create sales orders'],
    ['edit', 'Edit sales orders'],
    ['delete', 'Delete sales orders'],
    ['post', 'Post sales orders'],
    ['export', 'Export sales orders'],
  ]),

  ...verbs('sales_invoices', [
    ['view_list', 'List sales invoices / returns'],
    ['view_detail', 'Open sales invoice'],
    ['create', 'Create sales invoices'],
    ['edit', 'Edit sales invoices'],
    ['delete', 'Delete sales invoices'],
    ['post', 'Post sales invoices'],
    ['export', 'Export sales invoices'],
  ]),

  ...verbs('delivery_orders', [
    ['view_list', 'List delivery orders'],
    ['view_detail', 'Open delivery order'],
    ['create', 'Create delivery orders (office)'],
    ['edit', 'Edit draft delivery orders'],
    ['delete', 'Delete draft delivery orders'],
    ['post', 'Post delivery orders to depot'],
    ['confirm', 'Confirm delivery at depot (stock out)'],
  ]),

  ...verbs('purchase_orders', [
    ['read', 'View purchase orders (legacy)'],
    ['write', 'Manage purchase orders (legacy)'],
    ['view_list', 'List purchase orders'],
    ['view_detail', 'Open purchase order'],
    ['create', 'Create purchase orders'],
    ['edit', 'Edit purchase orders'],
    ['delete', 'Delete purchase orders'],
    ['post', 'Post purchase orders'],
    ['export', 'Export purchase orders'],
  ]),

  ...verbs('purchase_invoices', [
    ['view_list', 'List purchase invoices / returns'],
    ['view_detail', 'Open purchase invoice'],
    ['create', 'Create purchase invoices'],
    ['edit', 'Edit purchase invoices'],
    ['delete', 'Delete purchase invoices'],
    ['post', 'Post purchase invoices'],
    ['export', 'Export purchase invoices'],
  ]),

  ...verbs('vouchers', [
    ['read', 'View vouchers (legacy)'],
    ['write', 'Manage vouchers (legacy)'],
    ['view_list', 'List vouchers'],
    ['view_detail', 'Open voucher'],
    ['create', 'Create vouchers'],
    ['edit', 'Edit vouchers'],
    ['delete', 'Delete vouchers'],
    ['post', 'Post vouchers'],
    ['export', 'Export vouchers'],
  ]),

  ...verbs('journals', [
    ['read', 'View journals (legacy)'],
    ['write', 'Manage journals (legacy)'],
    ['view_list', 'List journals'],
    ['view_detail', 'Open journal'],
    ['create', 'Create journals'],
    ['edit', 'Edit journals'],
    ['delete', 'Delete journals'],
    ['post', 'Post journals'],
    ['export', 'Export journals'],
  ]),

  ...verbs('stock', [
    ['read', 'View stock items (legacy)'],
    ['write', 'Manage stock items (legacy)'],
    ['view_list', 'List stock items'],
    ['view_detail', 'Open stock item'],
    ['view_cost', 'View item cost'],
    ['change_price', 'Change item price'],
    ['create', 'Create stock items'],
    ['edit', 'Edit stock items'],
    ['delete', 'Delete stock items'],
    ['export', 'Export stock items'],
  ]),

  ...verbs('stock_movements', [
    ['view_list', 'List stock movements'],
    ['view_history', 'View item stock history / statement'],
    ['export', 'Export stock movements'],
  ]),

  ...verbs('stock_ops', [
    ['transfer', 'Stock transfer'],
    ['adjust', 'Stock adjust in/out'],
    ['opening', 'Stock opening quantity'],
    ['create', 'Create stock documents'],
    ['edit', 'Edit stock documents'],
    ['delete', 'Delete stock documents'],
    ['post', 'Post stock documents'],
    ['view_list', 'List stock documents'],
  ]),

  ...verbs('masters', [
    ['read', 'View voucher masters (legacy)'],
    ['write', 'Manage voucher masters (legacy)'],
  ]),
  ...verbs('masters_jobs', [
    ['view_list', 'List jobs'],
    ['create', 'Create jobs'],
    ['edit', 'Edit jobs'],
    ['delete', 'Delete jobs'],
  ]),
  ...verbs('masters_departments', [
    ['view_list', 'List departments'],
    ['create', 'Create departments'],
    ['edit', 'Edit departments'],
    ['delete', 'Delete departments'],
  ]),
  ...verbs('masters_contacts', [
    ['view_list', 'List contacts'],
    ['create', 'Create contacts'],
    ['edit', 'Edit contacts'],
    ['delete', 'Delete contacts'],
  ]),
  ...verbs('masters_scopes', [
    ['view_list', 'List transaction scopes'],
    ['create', 'Create transaction scopes'],
    ['edit', 'Edit transaction scopes'],
    ['delete', 'Delete transaction scopes'],
  ]),
  ...verbs('masters_categories', [
    ['view_list', 'List categories / subcategories'],
    ['create', 'Create categories / subcategories'],
    ['edit', 'Edit categories / subcategories'],
    ['delete', 'Delete categories / subcategories'],
  ]),
  ...verbs('masters_warehouses', [
    ['view_list', 'List warehouses / sites'],
    ['create', 'Create warehouses / sites'],
    ['edit', 'Edit warehouses / sites'],
    ['delete', 'Delete warehouses / sites'],
  ]),

  ...verbs('currencies', [
    ['read', 'View currencies (legacy)'],
    ['write', 'Manage currencies (legacy)'],
    ['view_list', 'List currencies'],
    ['create', 'Create currencies'],
    ['edit', 'Edit currencies'],
    ['delete', 'Delete currencies'],
  ]),

  ...verbs('users', [
    ['read', 'View users (legacy)'],
    ['write', 'Manage users (legacy)'],
    ['view_list', 'List users'],
    ['create', 'Create users'],
    ['edit', 'Edit users'],
    ['delete', 'Delete users'],
    ['manage', 'Manage user access'],
  ]),

  ...verbs('permissions', [
    ['read', 'View permissions catalog (legacy)'],
    ['write', 'Manage permissions catalog (legacy)'],
    ['view_list', 'List permissions catalog'],
  ]),

  ...verbs('roles', [
    ['view_list', 'List roles'],
    ['create', 'Create roles'],
    ['edit', 'Edit roles'],
    ['delete', 'Delete roles'],
    ['manage', 'Assign role permissions'],
  ]),

  ...verbs('audit', [
    ['read', 'View audit logs (legacy)'],
    ['view_list', 'List audit logs'],
  ]),

  // Report pack reserved (Phase 7 / parked UI)
  ...verbs('reports', [
    ['view_list', 'List reports'],
    ['trial_balance', 'Trial balance'],
    ['account_statement', 'Account statement'],
    ['stock_list', 'Stock list report'],
    ['stock_inventory', 'Stock inventory report'],
  ]),
];

/**
 * Expand a required permission name into the set of grants that satisfy it
 * (legacy ↔ new verb aliases).
 */
export function expandPermissionAliases(required: string): string[] {
  const out = new Set<string>([required]);
  const idx = required.indexOf(':');
  if (idx < 0) return [...out];
  const resource = required.slice(0, idx);
  const action = required.slice(idx + 1);

  if (action === 'read') {
    for (const v of LEGACY_READ_VERBS) out.add(`${resource}:${v}`);
    if (resource === 'account_movements' || resource === 'stock_movements') {
      out.add(`${resource}:view_history`);
    }
    // Do not expand masters:read → all masters_* (page gates must stay per-master).
  } else if (action === 'write') {
    for (const v of LEGACY_WRITE_VERBS) out.add(`${resource}:${v}`);
    if (resource === 'stock') {
      out.add('stock_ops:transfer');
      out.add('stock_ops:adjust');
      out.add('stock_ops:opening');
    }
  } else if ((LEGACY_READ_VERBS as readonly string[]).includes(action) || action === 'view_history') {
    out.add(`${resource}:read`);
  } else if ((LEGACY_WRITE_VERBS as readonly string[]).includes(action)) {
    out.add(`${resource}:write`);
  } else if (action === 'transfer' || action === 'adjust' || action === 'opening') {
    out.add('stock:write');
  }

  return [...out];
}

/** Does the effective permission set satisfy any of the required names (with aliases)? */
export function permissionsSatisfy(effective: Set<string> | string[], required: string[]): boolean {
  const set = effective instanceof Set ? effective : new Set(effective);
  if (set.has('admin:all')) return true;
  return required.some((req) => expandPermissionAliases(req).some((a) => set.has(a)));
}

export type SystemRoleSeed = {
  code: string;
  name: string;
  description: string;
  /** Permission names; use ['admin:all'] for break-glass admin. */
  permissions: string[];
  /** Default scopes copied onto user at role assign (§13 copy-on-assign). */
  scopes: Array<{
    entityType: 'account' | 'stock_item' | 'department' | 'site';
    scopeMode: 'all' | 'include' | 'include_subtree';
    entityId?: string | null;
  }>;
};

export const SYSTEM_ROLE_SEEDS: SystemRoleSeed[] = [
  {
    code: 'admin',
    name: 'Administrator',
    description: 'Full system access (break-glass).',
    permissions: ['admin:all'],
    scopes: [
      { entityType: 'account', scopeMode: 'all' },
      { entityType: 'stock_item', scopeMode: 'all' },
      { entityType: 'department', scopeMode: 'all' },
    ],
  },
  {
    code: 'accountant',
    name: 'Accountant',
    description: 'Accounts, journals, vouchers, and sales/purchase docs.',
    permissions: [
      'dashboard:view_list',
      'accounts:view_list',
      'accounts:view_detail',
      'accounts:view_balance',
      'accounts:create',
      'accounts:edit',
      'account_movements:view_list',
      'account_movements:view_detail',
      'account_movements:view_history',
      'vouchers:view_list',
      'vouchers:view_detail',
      'vouchers:create',
      'vouchers:edit',
      'vouchers:post',
      'journals:view_list',
      'journals:view_detail',
      'journals:create',
      'journals:edit',
      'journals:post',
      'sales_orders:view_list',
      'sales_orders:view_detail',
      'sales_orders:create',
      'sales_orders:edit',
      'sales_orders:post',
      'sales_invoices:view_list',
      'sales_invoices:create',
      'sales_invoices:edit',
      'sales_invoices:post',
      'delivery_orders:view_list',
      'delivery_orders:view_detail',
      'delivery_orders:create',
      'delivery_orders:edit',
      'delivery_orders:post',
      'purchase_orders:view_list',
      'purchase_orders:view_detail',
      'purchase_orders:create',
      'purchase_orders:edit',
      'purchase_orders:post',
      'purchase_invoices:view_list',
      'purchase_invoices:create',
      'purchase_invoices:edit',
      'purchase_invoices:post',
      'currencies:view_list',
      'masters_jobs:view_list',
      'masters_departments:view_list',
      'masters_contacts:view_list',
      'masters_scopes:view_list',
      'masters_categories:view_list',
      'masters_warehouses:view_list',
      'stock:view_list',
      'stock:view_detail',
    ],
    scopes: [
      { entityType: 'account', scopeMode: 'all' },
      { entityType: 'stock_item', scopeMode: 'all' },
      { entityType: 'department', scopeMode: 'all' },
    ],
  },
  {
    code: 'cashier',
    name: 'Cashier',
    description: 'Create/post vouchers; no account movement history.',
    permissions: [
      'dashboard:view_list',
      'accounts:view_list',
      'accounts:view_detail',
      'vouchers:view_list',
      'vouchers:view_detail',
      'vouchers:create',
      'vouchers:post',
      'currencies:view_list',
      'masters_jobs:view_list',
      'masters_departments:view_list',
    ],
    scopes: [
      { entityType: 'account', scopeMode: 'all' },
      { entityType: 'department', scopeMode: 'all' },
    ],
  },
  {
    code: 'stock_clerk',
    name: 'Stock clerk',
    description: 'Stock items, stock operations, and depot delivery confirm.',
    permissions: [
      'dashboard:view_list',
      'stock:view_list',
      'stock:view_detail',
      'stock:create',
      'stock:edit',
      'stock_ops:view_list',
      'stock_ops:transfer',
      'stock_ops:adjust',
      'stock_ops:opening',
      'stock_ops:create',
      'stock_ops:edit',
      'stock_ops:post',
      'stock_movements:view_list',
      'stock_movements:view_history',
      'masters_warehouses:view_list',
      'delivery_orders:view_list',
      'delivery_orders:view_detail',
      'delivery_orders:confirm',
    ],
    scopes: [
      { entityType: 'stock_item', scopeMode: 'all' },
      { entityType: 'site', scopeMode: 'all' },
    ],
  },
  {
    code: 'auditor_readonly',
    name: 'Read-only auditor',
    description: 'View-only across modules; no create/edit/delete/post.',
    permissions: [
      'dashboard:view_list',
      'accounts:view_list',
      'accounts:view_detail',
      'accounts:view_balance',
      'account_movements:view_list',
      'account_movements:view_detail',
      'account_movements:view_history',
      'vouchers:view_list',
      'vouchers:view_detail',
      'journals:view_list',
      'journals:view_detail',
      'sales_orders:view_list',
      'sales_orders:view_detail',
      'sales_invoices:view_list',
      'delivery_orders:view_list',
      'delivery_orders:view_detail',
      'purchase_orders:view_list',
      'purchase_orders:view_detail',
      'purchase_invoices:view_list',
      'stock:view_list',
      'stock:view_detail',
      'stock_movements:view_list',
      'stock_movements:view_history',
      'currencies:view_list',
      'masters_jobs:view_list',
      'masters_departments:view_list',
      'masters_contacts:view_list',
      'masters_scopes:view_list',
      'masters_categories:view_list',
      'masters_warehouses:view_list',
      'audit:view_list',
      'reports:view_list',
    ],
    scopes: [
      { entityType: 'account', scopeMode: 'all' },
      { entityType: 'stock_item', scopeMode: 'all' },
      { entityType: 'department', scopeMode: 'all' },
    ],
  },
];
