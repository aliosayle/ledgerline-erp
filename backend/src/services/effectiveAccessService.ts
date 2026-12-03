import { executeQuery, executeQuerySingle } from '../database/connection';
import { expandPermissionAliases, permissionsSatisfy } from './permissionCatalog';
import {
  resolveEffectiveTimeWindows,
  type TimeWindowRow,
} from './timeWindowService';

export type EntityType =
  | 'account'
  | 'account_transact'
  | 'stock_item'
  | 'department'
  | 'job'
  | 'site'
  | 'contact';

/** Purpose for account allowlists (orthogonal view vs create/post). */
export type AccountScopePurpose = 'view' | 'transact';

export type EntityScopeResolved =
  | { mode: 'all' }
  | { mode: 'none' }
  | { mode: 'ids'; ids: Set<string>; subtrees: Set<string> };

export type EffectiveAccess = {
  userId: string;
  /** From users.role column (DB). */
  dbRole: string;
  /** True when DB says admin: role='admin' OR admin:all OR system admin role membership. */
  isAdmin: boolean;
  permissions: Set<string>;
  roleCodes: string[];
  roleIds: string[];
  /** Raw scope rows (before expansion). */
  scopes: Array<{
    entityType: string;
    scopeMode: 'all' | 'include' | 'include_subtree';
    entityId: string | null;
    pageResource: string | null;
  }>;
  /** Effective time windows (user override ∪ role defaults). */
  timeWindows: TimeWindowRow[];
};

type CacheEntry = { access: EffectiveAccess; expiresAt: number };

const CACHE_TTL_MS = 45_000;
const cache = new Map<string, CacheEntry>();

export function invalidateEffectiveAccess(userId?: string): void {
  if (!userId) {
    cache.clear();
    return;
  }
  cache.delete(userId);
}

async function loadUserRow(userId: string): Promise<{ id: string; role: string; is_active: number | boolean } | null> {
  return executeQuerySingle(
    `SELECT id, role, is_active FROM users WHERE id = ? LIMIT 1`,
    [userId]
  );
}

/**
 * Server-side admin determination — DB only.
 * Never trust JWT claims / client flags for this.
 */
export async function isAdminFromDb(userId: string): Promise<boolean> {
  const row = await loadUserRow(userId);
  if (!row || !row.is_active) return false;
  if (String(row.role || '').toLowerCase() === 'admin') return true;

  const adminPerm = await executeQuerySingle<{ n: number }>(
    `SELECT 1 AS n FROM user_permissions up
     INNER JOIN permissions p ON p.id = up.permission_id
     WHERE up.user_id = ? AND p.name = 'admin:all'
     LIMIT 1`,
    [userId]
  );
  if (adminPerm) return true;

  const adminRole = await executeQuerySingle<{ n: number }>(
    `SELECT 1 AS n FROM user_roles ur
     INNER JOIN roles r ON r.id = ur.role_id
     WHERE ur.user_id = ? AND (r.code = 'admin' OR r.is_system = TRUE AND r.code = 'admin')
     LIMIT 1`,
    [userId]
  );
  return Boolean(adminRole);
}

