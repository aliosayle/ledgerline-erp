/** Frontend mirror of backend legacy ↔ verb aliases (Phases 1–5). */

const READ_VERBS = ['view_list', 'view_detail'] as const;
const WRITE_VERBS = ['create', 'edit', 'post'] as const;

export function expandPermissionAliases(required: string): string[] {
  const out = new Set<string>([required]);
  const idx = required.indexOf(':');
  if (idx < 0) return [...out];
  const resource = required.slice(0, idx);
  const action = required.slice(idx + 1);

  if (action === 'read') {
    for (const v of READ_VERBS) out.add(`${resource}:${v}`);
    if (resource === 'account_movements' || resource === 'stock_movements') {
      out.add(`${resource}:view_history`);
    }
    // Do not expand masters:read → all masters_* (would open every masters page from one grant).
  } else if (action === 'write') {
    for (const v of WRITE_VERBS) out.add(`${resource}:${v}`);
    if (resource === 'stock') {
      out.add('stock_ops:transfer');
      out.add('stock_ops:adjust');
      out.add('stock_ops:opening');
    }
  } else if ((READ_VERBS as readonly string[]).includes(action) || action === 'view_history') {
    out.add(`${resource}:read`);
  } else if ((WRITE_VERBS as readonly string[]).includes(action)) {
    out.add(`${resource}:write`);
  } else if (action === 'transfer' || action === 'adjust' || action === 'opening') {
    out.add('stock:write');
  }

  return [...out];
}

export function userHasPermission(
  permissions: string[] | undefined,
  required: string,
  isAdminFlag?: boolean
): boolean {
  if (isAdminFlag) return true;
  if (!permissions?.length) return false;
  if (permissions.includes('admin:all')) return true;
  const set = new Set(permissions);
  return expandPermissionAliases(required).some((a) => set.has(a));
}

export function userHasAnyPermission(
  permissions: string[] | undefined,
  required: string[],
  isAdminFlag?: boolean
): boolean {
  return required.some((r) => userHasPermission(permissions, r, isAdminFlag));
}

/** Matrix resources shown in admin UX (grouped). */
export const MATRIX_GROUPS: Array<{
  id: string;
  label: string;
  resources: Array<{ resource: string; label: string; verbs: string[] }>;
}> = [
  {
    id: 'accounts',
    label: 'Accounts',
    resources: [
      {
        resource: 'accounts',
        label: 'Chart of Accounts',
        verbs: ['view_list', 'view_detail', 'view_balance', 'create', 'edit', 'delete', 'export'],
      },
      {
        resource: 'account_movements',
        label: 'Account movements',
        verbs: ['view_list', 'view_detail', 'view_history', 'export'],
      },
    ],
  },
  {
    id: 'forms',
    label: 'Forms',
    resources: [
      {
        resource: 'sales_orders',
        label: 'Sales orders',
        verbs: ['view_list', 'view_detail', 'create', 'edit', 'delete', 'post', 'export'],
      },
      {
        resource: 'sales_invoices',
        label: 'Sales invoices',
        verbs: ['view_list', 'view_detail', 'create', 'edit', 'delete', 'post', 'export'],
      },
      {
        resource: 'purchase_orders',
        label: 'Purchase orders',
        verbs: ['view_list', 'view_detail', 'create', 'edit', 'delete', 'post', 'export'],
      },
      {
        resource: 'purchase_invoices',
        label: 'Purchase invoices',
        verbs: ['view_list', 'view_detail', 'create', 'edit', 'delete', 'post', 'export'],
      },
      {
        resource: 'vouchers',
        label: 'Vouchers',
        verbs: ['view_list', 'view_detail', 'create', 'edit', 'delete', 'post', 'export'],
      },
      {
        resource: 'journals',
        label: 'Journals',
        verbs: ['view_list', 'view_detail', 'create', 'edit', 'delete', 'post', 'export'],
      },
    ],
  },
  {
    id: 'stock',
    label: 'Stock',
    resources: [
      {
        resource: 'stock',
        label: 'Items',
        verbs: ['view_list', 'view_detail', 'view_cost', 'change_price', 'create', 'edit', 'delete', 'export'],
      },
      {
        resource: 'stock_ops',
        label: 'Stock ops',
        verbs: ['view_list', 'transfer', 'adjust', 'opening', 'create', 'edit', 'delete', 'post'],
      },
      {
        resource: 'stock_movements',
        label: 'Stock history',
        verbs: ['view_list', 'view_history', 'export'],
      },
    ],
  },
  {
    id: 'masters',
    label: 'Masters',
    resources: [
      { resource: 'masters_jobs', label: 'Jobs', verbs: ['view_list', 'create', 'edit', 'delete'] },
      {
        resource: 'masters_departments',
        label: 'Departments',
        verbs: ['view_list', 'create', 'edit', 'delete'],
      },
      {
        resource: 'masters_contacts',
        label: 'Contacts',
        verbs: ['view_list', 'create', 'edit', 'delete'],
      },
      {
        resource: 'masters_scopes',
        label: 'Transaction scopes',
        verbs: ['view_list', 'create', 'edit', 'delete'],
      },
      {
        resource: 'masters_categories',
        label: 'Categories',
        verbs: ['view_list', 'create', 'edit', 'delete'],
      },
      {
        resource: 'currencies',
        label: 'Currencies',
        verbs: ['view_list', 'create', 'edit', 'delete'],
      },
    ],
  },
  {
    id: 'admin',
    label: 'Admin',
    resources: [
      {
        resource: 'users',
        label: 'Users',
        verbs: ['view_list', 'create', 'edit', 'delete', 'manage'],
      },
      { resource: 'roles', label: 'Roles', verbs: ['view_list', 'create', 'edit', 'delete', 'manage'] },
      { resource: 'permissions', label: 'Permissions catalog', verbs: ['view_list'] },
      { resource: 'audit', label: 'Audit', verbs: ['view_list'] },
      { resource: 'reports', label: 'Reports', verbs: ['view_list'] },
      { resource: 'admin', label: 'Break-glass', verbs: ['all'] },
    ],
  },
];
