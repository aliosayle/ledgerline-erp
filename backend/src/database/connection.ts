import * as mysql from 'mysql2/promise';
import fs from 'fs';
import path from 'path';
import * as dotenv from 'dotenv';

(function loadBackendEnv() {
  const candidates = [
    path.join(__dirname, '..', '.env'),
    path.join(__dirname, '..', '..', '.env'),
  ];
  for (const envPath of candidates) {
    if (fs.existsSync(envPath)) {
      dotenv.config({ path: envPath });
      return;
    }
  }
})();

function resolveDbPassword(): string {
  if (process.env.DB_PASSWORD !== undefined) return process.env.DB_PASSWORD;
  return 'goldfish';
}

const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT || '3306', 10),
  user: process.env.DB_USER || 'root',
  password: resolveDbPassword(),
  database: process.env.DB_NAME || 'ledgerline_erp',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  charset: 'utf8mb4',
  dateStrings: true,
});

export async function testConnection(): Promise<void> {
  const connection = await pool.getConnection();
  await connection.execute('SELECT 1');
  connection.release();
  console.log('✅ Database connected:', process.env.DB_NAME || 'ledgerline_erp');
}

export async function executeQuery<T = any>(sql: string, params?: any[]): Promise<T[]> {
  const [rows] = await pool.execute(sql, params ?? []);
  return (Array.isArray(rows) ? rows : [rows]) as T[];
}

export async function executeQuerySingle<T = any>(
  sql: string,
  params: any[] = []
): Promise<T | null> {
  const results = await executeQuery<T>(sql, params);
  return results[0] ?? null;
}

export { pool };
export default pool;
