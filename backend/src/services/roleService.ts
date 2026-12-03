import { v4 as uuidv4 } from 'uuid';
import { executeQuery, executeQuerySingle } from '../database/connection';
import { invalidateEffectiveAccess } from './effectiveAccessService';
import {
  copyRoleTimeWindowsOntoUser,
  loadRoleTimeWindowRows,
  loadUserTimeWindowRows,
  replaceRoleTimeWindows,
  replaceUserTimeWindows,
  type TimeWindowRow,
} from './timeWindowService';

export type RoleRow = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  permissionNames: string[];
  scopes: Array<{
    id: string;
    entityType: string;
    scopeMode: string;
    entityId: string | null;
    pageResource: string | null;
  }>;
  timeWindows: TimeWindowRow[];
  userCount: number;
};

async function loadRolePermissions(roleId: string): Promise<string[]> {
  const rows = await executeQuery<{ name: string }>(
    `SELECT p.name FROM permissions p
     INNER JOIN role_permissions rp ON rp.permission_id = p.id
     WHERE rp.role_id = ?
     ORDER BY p.name`,
    [roleId]
  );
  return rows.map((r) => r.name);
}

async function loadRoleScopes(roleId: string) {
  const rows = await executeQuery<{
    id: string;
    entity_type: string;
    scope_mode: string;
    entity_id: string | null;
    page_resource: string | null;
  }>(
    `SELECT id, entity_type, scope_mode, entity_id, page_resource
     FROM role_entity_scopes WHERE role_id = ?`,
    [roleId]
  );
  return rows.map((r) => ({
    id: r.id,
    entityType: r.entity_type,
    scopeMode: r.scope_mode,
    entityId: r.entity_id,
    pageResource: r.page_resource,
  }));
}

export async function listRoles(): Promise<RoleRow[]> {
  const rows = await executeQuery<{
    id: string;
    code: string;
    name: string;
    description: string | null;
    is_system: number | boolean;
    user_count: number;
  }>(
    `SELECT r.*,
      (SELECT COUNT(*) FROM user_roles ur WHERE ur.role_id = r.id) AS user_count
     FROM roles r
     ORDER BY r.is_system DESC, r.name ASC`
  );
  const out: RoleRow[] = [];
  for (const r of rows) {
    out.push({
      id: r.id,
      code: r.code,
      name: r.name,
      description: r.description,
      isSystem: Boolean(r.is_system),
      permissionNames: await loadRolePermissions(r.id),
      scopes: await loadRoleScopes(r.id),
      timeWindows: await loadRoleTimeWindowRows([r.id]),
      userCount: Number(r.user_count || 0),
    });
  }
  return out;
}

export async function getRoleById(id: string): Promise<RoleRow | null> {
  const r = await executeQuerySingle<{
    id: string;
    code: string;
    name: string;
    description: string | null;
    is_system: number | boolean;
  }>(`SELECT * FROM roles WHERE id = ?`, [id]);
  if (!r) return null;
  const count = await executeQuerySingle<{ n: number }>(
    `SELECT COUNT(*) AS n FROM user_roles WHERE role_id = ?`,
    [id]
  );
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    description: r.description,
    isSystem: Boolean(r.is_system),
    permissionNames: await loadRolePermissions(r.id),
    scopes: await loadRoleScopes(r.id),
    timeWindows: await loadRoleTimeWindowRows([r.id]),
    userCount: Number(count?.n || 0),
  };
}

export async function createRole(data: {
  code: string;
  name: string;
  description?: string;
  permissionNames?: string[];
}): Promise<RoleRow> {
  const id = uuidv4();
  const code = data.code.trim().toLowerCase().replace(/\s+/g, '_');
  await executeQuery(
    `INSERT INTO roles (id, code, name, description, is_system) VALUES (?, ?, ?, ?, FALSE)`,
    [id, code, data.name, data.description || null]
  );
  if (data.permissionNames?.length) {
    await setRolePermissions(id, data.permissionNames);
  }
  const role = await getRoleById(id);
  if (!role) throw new Error('Failed to create role');
  return role;
}