export async function loadEffectiveAccess(userId: string, opts?: { bypassCache?: boolean }): Promise<EffectiveAccess | null> {
  if (!opts?.bypassCache) {
    const hit = cache.get(userId);
    if (hit && hit.expiresAt > Date.now()) return hit.access;
  }

  const row = await loadUserRow(userId);
  if (!row) return null;

  const dbRole = String(row.role || 'user');

  const roleRows = await executeQuery<{ id: string; code: string }>(
    `SELECT r.id, r.code FROM roles r
     INNER JOIN user_roles ur ON ur.role_id = r.id
     WHERE ur.user_id = ?`,
    [userId]
  );
  const roleIds = roleRows.map((r) => r.id);
  const roleCodes = roleRows.map((r) => r.code);

  const directPerms = await executeQuery<{ name: string }>(
    `SELECT p.name FROM permissions p
     INNER JOIN user_permissions up ON up.permission_id = p.id
     WHERE up.user_id = ?`,
    [userId]
  );

  let rolePerms: { name: string }[] = [];
  if (roleIds.length) {
    const placeholders = roleIds.map(() => '?').join(',');
    rolePerms = await executeQuery<{ name: string }>(
      `SELECT DISTINCT p.name FROM permissions p
       INNER JOIN role_permissions rp ON rp.permission_id = p.id
       WHERE rp.role_id IN (${placeholders})`,
      roleIds
    );
  }

  const permissions = new Set<string>();
  for (const p of directPerms) permissions.add(p.name);
  for (const p of rolePerms) permissions.add(p.name);

  const isAdmin =
    dbRole.toLowerCase() === 'admin' ||
    permissions.has('admin:all') ||
    roleCodes.includes('admin');

  if (isAdmin) permissions.add('admin:all');

  const scopeRows = await executeQuery<{
    entity_type: string;
    scope_mode: 'all' | 'include' | 'include_subtree';
    entity_id: string | null;
    page_resource: string | null;
  }>(
    `SELECT entity_type, scope_mode, entity_id, page_resource
     FROM user_entity_scopes WHERE user_id = ?`,
    [userId]
  );

  const timeWindows = await resolveEffectiveTimeWindows(userId, roleIds, isAdmin);

  const access: EffectiveAccess = {
    userId,
    dbRole,
    isAdmin,
    permissions,
    roleCodes,
    roleIds,
    scopes: scopeRows.map((s) => ({
      entityType: s.entity_type,
      scopeMode: s.scope_mode,
      entityId: s.entity_id,
      pageResource: s.page_resource,
    })),
    timeWindows,
  };

  cache.set(userId, { access, expiresAt: Date.now() + CACHE_TTL_MS });
  return access;
}

export function hasEffectivePermission(access: EffectiveAccess, ...required: string[]): boolean {
  if (access.isAdmin || access.permissions.has('admin:all')) return true;
  return permissionsSatisfy(access.permissions, required);
}

export function getEntityScope(
  access: EffectiveAccess,
  entityType: EntityType | string,
  pageResource?: string | null
): EntityScopeResolved {
  if (access.isAdmin || access.permissions.has('admin:all')) {
    return { mode: 'all' };
  }

  const rows = access.scopes.filter((s) => {
    if (s.entityType !== entityType) return false;
    if (pageResource) {
      // Global (null) scopes always apply; page-specific only when matching.
      return s.pageResource == null || s.pageResource === pageResource;
    }
    // When no page asked: only global scopes (page_resource NULL)
    return s.pageResource == null;
  });

  if (!rows.length) return { mode: 'none' };
  if (rows.some((r) => r.scopeMode === 'all')) return { mode: 'all' };

  const ids = new Set<string>();
  const subtrees = new Set<string>();
  for (const r of rows) {
    if (!r.entityId) continue;
    if (r.scopeMode === 'include_subtree') subtrees.add(r.entityId);
    else ids.add(r.entityId);
  }
  if (!ids.size && !subtrees.size) return { mode: 'none' };
  return { mode: 'ids', ids, subtrees };
}

/**
 * Stock item allowlist (ids). Flat catalog — include_subtree treated as include.
 * Returns null when mode is 'all' (no filter). Empty set = fail closed.
 */
export async function resolveStockItemScopeIds(
  access: EffectiveAccess,
  pageResource?: string | null
): Promise<Set<string> | null> {
  if (access.isAdmin || access.permissions.has('admin:all')) return null;
  const scope = getEntityScope(access, 'stock_item', pageResource);
  if (scope.mode === 'all') return null;
  if (scope.mode === 'none') return new Set();
  const allowed = new Set<string>([...scope.ids, ...scope.subtrees]);
  return allowed;
}

const MASTER_ENTITY_TABLE: Record<'department' | 'job' | 'contact', string> = {
  department: 'departments',
  job: 'jobs',
  contact: 'contacts',
};

/**
 * Flat master allowlist (UUID ids). include_subtree treated as include.
 * null = all; empty Set = fail closed.
 */
export async function resolveMasterScopeIds(
  access: EffectiveAccess,
  entityType: 'department' | 'job' | 'contact',
  pageResource?: string | null
): Promise<Set<string> | null> {
  if (access.isAdmin || access.permissions.has('admin:all')) return null;
  const scope = getEntityScope(access, entityType, pageResource);
  if (scope.mode === 'all') return null;
  if (scope.mode === 'none') return new Set();
  return new Set<string>([...scope.ids, ...scope.subtrees]);
}

