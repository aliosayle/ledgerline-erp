import { v4 as uuidv4 } from 'uuid';
import { executeQuery, executeQuerySingle } from '../database/connection';
import { PERMISSION_SEED, SYSTEM_ROLE_SEEDS } from './permissionCatalog';
import { invalidateEffectiveAccess } from './effectiveAccessService';
import {
  EXAMPLE_ACCOUNTS_WINDOWS,
  EXAMPLE_STOCK_WINDOWS,
  seedRoleTimeWindowIfEmpty,
} from './timeWindowService';

let ensured = false;

export async function ensureRbacSchema(): Promise<void> {
  if (ensured) return;

  await executeQuery(`
    CREATE TABLE IF NOT EXISTS roles (
      id CHAR(36) PRIMARY KEY,
      code VARCHAR(64) NOT NULL UNIQUE,
      name VARCHAR(120) NOT NULL,
      description TEXT NULL,
      is_system BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await executeQuery(`
    CREATE TABLE IF NOT EXISTS role_permissions (
      role_id CHAR(36) NOT NULL,
      permission_id CHAR(36) NOT NULL,
      PRIMARY KEY (role_id, permission_id),
      FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE,
      FOREIGN KEY (permission_id) REFERENCES permissions(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await executeQuery(`
    CREATE TABLE IF NOT EXISTS user_roles (
      user_id CHAR(36) NOT NULL,
      role_id CHAR(36) NOT NULL,
      granted_by CHAR(36) NULL,
      granted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (user_id, role_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE,
      FOREIGN KEY (granted_by) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await executeQuery(`
    CREATE TABLE IF NOT EXISTS user_entity_scopes (
      id CHAR(36) PRIMARY KEY,
      user_id CHAR(36) NOT NULL,
      entity_type VARCHAR(32) NOT NULL,
      scope_mode ENUM('all','include','include_subtree') NOT NULL,
      entity_id CHAR(36) NULL,
      page_resource VARCHAR(64) NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_scope (user_id, entity_type, scope_mode, entity_id, page_resource),
      KEY idx_scope_user_type (user_id, entity_type),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await executeQuery(`
    CREATE TABLE IF NOT EXISTS role_entity_scopes (
      id CHAR(36) PRIMARY KEY,
      role_id CHAR(36) NOT NULL,
      entity_type VARCHAR(32) NOT NULL,
      scope_mode ENUM('all','include','include_subtree') NOT NULL,
      entity_id CHAR(36) NULL,
      page_resource VARCHAR(64) NULL,
      FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE,
      KEY idx_role_scope_type (role_id, entity_type)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await executeQuery(`
    CREATE TABLE IF NOT EXISTS user_time_windows (
      id CHAR(36) PRIMARY KEY,
      user_id CHAR(36) NOT NULL,
      resource VARCHAR(64) NOT NULL,
      create_backdate_days INT NULL,
      update_max_age_days INT NULL,
      view_history_days INT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_user_tw (user_id, resource),
      KEY idx_user_tw_user (user_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await executeQuery(`
    CREATE TABLE IF NOT EXISTS role_time_windows (
      id CHAR(36) PRIMARY KEY,
      role_id CHAR(36) NOT NULL,
      resource VARCHAR(64) NOT NULL,
      create_backdate_days INT NULL,
      update_max_age_days INT NULL,
      view_history_days INT NULL,
      UNIQUE KEY uq_role_tw (role_id, resource),
      KEY idx_role_tw_role (role_id),
      FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await seedPermissionCatalog();
  await seedSystemRoles();
  await seedRoleTimeWindows();
  await backfillAdminRoleMembership();
  await backfillLegacyVerbAliases();

  ensured = true;
  invalidateEffectiveAccess();
}

/** Ali example defaults on restricted roles (idempotent per role+resource). */
async function seedRoleTimeWindows(): Promise<void> {
  const stockClerk = await executeQuerySingle<{ id: string }>(
    `SELECT id FROM roles WHERE code = 'stock_clerk' LIMIT 1`
  );
  if (stockClerk) {
    await seedRoleTimeWindowIfEmpty(stockClerk.id, 'stock', EXAMPLE_STOCK_WINDOWS);
  }
  const cashier = await executeQuerySingle<{ id: string }>(
    `SELECT id FROM roles WHERE code = 'cashier' LIMIT 1`
  );
  if (cashier) {
    await seedRoleTimeWindowIfEmpty(cashier.id, 'accounts', EXAMPLE_ACCOUNTS_WINDOWS);
  }
  const auditor = await executeQuerySingle<{ id: string }>(
    `SELECT id FROM roles WHERE code = 'auditor_readonly' LIMIT 1`
  );
  if (auditor) {
    await seedRoleTimeWindowIfEmpty(auditor.id, 'accounts', {
      createBackdateDays: 0,
      updateMaxAgeDays: 0,
      viewHistoryDays: 365,
    });
    await seedRoleTimeWindowIfEmpty(auditor.id, 'stock', {
      createBackdateDays: 0,
      updateMaxAgeDays: 0,
      viewHistoryDays: 365,
    });
  }
}

async function seedPermissionCatalog(): Promise<void> {
  for (const [name, description, resource, action] of PERMISSION_SEED) {
    const existing = await executeQuerySingle<{ id: string }>(
      `SELECT id FROM permissions WHERE name = ? LIMIT 1`,
      [name]
    );
    if (existing) continue;
    await executeQuery(
      `INSERT INTO permissions (id, name, description, resource, action) VALUES (?, ?, ?, ?, ?)`,
      [uuidv4(), name, description, resource, action]
    );
  }
}

async function ensurePermId(name: string): Promise<string | null> {
  const row = await executeQuerySingle<{ id: string }>(
    `SELECT id FROM permissions WHERE name = ? LIMIT 1`,
    [name]
  );
  return row?.id || null;
}

async function seedSystemRoles(): Promise<void> {
  for (const seed of SYSTEM_ROLE_SEEDS) {
    let role = await executeQuerySingle<{ id: string }>(
      `SELECT id FROM roles WHERE code = ? LIMIT 1`,
      [seed.code]
    );
    if (!role) {
      const id = uuidv4();
      await executeQuery(
        `INSERT INTO roles (id, code, name, description, is_system) VALUES (?, ?, ?, ?, TRUE)`,
        [id, seed.code, seed.name, seed.description]
      );
      role = { id };
    } else {
      await executeQuery(
        `UPDATE roles SET name = ?, description = ?, is_system = TRUE WHERE id = ?`,
        [seed.name, seed.description, role.id]
      );
    }

    for (const permName of seed.permissions) {
      const pid = await ensurePermId(permName);
      if (!pid) continue;
      await executeQuery(
        `INSERT IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)`,
        [role.id, pid]
      );
    }

    // Seed default role scopes only when role has none yet (idempotent).
    const existingScopes = await executeQuerySingle<{ n: number }>(
      `SELECT COUNT(*) AS n FROM role_entity_scopes WHERE role_id = ?`,
      [role.id]
    );
    if (!existingScopes || Number(existingScopes.n) === 0) {
      for (const sc of seed.scopes) {
        await executeQuery(
          `INSERT INTO role_entity_scopes (id, role_id, entity_type, scope_mode, entity_id, page_resource)
           VALUES (?, ?, ?, ?, ?, NULL)`,
          [uuidv4(), role.id, sc.entityType, sc.scopeMode, sc.entityId || null]
        );
      }
    }
  }
}

/** Existing admin users → user_roles.admin + keep admin:all. */
async function backfillAdminRoleMembership(): Promise<void> {
  const adminRole = await executeQuerySingle<{ id: string }>(
    `SELECT id FROM roles WHERE code = 'admin' LIMIT 1`
  );
  if (!adminRole) return;

  const admins = await executeQuery<{ id: string }>(
    `SELECT DISTINCT u.id
     FROM users u
     LEFT JOIN user_permissions up ON up.user_id = u.id
     LEFT JOIN permissions p ON p.id = up.permission_id
     WHERE u.role = 'admin' OR p.name = 'admin:all'`
  );

  for (const u of admins) {
    await executeQuery(
      `INSERT IGNORE INTO user_roles (user_id, role_id, granted_by) VALUES (?, ?, ?)`,
      [u.id, adminRole.id, u.id]
    );
    const adminPermId = await ensurePermId('admin:all');
    if (adminPermId) {
      await executeQuery(
        `INSERT IGNORE INTO user_permissions (user_id, permission_id, granted_by) VALUES (?, ?, ?)`,
        [u.id, adminPermId, u.id]
      );
    }
    // Ensure all-scope for admin if no scopes yet
    const scopeCount = await executeQuerySingle<{ n: number }>(
      `SELECT COUNT(*) AS n FROM user_entity_scopes WHERE user_id = ?`,
      [u.id]
    );
    if (!scopeCount || Number(scopeCount.n) === 0) {
      for (const entityType of ['account', 'stock_item', 'department']) {
        await executeQuery(
          `INSERT INTO user_entity_scopes (id, user_id, entity_type, scope_mode, entity_id, page_resource)
           VALUES (?, ?, ?, 'all', NULL, NULL)`,
          [uuidv4(), u.id, entityType]
        );
      }
    }
  }
}

/**
 * Users who already have legacy *:read / *:write also get matching new verbs
 * so API gates that start requiring view_list/create keep working.
 */
async function backfillLegacyVerbAliases(): Promise<void> {
  const legacy = await executeQuery<{ user_id: string; name: string; resource: string; action: string }>(
    `SELECT up.user_id, p.name, p.resource, p.action
     FROM user_permissions up
     INNER JOIN permissions p ON p.id = up.permission_id
     WHERE p.action IN ('read', 'write')`
  );

  const mapRead = ['view_list', 'view_detail'];
  const mapWrite = ['create', 'edit', 'post'];

  for (const row of legacy) {
    const verbs = row.action === 'read' ? mapRead : mapWrite;
    for (const v of verbs) {
      const name = `${row.resource}:${v}`;
      const pid = await ensurePermId(name);
      if (!pid) continue;
      await executeQuery(
        `INSERT IGNORE INTO user_permissions (user_id, permission_id) VALUES (?, ?)`,
        [row.user_id, pid]
      );
    }
  }
}