export async function updateRole(
  id: string,
  data: Partial<{
    name: string;
    description: string;
    permissionNames: string[];
    scopes: Array<{
      entityType: string;
      scopeMode: 'all' | 'include' | 'include_subtree';
      entityId?: string | null;
      pageResource?: string | null;
    }>;
    timeWindows: Array<{
      resource: string;
      createBackdateDays?: number | null;
      updateMaxAgeDays?: number | null;
      viewHistoryDays?: number | null;
    }>;
  }>
): Promise<RoleRow> {
  const existing = await getRoleById(id);
  if (!existing) throw new Error('Role not found');

  if (data.name !== undefined || data.description !== undefined) {
    await executeQuery(`UPDATE roles SET name = ?, description = ? WHERE id = ?`, [
      data.name !== undefined ? data.name : existing.name,
      data.description !== undefined ? data.description : existing.description,
      id,
    ]);
  }
  if (data.permissionNames) {
    await setRolePermissions(id, data.permissionNames);
    // Invalidate all users with this role
    const users = await executeQuery<{ user_id: string }>(
      `SELECT user_id FROM user_roles WHERE role_id = ?`,
      [id]
    );
    for (const u of users) invalidateEffectiveAccess(u.user_id);
  }
  if (data.timeWindows) {
    await replaceRoleTimeWindows(id, data.timeWindows as any);
    const users = await executeQuery<{ user_id: string }>(
      `SELECT user_id FROM user_roles WHERE role_id = ?`,
      [id]
    );
    for (const u of users) invalidateEffectiveAccess(u.user_id);
  }
  if (data.scopes) {
    await executeQuery(`DELETE FROM role_entity_scopes WHERE role_id = ?`, [id]);
    for (const sc of data.scopes) {
      await executeQuery(
        `INSERT INTO role_entity_scopes (id, role_id, entity_type, scope_mode, entity_id, page_resource)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          uuidv4(),
          id,
          sc.entityType,
          sc.scopeMode,
          sc.entityId || null,
          sc.pageResource || null,
        ]
      );
    }
  }
  const role = await getRoleById(id);
  if (!role) throw new Error('Role not found');
  return role;
}

async function setRolePermissions(roleId: string, names: string[]): Promise<void> {
  await executeQuery(`DELETE FROM role_permissions WHERE role_id = ?`, [roleId]);
  for (const name of names) {
    const perm = await executeQuerySingle<{ id: string }>(
      `SELECT id FROM permissions WHERE name = ?`,
      [name]
    );
    if (perm) {
      await executeQuery(
        `INSERT IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)`,
        [roleId, perm.id]
      );
    }
  }
}

export async function deleteRole(id: string): Promise<void> {
  const role = await getRoleById(id);
  if (!role) throw new Error('Role not found');
  if (role.isSystem) throw new Error('Cannot delete system role');
  const users = await executeQuery<{ user_id: string }>(
    `SELECT user_id FROM user_roles WHERE role_id = ?`,
    [id]
  );
  await executeQuery(`DELETE FROM roles WHERE id = ?`, [id]);
  for (const u of users) invalidateEffectiveAccess(u.user_id);
}

/** Copy role default scopes onto a user (copy-on-assign). Skips entity types the user already has. */
export async function copyRoleScopesToUser(userId: string, roleId: string): Promise<void> {
  const roleScopes = await loadRoleScopes(roleId);
  for (const sc of roleScopes) {
    const existing = await executeQuerySingle<{ n: number }>(
      `SELECT COUNT(*) AS n FROM user_entity_scopes
       WHERE user_id = ? AND entity_type = ? AND page_resource IS NULL`,
      [userId, sc.entityType]
    );
    if (existing && Number(existing.n) > 0) continue;
    await executeQuery(
      `INSERT INTO user_entity_scopes (id, user_id, entity_type, scope_mode, entity_id, page_resource)
       VALUES (?, ?, ?, ?, ?, NULL)`,
      [uuidv4(), userId, sc.entityType, sc.scopeMode, sc.entityId]
    );
  }
}

export async function setUserRoles(
  userId: string,
  roleIds: string[],
  grantedBy?: string | null,
  opts?: { copyScopes?: boolean }
): Promise<void> {
  await executeQuery(`DELETE FROM user_roles WHERE user_id = ?`, [userId]);
  for (const roleId of roleIds) {
    await executeQuery(
      `INSERT INTO user_roles (user_id, role_id, granted_by) VALUES (?, ?, ?)`,
      [userId, roleId, grantedBy || null]
    );
    if (opts?.copyScopes !== false) {
      await copyRoleScopesToUser(userId, roleId);
      await copyRoleTimeWindowsOntoUser(userId, roleId);
    }
  }
  invalidateEffectiveAccess(userId);
}

export async function getUserAccess(userId: string) {
  const roles = await executeQuery<{ id: string; code: string; name: string }>(
    `SELECT r.id, r.code, r.name FROM roles r
     INNER JOIN user_roles ur ON ur.role_id = r.id
     WHERE ur.user_id = ?
     ORDER BY r.name`,
    [userId]
  );
  const directPermissions = await executeQuery<{ name: string }>(
    `SELECT p.name FROM permissions p
     INNER JOIN user_permissions up ON up.permission_id = p.id
     WHERE up.user_id = ?
     ORDER BY p.name`,
    [userId]
  );
  const scopes = await executeQuery<{
    id: string;
    entity_type: string;
    scope_mode: string;
    entity_id: string | null;
    page_resource: string | null;
  }>(
    `SELECT id, entity_type, scope_mode, entity_id, page_resource
     FROM user_entity_scopes WHERE user_id = ?`,
    [userId]
  );
  const timeWindows = await loadUserTimeWindowRows(userId);
  return {
    roles,
    directPermissionNames: directPermissions.map((p) => p.name),
    scopes: scopes.map((s) => ({
      id: s.id,
      entityType: s.entity_type,
      scopeMode: s.scope_mode,
      entityId: s.entity_id,
      pageResource: s.page_resource,
    })),
    timeWindows,
  };
}

export async function setUserAccess(
  userId: string,
  data: {
    roleIds?: string[];
    directPermissionNames?: string[];
    scopes?: Array<{
      entityType: string;
      scopeMode: 'all' | 'include' | 'include_subtree';
      entityId?: string | null;
      pageResource?: string | null;
    }>;
    timeWindows?: Array<{
      resource: string;
      createBackdateDays?: number | null;
      updateMaxAgeDays?: number | null;
      viewHistoryDays?: number | null;
    }>;
  },
  grantedBy?: string | null
): Promise<ReturnType<typeof getUserAccess>> {
  if (data.roleIds) {
    await setUserRoles(userId, data.roleIds, grantedBy, { copyScopes: true });
  }
  if (data.directPermissionNames) {
    await executeQuery(`DELETE FROM user_permissions WHERE user_id = ?`, [userId]);
    for (const name of data.directPermissionNames) {
      const perm = await executeQuerySingle<{ id: string }>(
        `SELECT id FROM permissions WHERE name = ?`,
        [name]
      );
      if (perm) {
        await executeQuery(
          `INSERT INTO user_permissions (user_id, permission_id, granted_by) VALUES (?, ?, ?)`,
          [userId, perm.id, grantedBy || null]
        );
      }
    }
  }
  if (data.scopes) {
    await executeQuery(`DELETE FROM user_entity_scopes WHERE user_id = ?`, [userId]);
    for (const sc of data.scopes) {
      await executeQuery(
        `INSERT INTO user_entity_scopes (id, user_id, entity_type, scope_mode, entity_id, page_resource)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          uuidv4(),
          userId,
          sc.entityType,
          sc.scopeMode,
          sc.entityId || null,
          sc.pageResource || null,
        ]
      );
    }
  }
  if (data.timeWindows) {
    await replaceUserTimeWindows(userId, data.timeWindows as any);
  }
  invalidateEffectiveAccess(userId);
  return getUserAccess(userId);
}

/** Clone roles + direct perms + scopes + time windows from one user onto another. */
export async function cloneUserAccess(
  fromUserId: string,
  toUserId: string,
  grantedBy?: string | null
): Promise<ReturnType<typeof getUserAccess>> {
  const src = await getUserAccess(fromUserId);
  return setUserAccess(
    toUserId,
    {
      roleIds: src.roles.map((r) => r.id),
      directPermissionNames: src.directPermissionNames,
      scopes: src.scopes.map((s) => ({
        entityType: s.entityType,
        scopeMode: s.scopeMode as 'all' | 'include' | 'include_subtree',
        entityId: s.entityId,
        pageResource: s.pageResource,
      })),
      timeWindows: src.timeWindows,
    },
    grantedBy
  );
}