/** Names (and codes) for scoped masters — matches voucher/SO header string values. */
export async function resolveMasterScopeNames(
  access: EffectiveAccess,
  entityType: 'department' | 'job' | 'contact',
  pageResource?: string | null
): Promise<Set<string> | null> {
  const ids = await resolveMasterScopeIds(access, entityType, pageResource);
  if (ids === null) return null;
  if (!ids.size) return new Set();
  const table = MASTER_ENTITY_TABLE[entityType];
  const idList = [...ids];
  const rows = await executeQuery<{ name: string; code: string | null }>(
    `SELECT name, code FROM ${table} WHERE id IN (${idList.map(() => '?').join(',')})`,
    idList
  );
  const out = new Set<string>();
  for (const r of rows) {
    const n = String(r.name || '').trim();
    const c = String(r.code || '').trim();
    if (n) out.add(n);
    if (c) out.add(c);
  }
  return out;
}

/**
 * Site allowlist. entity_id stores site_code (no separate sites catalog).
 * null = all; empty Set = fail closed.
 */
export async function resolveSiteScopeCodes(
  access: EffectiveAccess,
  pageResource?: string | null
): Promise<Set<string> | null> {
  if (access.isAdmin || access.permissions.has('admin:all')) return null;
  const scope = getEntityScope(access, 'site', pageResource);
  if (scope.mode === 'all') return null;
  if (scope.mode === 'none') return new Set();
  const codes = new Set<string>();
  for (const id of [...scope.ids, ...scope.subtrees]) {
    const c = String(id || '').trim();
    if (c) codes.add(c);
  }
  return codes;
}

/** Map allowed stock item ids → item_code set (for movements / docs keyed by code). */
export async function resolveStockItemScopeCodes(
  access: EffectiveAccess,
  pageResource?: string | null
): Promise<Set<string> | null> {
  const ids = await resolveStockItemScopeIds(access, pageResource);
  if (ids === null) return null;
  if (!ids.size) return new Set();
  const idList = [...ids];
  const rows = await executeQuery<{ item_code: string }>(
    `SELECT item_code FROM stock_items WHERE id IN (${idList.map(() => '?').join(',')})`,
    idList
  );
  return new Set(rows.map((r) => String(r.item_code || '').trim()).filter(Boolean));
}

async function expandAccountScopeIds(scope: EntityScopeResolved): Promise<Set<string> | null> {
  if (scope.mode === 'all') return null;
  if (scope.mode === 'none') return new Set();

  const allowed = new Set<string>(scope.ids);
  if (scope.subtrees.size) {
    let frontier = [...scope.subtrees];
    for (const id of frontier) allowed.add(id);
    const seen = new Set(frontier);
    while (frontier.length) {
      const placeholders = frontier.map(() => '?').join(',');
      const children = await executeQuery<{ id: string }>(
        `SELECT id FROM accounts WHERE parent_id IN (${placeholders})`,
        frontier
      );
      frontier = [];
      for (const c of children) {
        if (seen.has(c.id)) continue;
        seen.add(c.id);
        allowed.add(c.id);
        frontier.push(c.id);
      }
    }
  }
  return allowed;
}

/**
 * Expand include_subtree account ids to concrete account id set (evaluation-time).
 * Returns null when mode is 'all' (no filter). Empty set = fail closed.
 * `account` entity rows = CoA view / browse allowlist.
 */
export async function resolveAccountScopeIds(
  access: EffectiveAccess,
  pageResource?: string | null
): Promise<Set<string> | null> {
  if (access.isAdmin || access.permissions.has('admin:all')) return null;
  const scope = getEntityScope(access, 'account', pageResource);
  return expandAccountScopeIds(scope);
}

function hasEntityScopeRows(
  access: EffectiveAccess,
  entityType: string,
  pageResource?: string | null
): boolean {
  return access.scopes.some((s) => {
    if (s.entityType !== entityType) return false;
    if (pageResource) return s.pageResource == null || s.pageResource === pageResource;
    return s.pageResource == null;
  });
}

/**
 * Accounts allowed for create/post/party pickers (`account_transact`).
 * If no account_transact rows exist, falls back to view (`account`) for legacy users.
 */
