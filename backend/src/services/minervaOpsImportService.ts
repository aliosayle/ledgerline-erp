import { executeQuery, executeQuerySingle } from '../database/connection';

/** Minerva INVOICE.FTYPE → ATLAS document family + code. */
export const FTYPE_MAP: {
  ftype: number;
  atlasDocType: string;
  family: 'sales' | 'purchase' | 'skip';
  label: string;
}[] = [
  { ftype: 1, atlasDocType: 'sales_invoice', family: 'sales', label: 'Sales Invoice' },
  { ftype: 2, atlasDocType: 'sales_return', family: 'sales', label: 'Return Sale' },
  { ftype: 3, atlasDocType: 'purchase_invoice', family: 'purchase', label: 'Purchase Invoice' },
  { ftype: 4, atlasDocType: 'purchase_return', family: 'purchase', label: 'Return Purchase' },
  { ftype: 12, atlasDocType: 'sales_order', family: 'sales', label: 'Sales Order' },
  { ftype: 13, atlasDocType: 'purchase_order', family: 'purchase', label: 'Purchase Order' },
  // 14/15 inventory adjust — handled via journals/atype; 22 deferred
];

/** Minerva SACCOUNT.ATYPE → ATLAS voucher/journal doc_type. */
export const ATYPE_MAP: {
  atype: number;
  atlasDocType: string;
  family: 'voucher' | 'journal' | 'sales' | 'purchase' | 'skip';
  label: string;
}[] = [
  { atype: 1, atlasDocType: 'sales_invoice', family: 'sales', label: 'Sales invoice' },
  { atype: 2, atlasDocType: 'sales_return', family: 'sales', label: 'Return sale' },
  { atype: 3, atlasDocType: 'purchase_invoice', family: 'purchase', label: 'Purchase invoice' },
  { atype: 4, atlasDocType: 'purchase_return', family: 'purchase', label: 'Return purchase' },
  { atype: 5, atlasDocType: 'receipt', family: 'voucher', label: 'Receipt' },
  { atype: 6, atlasDocType: 'receipt_cheque', family: 'voucher', label: 'Receipt check' },
  { atype: 7, atlasDocType: 'credit_note', family: 'voucher', label: 'Credit note' },
  { atype: 8, atlasDocType: 'payment', family: 'voucher', label: 'Payment' },
  { atype: 9, atlasDocType: 'payment_cheque', family: 'voucher', label: 'Pay check' },
  { atype: 10, atlasDocType: 'debit_note', family: 'voucher', label: 'Debit note' },
  { atype: 11, atlasDocType: 'journal_entry', family: 'journal', label: 'Journal' },
  { atype: 14, atlasDocType: 'opening_entry', family: 'journal', label: 'Opening / adjustment' },
  { atype: 15, atlasDocType: 'opening_entry', family: 'journal', label: 'AI voucher' },
];

async function ensureColumn(table: string, column: string, ddl: string) {
  const row = await executeQuerySingle<{ c: number }>(
    `SELECT COUNT(*) AS c FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, column]
  );
  if (!Number(row?.c)) {
    await executeQuery(`ALTER TABLE \`${table}\` ADD COLUMN ${ddl}`);
  }
}

let ensured = false;

export async function ensureMinervaOpsImportSchema() {
  if (ensured) return;

  await executeQuery(`
    CREATE TABLE IF NOT EXISTS minerva_ftype_map (
      ftype SMALLINT PRIMARY KEY,
      atlas_doc_type VARCHAR(32) NOT NULL,
      family VARCHAR(16) NOT NULL,
      label VARCHAR(64) NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await executeQuery(`
    CREATE TABLE IF NOT EXISTS minerva_atype_map (
      atype SMALLINT PRIMARY KEY,
      atlas_doc_type VARCHAR(32) NOT NULL,
      family VARCHAR(16) NOT NULL,
      label VARCHAR(64) NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  for (const row of FTYPE_MAP) {
    await executeQuery(
      `INSERT INTO minerva_ftype_map (ftype, atlas_doc_type, family, label) VALUES (?,?,?,?)
       ON DUPLICATE KEY UPDATE atlas_doc_type=VALUES(atlas_doc_type), family=VALUES(family), label=VALUES(label)`,
      [row.ftype, row.atlasDocType, row.family, row.label]
    );
  }
  for (const row of ATYPE_MAP) {
    await executeQuery(
      `INSERT INTO minerva_atype_map (atype, atlas_doc_type, family, label) VALUES (?,?,?,?)
       ON DUPLICATE KEY UPDATE atlas_doc_type=VALUES(atlas_doc_type), family=VALUES(family), label=VALUES(label)`,
      [row.atype, row.atlasDocType, row.family, row.label]
    );
  }

  // Source linkage on document tables (idempotent import keys)
  await ensureColumn('sales_orders', 'source_id', 'source_id VARCHAR(64) NULL');
  await ensureColumn('sales_orders', 'source_ftype', 'source_ftype SMALLINT NULL');
  await ensureColumn('sales_order_lines', 'source_id', 'source_id VARCHAR(64) NULL');

  await ensureColumn('purchase_orders', 'source_id', 'source_id VARCHAR(64) NULL');
  await ensureColumn('purchase_orders', 'source_ftype', 'source_ftype SMALLINT NULL');
  await ensureColumn('purchase_order_lines', 'source_id', 'source_id VARCHAR(64) NULL');

  await ensureColumn('vouchers', 'source_id', 'source_id VARCHAR(64) NULL');
  await ensureColumn('vouchers', 'source_atype', 'source_atype SMALLINT NULL');

  await ensureColumn('gl_journals', 'source_id', 'source_id VARCHAR(64) NULL');
  await ensureColumn('gl_journals', 'source_atype', 'source_atype SMALLINT NULL');

  // Unique indexes (ignore if already present)
  for (const [table, name, col] of [
    ['sales_orders', 'uq_so_source', 'source_id'],
    ['purchase_orders', 'uq_po_source', 'source_id'],
    ['vouchers', 'uq_v_source', 'source_id'],
    ['gl_journals', 'uq_gj_source', 'source_id'],
  ] as const) {
    const exists = await executeQuerySingle<{ c: number }>(
      `SELECT COUNT(*) AS c FROM information_schema.STATISTICS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?`,
      [table, name]
    );
    if (!Number(exists?.c)) {
      try {
        await executeQuery(`CREATE UNIQUE INDEX \`${name}\` ON \`${table}\` (${col})`);
      } catch {
        /* ignore */
      }
    }
  }

  ensured = true;
}
