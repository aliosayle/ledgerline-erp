import { v4 as uuidv4 } from 'uuid';
import { executeQuery } from '../database/connection';

export async function writeAuditLog(entry: {
  userId?: string | null;
  username?: string | null;
  action: string;
  actionCategory?: string;
  entityType?: string;
  entityId?: string;
  entityReference?: string;
  page?: string;
  route?: string;
  previousValue?: unknown;
  newValue?: unknown;
  ipAddress?: string;
  userAgent?: string;
  status?: string;
}) {
  await executeQuery(
    `INSERT INTO audit_logs
      (id, user_id, username, action, action_category, entity_type, entity_id, entity_reference,
       page, route, previous_value, new_value, ip_address, user_agent, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      uuidv4(),
      entry.userId || null,
      entry.username || null,
      entry.action,
      entry.actionCategory || null,
      entry.entityType || null,
      entry.entityId || null,
      entry.entityReference || null,
      entry.page || null,
      entry.route || null,
      entry.previousValue != null ? JSON.stringify(entry.previousValue) : null,
      entry.newValue != null ? JSON.stringify(entry.newValue) : null,
      entry.ipAddress || null,
      entry.userAgent || null,
      entry.status || 'success',
    ]
  );
}

export async function listAuditLogs(limit = 200) {
  return executeQuery(
    `SELECT id, user_id AS userId, username, action, action_category AS actionCategory,
            entity_type AS entityType, entity_id AS entityId, entity_reference AS entityReference,
            page, route, status, created_at AS createdAt
     FROM audit_logs
     ORDER BY created_at DESC
     LIMIT ?`,
    [limit]
  );
}
