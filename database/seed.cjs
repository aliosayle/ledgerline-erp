/**
 * Seed Ledgerline ERP (run after schema.sql).
 * Usage: node database/seed.cjs
 */
const path = require('path');
const { createRequire } = require('module');
const { randomUUID } = require('crypto');

const backendRequire = createRequire(path.join(__dirname, '..', 'backend', 'package.json'));
const bcrypt = backendRequire('bcryptjs');
const mysql = backendRequire('mysql2/promise');
const dotenv = backendRequire('dotenv');

dotenv.config({ path: path.join(__dirname, '..', 'backend', '.env') });

const config = {
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD !== undefined ? process.env.DB_PASSWORD : 'goldfish',
  database: process.env.DB_NAME || 'ledgerline_erp',
  multipleStatements: true,
};

const PERMS = [
  ['admin:all', 'Full administrative access', 'admin', 'all'],
  ['users:read', 'View users', 'users', 'read'],
  ['users:write', 'Manage users', 'users', 'write'],
  ['permissions:read', 'View permissions', 'permissions', 'read'],
  ['permissions:write', 'Manage permissions', 'permissions', 'write'],
  ['audit:read', 'View audit logs', 'audit', 'read'],
  ['currencies:read', 'View currencies', 'currencies', 'read'],
  ['currencies:write', 'Manage currencies', 'currencies', 'write'],
  ['accounts:read', 'View chart of accounts', 'accounts', 'read'],
  ['accounts:write', 'Manage chart of accounts', 'accounts', 'write'],
];

async function main() {
  const conn = await mysql.createConnection(config);
  console.log('Connected to', config.database);

  const adminId = randomUUID();
  const passwordHash = await bcrypt.hash('admin123', 12);

  await conn.execute('DELETE FROM user_permissions');
  await conn.execute('DELETE FROM audit_logs');
  await conn.execute('DELETE FROM accounts');
  await conn.execute('DELETE FROM currencies');
  await conn.execute('DELETE FROM permissions');
  await conn.execute('DELETE FROM users');

  await conn.execute(
    `INSERT INTO users (id, username, email, password_hash, first_name, last_name, role, is_active, department)
     VALUES (?, ?, ?, ?, ?, ?, 'admin', TRUE, 'IT')`,
    [adminId, 'admin', 'admin@ledgerline.local', passwordHash, 'Ali', 'Admin']
  );

  const permIds = {};
  for (const [name, description, resource, action] of PERMS) {
    const id = randomUUID();
    permIds[name] = id;
    await conn.execute(
      `INSERT INTO permissions (id, name, description, resource, action) VALUES (?, ?, ?, ?, ?)`,
      [id, name, description, resource, action]
    );
  }

  for (const name of Object.keys(permIds)) {
    await conn.execute(
      `INSERT INTO user_permissions (user_id, permission_id, granted_by) VALUES (?, ?, ?)`,
      [adminId, permIds[name], adminId]
    );
  }

  const usd = randomUUID();
  const eur = randomUUID();
  const cdf = randomUUID();
  const aed = randomUUID();
  await conn.execute(
    `INSERT INTO currencies (id, code, name, symbol, decimal_places, is_base, is_active, exchange_rate, notes) VALUES
     (?, 'USD', 'US Dollar', '$', 2, TRUE, TRUE, 1, 'Base currency'),
     (?, 'EUR', 'Euro', '€', 2, FALSE, TRUE, 0.92, NULL),
     (?, 'CDF', 'Congolese Franc', 'FC', 0, FALSE, TRUE, 2850, NULL),
     (?, 'AED', 'UAE Dirham', 'د.إ', 2, FALSE, TRUE, 3.67, NULL)`,
    [usd, eur, cdf, aed]
  );

  const cash = randomUUID();
  const bank = randomUUID();
  const ar = randomUUID();
  const ap = randomUUID();
  const equity = randomUUID();
  const sales = randomUUID();
  const cogs = randomUUID();
  const opex = randomUUID();

  const accounts = [
    [cash, '1000', 'Cash', 'asset', null, usd, 10],
    [bank, '1100', 'Bank Accounts', 'asset', null, usd, 20],
    [ar, '1200', 'Accounts Receivable', 'asset', null, usd, 30],
    [ap, '2000', 'Accounts Payable', 'liability', null, usd, 40],
    [equity, '3000', 'Owner Equity', 'equity', null, usd, 50],
    [sales, '4000', 'Sales Revenue', 'revenue', null, usd, 60],
    [cogs, '5000', 'Cost of Goods Sold', 'expense', null, usd, 70],
    [opex, '6000', 'Operating Expenses', 'expense', null, usd, 80],
    [randomUUID(), '1101', 'Operating Bank — USD', 'asset', bank, usd, 21],
    [randomUUID(), '1102', 'Operating Bank — EUR', 'asset', bank, eur, 22],
    [randomUUID(), '6001', 'Salaries & Wages', 'expense', opex, usd, 81],
    [randomUUID(), '6002', 'Office Rent', 'expense', opex, usd, 82],
  ];

  for (const [id, code, name, type, parentId, currencyId, sort] of accounts) {
    await conn.execute(
      `INSERT INTO accounts (id, code, name, account_type, parent_id, currency_id, is_active, sort_order, description)
       VALUES (?, ?, ?, ?, ?, ?, TRUE, ?, ?)`,
      [id, code, name, type, parentId, currencyId, sort, `${name} (seed)`]
    );
  }

  await conn.execute(
    `INSERT INTO audit_logs (id, user_id, username, action, action_category, entity_type, entity_reference, page, status)
     VALUES (?, ?, 'admin', 'seed', 'system', 'database', 'initial-seed', 'seed.cjs', 'success')`,
    [randomUUID(), adminId]
  );

  await conn.end();
  console.log('Seed complete.');
  console.log('Login: admin / admin123');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