export async function resolveAccountTransactScopeIds(
  access: EffectiveAccess,
  pageResource?: string | null
): Promise<Set<string> | null> {
  if (access.isAdmin || access.permissions.has('admin:all')) return null;
  if (hasEntityScopeRows(access, 'account_transact', pageResource)) {
    return expandAccountScopeIds(getEntityScope(access, 'account_transact', pageResource));
  }
  return resolveAccountScopeIds(access, pageResource);
}

/** Resolve account allowlist by purpose. */
export async function resolveAccountScopeIdsForPurpose(
  access: EffectiveAccess,
  purpose: AccountScopePurpose = 'view',
  pageResource?: string | null
): Promise<Set<string> | null> {
  if (purpose === 'transact') return resolveAccountTransactScopeIds(access, pageResource);
  return resolveAccountScopeIds(access, pageResource);
}

/**
 * SQL fragment for account id allowlist.
 * - returns null → no filter (all / admin)
 * - returns { sql: ' AND 1=0 ', params: [] } → fail closed
 * - otherwise ` AND <alias> IN (?,?,…) `
 */
export function sqlAccountIdsIn(
  aliasIdColumn: string,
  allowedIds: Set<string> | null
): { sql: string; params: string[] } | null {
  if (allowedIds === null) return null;
  if (!allowedIds.size) return { sql: ` AND 1=0 `, params: [] };
  const ids = [...allowedIds];
  // Chunk-safe: MariaDB handles multi-thousand IN lists; keep one clause for MVP.
  const placeholders = ids.map(() => '?').join(',');
  return { sql: ` AND ${aliasIdColumn} IN (${placeholders}) `, params: ids };
}

/** Convenience: resolve + build clause in one call. */
export async function accountScopeSql(
  access: EffectiveAccess,
  aliasIdColumn: string,
  pageResource?: string | null
): Promise<{ sql: string; params: string[] } | null> {
  const ids = await resolveAccountScopeIds(access, pageResource);
  return sqlAccountIdsIn(aliasIdColumn, ids);
}

export function scopeDeniedError(message = 'Entity out of scope') {
  const err: any = new Error(message);
  err.status = 403;
  err.code = 'SCOPE_DENIED';
  return err;
}

export async function assertEntityInScope(
  access: EffectiveAccess,
  entityType: EntityType,
  entityId: string,
  pageResource?: string | null
): Promise<boolean> {
  if (access.isAdmin) return true;
  if (entityType === 'account') {
    const ids = await resolveAccountScopeIds(access, pageResource);
    if (ids === null) return true;
    return ids.has(entityId);
  }
  if (entityType === 'account_transact') {
    const ids = await resolveAccountTransactScopeIds(access, pageResource);
    if (ids === null) return true;
    return ids.has(entityId);
  }
  const scope = getEntityScope(access, entityType, pageResource);
  if (scope.mode === 'all') return true;
  if (scope.mode === 'none') return false;
  return scope.ids.has(entityId) || scope.subtrees.has(entityId);
}

/** SQL fragment helpers — returns { sql, params } appended after WHERE/AND. */
export function sqlScopeFilter(
  access: EffectiveAccess,
  entityType: EntityType,
  aliasIdColumn: string,
  pageResource?: string | null
): { sql: string; params: string[] } | null {
  // null = no filter (all). Caller must treat empty IN as deny.
  if (access.isAdmin) return null;
  const scope = getEntityScope(access, entityType, pageResource);
  if (scope.mode === 'all') return null;
  if (scope.mode === 'none') {
    return { sql: ` AND 1=0 `, params: [] };
  }
  // Subtree expansion for accounts is async — use resolveAccountScopeIds in list handlers.
  // For non-account or include-only, emit IN list.
  const allIds = [...scope.ids, ...scope.subtrees];
  if (!allIds.length) return { sql: ` AND 1=0 `, params: [] };
  const placeholders = allIds.map(() => '?').join(',');
  return { sql: ` AND ${aliasIdColumn} IN (${placeholders}) `, params: allIds };
}

export function permissionNamesArray(access: EffectiveAccess): string[] {
  return [...access.permissions].sort();
}

/** Re-export alias helper for middleware. */
export { expandPermissionAliases, permissionsSatisfy };
