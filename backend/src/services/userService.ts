import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { v4 as uuidv4 } from 'uuid';
import { executeQuery, executeQuerySingle } from '../database/connection';
import { User, UserSession, JwtPayload } from '../types';
import {
  loadEffectiveAccess,
  invalidateEffectiveAccess,
  permissionNamesArray,
} from './effectiveAccessService';
import { setUserRoles } from './roleService';

function mapUser(
  row: any,
  permissions: string[] = [],
  extras?: { isAdmin?: boolean; roleCodes?: string[]; timeWindows?: User['timeWindows'] }
): User {
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    firstName: row.first_name,
    lastName: row.last_name,
    role: row.role || 'user',
    permissions,
    isAdmin: extras?.isAdmin,
    roleCodes: extras?.roleCodes,
    timeWindows: extras?.timeWindows,
    isActive: Boolean(row.is_active),
    department: row.department,
    phoneNumber: row.phone_number,
    avatar: row.avatar,
    lastLogin: row.last_login,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Effective permissions = roles ∪ direct (via loadEffectiveAccess). */
export async function getUserPermissions(userId: string): Promise<string[]> {
  const access = await loadEffectiveAccess(userId);
  if (!access) return [];
  return permissionNamesArray(access);
}

export async function getUserById(id: string): Promise<User | null> {
  const row = await executeQuerySingle<any>('SELECT * FROM users WHERE id = ?', [id]);
  if (!row) return null;
  const access = await loadEffectiveAccess(id);
  const permissions = access ? permissionNamesArray(access) : [];
  return mapUser(row, permissions, {
    isAdmin: access?.isAdmin,
    roleCodes: access?.roleCodes,
    timeWindows: access?.timeWindows,
  });
}

export async function listUsers(): Promise<User[]> {
  const rows = await executeQuery<any>(`SELECT * FROM users ORDER BY username ASC`);
  const users: User[] = [];
  for (const row of rows) {
    const access = await loadEffectiveAccess(row.id);
    const permissions = access ? permissionNamesArray(access) : [];
    users.push(
      mapUser(row, permissions, {
        isAdmin: access?.isAdmin,
        roleCodes: access?.roleCodes,
        timeWindows: access?.timeWindows,
      })
    );
  }
  return users;
}

export async function authenticateUser(
  username: string,
  password: string
): Promise<UserSession | null> {
  const row = await executeQuerySingle<any>(
    `SELECT * FROM users WHERE (username = ? OR email = ?) AND is_active = TRUE`,
    [username, username]
  );
  if (!row) return null;

  const ok = await bcrypt.compare(password, row.password_hash);
  if (!ok) return null;

  await executeQuery(`UPDATE users SET last_login = CURRENT_TIMESTAMP WHERE id = ?`, [row.id]);

  // Fresh load after login (bypass cache).
  invalidateEffectiveAccess(row.id);
  const access = await loadEffectiveAccess(row.id, { bypassCache: true });
  const permissions = access ? permissionNamesArray(access) : [];
  const user = mapUser(row, permissions, {
    isAdmin: access?.isAdmin,
    roleCodes: access?.roleCodes,
    timeWindows: access?.timeWindows,
  });

  // Identity-only JWT — do not embed permissions/role for authz.
  const payload: JwtPayload = {
    userId: user.id,
    username: user.username,
  };

  const secret = process.env.JWT_SECRET || 'ledgerline-dev-jwt-secret-change-in-prod';
  const expiresIn = process.env.JWT_EXPIRES_IN || '24h';
  const token = jwt.sign(payload, secret, { expiresIn } as jwt.SignOptions);

  return { token, user };
}

export async function createUser(data: {
  username: string;
  email: string;
  password: string;
  firstName?: string;
  lastName?: string;
  role?: string;
  department?: string;
  phoneNumber?: string;
  permissionNames?: string[];
  roleIds?: string[];
}): Promise<User> {
  const id = uuidv4();
  const passwordHash = await bcrypt.hash(data.password, 12);
  await executeQuery(
    `INSERT INTO users (id, username, email, password_hash, first_name, last_name, role, department, phone_number, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, TRUE)`,
    [
      id,
      data.username,
      data.email,
      passwordHash,
      data.firstName || null,
      data.lastName || null,
      data.role || 'user',
      data.department || null,
      data.phoneNumber || null,
    ]
  );

  if (data.permissionNames?.length) {
    for (const name of data.permissionNames) {
      const perm = await executeQuerySingle<{ id: string }>(
        `SELECT id FROM permissions WHERE name = ?`,
        [name]
      );
      if (perm) {
        await executeQuery(
          `INSERT IGNORE INTO user_permissions (user_id, permission_id) VALUES (?, ?)`,
          [id, perm.id]
        );
      }
    }
  }

  if (data.roleIds?.length) {
    await setUserRoles(id, data.roleIds, id, { copyScopes: true });
  }

  invalidateEffectiveAccess(id);
  const user = await getUserById(id);
  if (!user) throw new Error('Failed to create user');
  return user;
}

export async function updateUser(
  id: string,
  data: Partial<{
    email: string;
    firstName: string;
    lastName: string;
    role: string;
    department: string;
    phoneNumber: string;
    isActive: boolean;
    password: string;
    permissionNames: string[];
    roleIds: string[];
  }>
): Promise<User> {
  const fields: string[] = [];
  const params: any[] = [];

  if (data.email !== undefined) {
    fields.push('email = ?');
    params.push(data.email);
  }
  if (data.firstName !== undefined) {
    fields.push('first_name = ?');
    params.push(data.firstName);
  }
  if (data.lastName !== undefined) {
    fields.push('last_name = ?');
    params.push(data.lastName);
  }
  if (data.role !== undefined) {
    fields.push('role = ?');
    params.push(data.role);
  }
  if (data.department !== undefined) {
    fields.push('department = ?');
    params.push(data.department);
  }
  if (data.phoneNumber !== undefined) {
    fields.push('phone_number = ?');
    params.push(data.phoneNumber);
  }
  if (data.isActive !== undefined) {
    fields.push('is_active = ?');
    params.push(data.isActive);
  }
  if (data.password) {
    fields.push('password_hash = ?');
    params.push(await bcrypt.hash(data.password, 12));
  }

  if (fields.length) {
    params.push(id);
    await executeQuery(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`, params);
  }

  if (data.permissionNames) {
    await executeQuery(`DELETE FROM user_permissions WHERE user_id = ?`, [id]);
    for (const name of data.permissionNames) {
      const perm = await executeQuerySingle<{ id: string }>(
        `SELECT id FROM permissions WHERE name = ?`,
        [name]
      );
      if (perm) {
        await executeQuery(
          `INSERT INTO user_permissions (user_id, permission_id) VALUES (?, ?)`,
          [id, perm.id]
        );
      }
    }
  }

  if (data.roleIds) {
    await setUserRoles(id, data.roleIds, id, { copyScopes: true });
  }

  invalidateEffectiveAccess(id);
  const user = await getUserById(id);
  if (!user) throw new Error('User not found');
  return user;
}

export async function listPermissions() {
  return executeQuery(
    `SELECT id, name, description, resource, action, created_at AS createdAt
     FROM permissions ORDER BY resource, action`
  );
}
