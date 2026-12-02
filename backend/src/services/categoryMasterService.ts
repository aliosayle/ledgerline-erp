import { v4 as uuidv4 } from 'uuid';
import { executeQuery, executeQuerySingle } from '../database/connection';

export type CategoryKind = 'item' | 'account' | 'price';

const KINDS: CategoryKind[] = ['item', 'account', 'price'];

export function isCategoryKind(v: string): v is CategoryKind {
  return (KINDS as readonly string[]).includes(v);
}

export interface CategoryRow {
  id: string;
  code: string | null;
  name: string;
  kind: CategoryKind;
  notes: string | null;
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface SubcategoryRow {
  id: string;
  categoryId: string;
  categoryName?: string | null;
  categoryCode?: string | null;
  code: string | null;
  name: string;
  notes: string | null;
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
}

function mapCategory(row: any): CategoryRow {
  return {
    id: row.id,
    code: row.code || null,
    name: row.name,
    kind: row.kind as CategoryKind,
    notes: row.notes || null,
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapSubcategory(row: any): SubcategoryRow {
  return {
    id: row.id,
    categoryId: row.category_id,
    categoryName: row.category_name || null,
    categoryCode: row.category_code || null,
    code: row.code || null,
    name: row.name,
    notes: row.notes || null,
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function nzCode(raw: unknown): string | null {
  if (raw == null) return null;
  const s = String(raw).trim();
  return s || null;
}

let ensured = false;
let seeded = false;

export async function ensureCategoryMastersSchema() {
  if (ensured) {
    if (!seeded) await seedCategoriesFromExistingText();
    return;
  }

  await executeQuery(`
    CREATE TABLE IF NOT EXISTS categories (
      id CHAR(36) PRIMARY KEY,
      code VARCHAR(64) NULL,
      name VARCHAR(255) NOT NULL,
      kind ENUM('item', 'account', 'price') NOT NULL DEFAULT 'item',
      notes VARCHAR(500) NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_categories_kind_name (kind, name),
      KEY idx_categories_kind (kind),
      KEY idx_categories_active (is_active),
      KEY idx_categories_code (code)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await executeQuery(`
    CREATE TABLE IF NOT EXISTS subcategories (
      id CHAR(36) PRIMARY KEY,
      category_id CHAR(36) NOT NULL,
      code VARCHAR(64) NULL,
      name VARCHAR(255) NOT NULL,
      notes VARCHAR(500) NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_subcategories_parent_name (category_id, name),
      KEY idx_subcategories_category (category_id),
      KEY idx_subcategories_active (is_active),
      CONSTRAINT fk_subcategories_category
        FOREIGN KEY (category_id) REFERENCES categories(id)
        ON DELETE RESTRICT ON UPDATE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  ensured = true;
  await seedCategoriesFromExistingText();
  await repairStockCategoryForeignKeys();
}

/** Idempotent: insert missing masters from distinct free-text values already in use. */
async function seedCategoriesFromExistingText() {
  if (seeded) return;

  // Item categories from stock_items
  const itemCats = await executeQuery<{
    category_code: string | null;
    category_name: string;
  }>(
    `SELECT
       NULLIF(TRIM(MAX(category_code)), '') AS category_code,
       TRIM(category_name) AS category_name
     FROM stock_items
     WHERE category_name IS NOT NULL AND TRIM(category_name) <> ''
     GROUP BY TRIM(category_name)`
  ).catch(() => [] as any[]);

  for (const row of itemCats) {
    const name = String(row.category_name || '').trim();
    if (!name) continue;
    const code = nzCode(row.category_code);
    const existingByName = await executeQuerySingle<{ id: string }>(
      `SELECT id FROM categories WHERE kind = 'item' AND name = ? LIMIT 1`,
      [name]
    );
    if (existingByName) continue;
    // Do not re-seed a renamed category from leftover stock text when code already exists.
    if (code) {
      const existingByCode = await executeQuerySingle<{ id: string; name: string }>(
        `SELECT id, name FROM categories WHERE kind = 'item' AND code = ? LIMIT 1`,
        [code]
      );
      if (existingByCode) continue;
    }
    await executeQuery(
      `INSERT INTO categories (id, code, name, kind, is_active)
       VALUES (?, ?, ?, 'item', 1)`,
      [uuidv4(), code, name]
    );
  }

  // Item subcategories linked to parent category by name
  const pairs = await executeQuery<{
    category_name: string;
    subcat1: string | null;
    subcat1_name: string;
  }>(
    `SELECT
       TRIM(category_name) AS category_name,
       NULLIF(TRIM(MAX(subcat1)), '') AS subcat1,
       TRIM(subcat1_name) AS subcat1_name
     FROM stock_items
     WHERE category_name IS NOT NULL AND TRIM(category_name) <> ''
       AND subcat1_name IS NOT NULL AND TRIM(subcat1_name) <> ''
     GROUP BY TRIM(category_name), TRIM(subcat1_name)`
  ).catch(() => [] as any[]);

  for (const row of pairs) {
    const catName = String(row.category_name || '').trim();
    const subName = String(row.subcat1_name || '').trim();
    if (!catName || !subName) continue;
    let parent = await executeQuerySingle<{ id: string }>(
      `SELECT id FROM categories WHERE kind = 'item' AND name = ? LIMIT 1`,
      [catName]
    );
    if (!parent) {
      // Prefer parent matched by stock category_code (survives rename) over inserting a ghost.
      const byCodeRows = await executeQuery<{ category_code: string | null }>(
        `SELECT NULLIF(TRIM(category_code), '') AS category_code
         FROM stock_items
         WHERE TRIM(category_name) = ?
         LIMIT 1`,
        [catName]
      ).catch(() => [] as any[]);
      const parentCode = nzCode(byCodeRows[0]?.category_code);
      if (parentCode) {
        parent = await executeQuerySingle<{ id: string }>(
          `SELECT id FROM categories WHERE kind = 'item' AND code = ? ORDER BY updated_at DESC LIMIT 1`,
          [parentCode]
        );
      }
    }
    if (!parent) {
      // Skip inserting a new parent from stale text — repair / rename cascade owns linkage.
      continue;
    }
    const existing = await executeQuerySingle<{ id: string }>(
      `SELECT id FROM subcategories WHERE category_id = ? AND name = ? LIMIT 1`,
      [parent.id, subName]
    );
    if (existing) continue;
    await executeQuery(
      `INSERT INTO subcategories (id, category_id, code, name, is_active)
       VALUES (?, ?, ?, ?, 1)`,
      [uuidv4(), parent.id, nzCode(row.subcat1), subName]
    );
  }

  // Account categories
  const acctCats = await executeQuery<{ category: string }>(
    `SELECT TRIM(category) AS category
     FROM accounts
     WHERE category IS NOT NULL AND TRIM(category) <> ''
     GROUP BY TRIM(category)`
  ).catch(() => [] as any[]);

  for (const row of acctCats) {
    const name = String(row.category || '').trim();
    if (!name) continue;
    const existing = await executeQuerySingle<{ id: string }>(
      `SELECT id FROM categories WHERE kind = 'account' AND name = ? LIMIT 1`,
      [name]
    );
    if (existing) continue;
    await executeQuery(
      `INSERT INTO categories (id, code, name, kind, is_active) VALUES (?, ?, ?, 'account', 1)`,
      [uuidv4(), name, name]
    );
  }

  // Price categories (accounts + sales orders)
  const priceFromAcct = await executeQuery<{ price_category: string }>(
    `SELECT TRIM(price_category) AS price_category
     FROM accounts
     WHERE price_category IS NOT NULL AND TRIM(price_category) <> ''
     GROUP BY TRIM(price_category)`
  ).catch(() => [] as any[]);

  const priceFromSo = await executeQuery<{ price_category: string }>(
    `SELECT TRIM(price_category) AS price_category
     FROM sales_orders
     WHERE price_category IS NOT NULL AND TRIM(price_category) <> ''
     GROUP BY TRIM(price_category)`
  ).catch(() => [] as any[]);

  const priceNames = new Set<string>();
  for (const row of [...priceFromAcct, ...priceFromSo]) {
    const name = String(row.price_category || '').trim();
    if (name) priceNames.add(name);
  }
  for (const name of priceNames) {
    const existing = await executeQuerySingle<{ id: string }>(
      `SELECT id FROM categories WHERE kind = 'price' AND name = ? LIMIT 1`,
      [name]
    );
    if (existing) continue;
    await executeQuery(
      `INSERT INTO categories (id, code, name, kind, is_active) VALUES (?, ?, ?, 'price', 1)`,
      [uuidv4(), name, name]
    );
  }

  seeded = true;
}

export async function listCategories(opts?: { kind?: CategoryKind | null; activeOnly?: boolean }) {
  await ensureCategoryMastersSchema();
  const params: any[] = [];
  const parts: string[] = [];
  if (opts?.kind) {
    parts.push('kind = ?');
    params.push(opts.kind);
  }
  if (opts?.activeOnly) {
    parts.push('is_active = 1');
  }
  const where = parts.length ? `WHERE ${parts.join(' AND ')}` : '';
  const rows = await executeQuery(
    `SELECT * FROM categories ${where} ORDER BY kind ASC, name ASC`,
    params
  );
  return rows.map(mapCategory);
}

export async function getCategoryById(id: string) {
  await ensureCategoryMastersSchema();
  const row = await executeQuerySingle(`SELECT * FROM categories WHERE id = ? LIMIT 1`, [id]);
  return row ? mapCategory(row) : null;
}

export async function findCategoryByName(kind: CategoryKind, name: string) {
  await ensureCategoryMastersSchema();
  const n = String(name || '').trim();
  if (!n) return null;
  const row = await executeQuerySingle(
    `SELECT * FROM categories WHERE kind = ? AND name = ? LIMIT 1`,
    [kind, n]
  );
  return row ? mapCategory(row) : null;
}

export async function createCategory(data: any): Promise<CategoryRow> {
  await ensureCategoryMastersSchema();
  const name = String(data.name || data.code || '').trim();
  if (!name) throw Object.assign(new Error('Name is required'), { status: 400 });
  const kindRaw = String(data.kind || 'item').trim().toLowerCase();
  if (!isCategoryKind(kindRaw)) {
    throw Object.assign(new Error('Kind must be item, account, or price'), { status: 400 });
  }
  const id = uuidv4();
  const code = nzCode(data.code) || (kindRaw !== 'item' ? name : null);
  const notes = data.notes || null;
  const isActive = data.isActive !== false && data.isActive !== 0;
  try {
    await executeQuery(
      `INSERT INTO categories (id, code, name, kind, notes, is_active)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [id, code, name, kindRaw, notes, isActive]
    );
  } catch (err: any) {
    if (err?.code === 'ER_DUP_ENTRY' || err?.errno === 1062) {
      throw Object.assign(new Error('Category already exists for this kind'), { status: 400 });
    }
    throw err;
  }
  const row = await getCategoryById(id);
  if (!row) throw Object.assign(new Error('Create failed'), { status: 500 });
  return row;
}

export async function updateCategory(id: string, data: any): Promise<CategoryRow> {
  await ensureCategoryMastersSchema();
  const existing = await getCategoryById(id);
  if (!existing) throw Object.assign(new Error('Not found'), { status: 404 });

  const oldName = existing.name;
  const oldCode = existing.code;

  const name =
    data.name !== undefined ? String(data.name || '').trim() : existing.name;
  if (!name) throw Object.assign(new Error('Name is required'), { status: 400 });

  let kind = existing.kind;
  if (data.kind !== undefined) {
    const kindRaw = String(data.kind || '').trim().toLowerCase();
    if (!isCategoryKind(kindRaw)) {
      throw Object.assign(new Error('Kind must be item, account, or price'), { status: 400 });
    }
    kind = kindRaw;
  }

  const code = data.code !== undefined ? nzCode(data.code) : existing.code;
  const notes = data.notes !== undefined ? data.notes || null : existing.notes;
  const isActive =
    data.isActive !== undefined
      ? data.isActive !== false && data.isActive !== 0
      : existing.isActive;

  try {
    // In-place UPDATE only — never delete+recreate (keeps stable id for FKs).
    await executeQuery(
      `UPDATE categories
       SET code = ?, name = ?, kind = ?, notes = ?, is_active = ?
       WHERE id = ?`,
      [code, name, kind, notes, isActive, id]
    );
  } catch (err: any) {
    if (err?.code === 'ER_DUP_ENTRY' || err?.errno === 1062) {
      throw Object.assign(new Error('Category already exists for this kind'), { status: 400 });
    }
    throw err;
  }

  if (name !== oldName || code !== oldCode) {
    await cascadeCategoryLabelChange(existing.kind, id, {
      oldName,
      oldCode,
      name,
      code,
    });
  }

  const row = await getCategoryById(id);
  if (!row) throw Object.assign(new Error('Update failed'), { status: 500 });
  return row;
}

/** Keep denormalized labels / soft FKs in sync after an in-place category rename. */
async function cascadeCategoryLabelChange(
  kind: CategoryKind,
  categoryId: string,
  labels: {
    oldName: string;
    oldCode: string | null;
    name: string;
    code: string | null;
  }
) {
  const { oldName, oldCode, name, code } = labels;
  if (kind === 'item') {
    await executeQuery(
      `UPDATE stock_items
       SET category_id = ?,
           category_name = ?,
           category_code = COALESCE(?, category_code)
       WHERE category_id = ?
          OR (
            (category_id IS NULL OR TRIM(IFNULL(category_id, '')) = '')
            AND (
              category_name = ?
              OR (? IS NOT NULL AND category_code IS NOT NULL AND category_code = ?)
            )
          )`,
      [categoryId, name, code, categoryId, oldName, oldCode, oldCode]
    ).catch(() => undefined);

    // Subcategory denormalized parent name is derived via JOIN; stock rows also store sub names.
    return;
  }

  if (kind === 'account') {
    await executeQuery(`UPDATE accounts SET category = ? WHERE category = ?`, [
      name,
      oldName,
    ]).catch(() => undefined);
    return;
  }

  if (kind === 'price') {
    await executeQuery(`UPDATE accounts SET price_category = ? WHERE price_category = ?`, [
      name,
      oldName,
    ]).catch(() => undefined);
    await executeQuery(
      `UPDATE sales_orders SET price_category = ? WHERE price_category = ?`,
      [name, oldName]
    ).catch(() => undefined);
  }
}

export async function deleteCategory(id: string) {
  await ensureCategoryMastersSchema();
  const child = await executeQuerySingle<{ id: string }>(
    `SELECT id FROM subcategories WHERE category_id = ? LIMIT 1`,
    [id]
  );
  if (child) {
    throw Object.assign(new Error('Delete subcategories first'), { status: 400 });
  }
  await executeQuery(`DELETE FROM categories WHERE id = ?`, [id]);
}

export async function listSubcategories(opts?: {
  categoryId?: string | null;
  activeOnly?: boolean;
}) {
  await ensureCategoryMastersSchema();
  const params: any[] = [];
  const parts: string[] = [];
  if (opts?.categoryId) {
    parts.push('s.category_id = ?');
    params.push(opts.categoryId);
  }
  if (opts?.activeOnly) {
    parts.push('s.is_active = 1');
  }
  const where = parts.length ? `WHERE ${parts.join(' AND ')}` : '';
  const rows = await executeQuery(
    `SELECT s.*, c.name AS category_name, c.code AS category_code
     FROM subcategories s
     JOIN categories c ON c.id = s.category_id
     ${where}
     ORDER BY c.name ASC, s.name ASC`,
    params
  );
  return rows.map(mapSubcategory);
}

export async function getSubcategoryById(id: string) {
  await ensureCategoryMastersSchema();
  const row = await executeQuerySingle(
    `SELECT s.*, c.name AS category_name, c.code AS category_code
     FROM subcategories s
     JOIN categories c ON c.id = s.category_id
     WHERE s.id = ? LIMIT 1`,
    [id]
  );
  return row ? mapSubcategory(row) : null;
}

export async function createSubcategory(data: any): Promise<SubcategoryRow> {
  await ensureCategoryMastersSchema();
  const categoryId = String(data.categoryId || '').trim();
  if (!categoryId) throw Object.assign(new Error('Parent category is required'), { status: 400 });
  const parent = await getCategoryById(categoryId);
  if (!parent) throw Object.assign(new Error('Parent category not found'), { status: 400 });
  if (parent.kind !== 'item') {
    throw Object.assign(new Error('Subcategories only apply to item categories'), { status: 400 });
  }
  const name = String(data.name || data.code || '').trim();
  if (!name) throw Object.assign(new Error('Name is required'), { status: 400 });
  const id = uuidv4();
  const code = nzCode(data.code);
  const notes = data.notes || null;
  const isActive = data.isActive !== false && data.isActive !== 0;
  try {
    await executeQuery(
      `INSERT INTO subcategories (id, category_id, code, name, notes, is_active)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [id, categoryId, code, name, notes, isActive]
    );
  } catch (err: any) {
    if (err?.code === 'ER_DUP_ENTRY' || err?.errno === 1062) {
      throw Object.assign(new Error('Subcategory already exists under this category'), {
        status: 400,
      });
    }
    throw err;
  }
  const row = await getSubcategoryById(id);
  if (!row) throw Object.assign(new Error('Create failed'), { status: 500 });
  return row;
}

export async function updateSubcategory(id: string, data: any): Promise<SubcategoryRow> {
  await ensureCategoryMastersSchema();
  const existing = await getSubcategoryById(id);
  if (!existing) throw Object.assign(new Error('Not found'), { status: 404 });

  const oldName = existing.name;
  const oldCode = existing.code;
  const oldParentId = existing.categoryId;

  let categoryId = existing.categoryId;
  if (data.categoryId !== undefined) {
    categoryId = String(data.categoryId || '').trim();
    if (!categoryId) throw Object.assign(new Error('Parent category is required'), { status: 400 });
    const parent = await getCategoryById(categoryId);
    if (!parent) throw Object.assign(new Error('Parent category not found'), { status: 400 });
    if (parent.kind !== 'item') {
      throw Object.assign(new Error('Subcategories only apply to item categories'), { status: 400 });
    }
  }

  const name =
    data.name !== undefined ? String(data.name || '').trim() : existing.name;
  if (!name) throw Object.assign(new Error('Name is required'), { status: 400 });
  const code = data.code !== undefined ? nzCode(data.code) : existing.code;
  const notes = data.notes !== undefined ? data.notes || null : existing.notes;
  const isActive =
    data.isActive !== undefined
      ? data.isActive !== false && data.isActive !== 0
      : existing.isActive;

  try {
    await executeQuery(
      `UPDATE subcategories
       SET category_id = ?, code = ?, name = ?, notes = ?, is_active = ?
       WHERE id = ?`,
      [categoryId, code, name, notes, isActive, id]
    );
  } catch (err: any) {
    if (err?.code === 'ER_DUP_ENTRY' || err?.errno === 1062) {
      throw Object.assign(new Error('Subcategory already exists under this category'), {
        status: 400,
      });
    }
    throw err;
  }

  if (name !== oldName || code !== oldCode || categoryId !== oldParentId) {
    await executeQuery(
      `UPDATE stock_items
       SET subcategory_id = ?,
           subcat1_name = ?,
           subcat1 = COALESCE(?, subcat1),
           category_id = COALESCE(?, category_id)
       WHERE subcategory_id = ?`,
      [id, name, code, categoryId, id]
    ).catch(() => undefined);

    await executeQuery(
      `UPDATE stock_items
       SET subcategory_id = ?,
           subcat1_name = ?,
           subcat1 = COALESCE(?, subcat1)
       WHERE (subcategory_id IS NULL OR TRIM(IFNULL(subcategory_id, '')) = '')
         AND (
           subcat1_name = ?
           OR (? IS NOT NULL AND subcat1 IS NOT NULL AND subcat1 = ?)
         )
         AND (category_id = ? OR category_id = ?)`,
      [id, name, code, oldName, oldCode, oldCode, oldParentId, categoryId]
    ).catch(() => undefined);
  }

  const row = await getSubcategoryById(id);
  if (!row) throw Object.assign(new Error('Update failed'), { status: 500 });
  return row;
}

export async function deleteSubcategory(id: string) {
  await ensureCategoryMastersSchema();
  await executeQuery(`DELETE FROM subcategories WHERE id = ?`, [id]);
}

/** Resolve stock item category/subcat ids + denormalized labels when saving. */
export async function resolveItemCategoryCodes(data: {
  categoryId?: string | null;
  subcategoryId?: string | null;
  categoryName?: string | null;
  categoryCode?: string | null;
  subcat1Name?: string | null;
  subcat1?: string | null;
}) {
  await ensureCategoryMastersSchema();
  let categoryId = data.categoryId ? String(data.categoryId).trim() || null : null;
  let subcategoryId = data.subcategoryId
    ? String(data.subcategoryId).trim() || null
    : null;
  let categoryCode = data.categoryCode ?? null;
  let categoryName = data.categoryName ?? null;
  let subcat1 = data.subcat1 ?? null;
  let subcat1Name = data.subcat1Name ?? null;

  let cat: CategoryRow | null = null;
  if (categoryId) {
    cat = await getCategoryById(categoryId);
  }
  if (!cat && categoryName) {
    cat = await findCategoryByName('item', categoryName);
  }
  if (!cat && categoryCode) {
    const row = await executeQuerySingle(
      `SELECT * FROM categories WHERE kind = 'item' AND code = ? LIMIT 1`,
      [String(categoryCode).trim()]
    );
    cat = row ? mapCategory(row) : null;
  }
  if (cat) {
    categoryId = cat.id;
    categoryName = cat.name;
    categoryCode = cat.code ?? categoryCode;
  } else if (!categoryName && !categoryCode) {
    categoryId = null;
  }

  let sub: SubcategoryRow | null = null;
  if (subcategoryId) {
    sub = await getSubcategoryById(subcategoryId);
  }
  if (!sub && subcat1Name && categoryId) {
    const row = await executeQuerySingle(
      `SELECT s.*, c.name AS category_name, c.code AS category_code
       FROM subcategories s
       JOIN categories c ON c.id = s.category_id
       WHERE s.category_id = ? AND s.name = ? LIMIT 1`,
      [categoryId, String(subcat1Name).trim()]
    );
    sub = row ? mapSubcategory(row) : null;
  }
  if (!sub && subcat1 && categoryId) {
    const row = await executeQuerySingle(
      `SELECT s.*, c.name AS category_name, c.code AS category_code
       FROM subcategories s
       JOIN categories c ON c.id = s.category_id
       WHERE s.category_id = ? AND s.code = ? LIMIT 1`,
      [categoryId, String(subcat1).trim()]
    );
    sub = row ? mapSubcategory(row) : null;
  }
  if (sub) {
    subcategoryId = sub.id;
    subcat1Name = sub.name;
    subcat1 = sub.code ?? subcat1;
    if (!categoryId) categoryId = sub.categoryId;
  } else if (!subcat1Name && !subcat1) {
    subcategoryId = null;
  }

  return {
    categoryId,
    subcategoryId,
    categoryCode,
    categoryName,
    subcat1,
    subcat1Name,
  };
}

/** Collapse duplicate item categories that share a code (rename + re-seed ghosts). */
async function dedupeItemCategoriesByCode() {
  const dupCodes = await executeQuery<{ code: string; n: number }>(
    `SELECT code, COUNT(*) AS n
     FROM categories
     WHERE kind = 'item' AND code IS NOT NULL AND TRIM(code) <> ''
     GROUP BY code
     HAVING COUNT(*) > 1`
  ).catch(() => [] as any[]);

  for (const row of dupCodes) {
    const code = String(row.code || '').trim();
    if (!code) continue;
    // Prefer the label least used on stock for this code (rename target), not the
    // ghost re-seeded from stale stock text after an in-place rename.
    const dups = await executeQuery<{ id: string; name: string }>(
      `SELECT c.id, c.name,
              (SELECT COUNT(*) FROM stock_items si
               WHERE si.category_code COLLATE utf8mb4_unicode_ci = c.code COLLATE utf8mb4_unicode_ci
                 AND si.category_name COLLATE utf8mb4_unicode_ci = c.name COLLATE utf8mb4_unicode_ci
              ) AS name_hits
       FROM categories c
       WHERE c.kind = 'item' AND c.code = ?
       ORDER BY name_hits ASC, c.updated_at DESC, c.name DESC`,
      [code]
    );
    if (dups.length < 2) continue;
    const keep = dups[0];
    for (const loser of dups.slice(1)) {
      // Move subcategories onto the kept parent (skip name collisions).
      const subs = await executeQuery<{ id: string; name: string }>(
        `SELECT id, name FROM subcategories WHERE category_id = ?`,
        [loser.id]
      );
      for (const sub of subs) {
        const clash = await executeQuerySingle<{ id: string }>(
          `SELECT id FROM subcategories WHERE category_id = ? AND name = ? LIMIT 1`,
          [keep.id, sub.name]
        );
        if (clash) {
          await executeQuery(`UPDATE stock_items SET subcategory_id = ? WHERE subcategory_id = ?`, [
            clash.id,
            sub.id,
          ]).catch(() => undefined);
          await executeQuery(`DELETE FROM subcategories WHERE id = ?`, [sub.id]).catch(
            () => undefined
          );
        } else {
          await executeQuery(`UPDATE subcategories SET category_id = ? WHERE id = ?`, [
            keep.id,
            sub.id,
          ]).catch(() => undefined);
        }
      }
      await executeQuery(
        `UPDATE stock_items
         SET category_id = ?, category_name = ?, category_code = ?
         WHERE category_id = ? OR category_name = ?`,
        [keep.id, keep.name, code, loser.id, loser.name]
      ).catch(() => undefined);
      await executeQuery(`DELETE FROM categories WHERE id = ?`, [loser.id]).catch(() => undefined);
    }
  }
}

/** Backfill stock_items.category_id / subcategory_id from name or code (repair orphans). */
export async function repairStockCategoryForeignKeys() {
  await executeQuery(`
    ALTER TABLE stock_items
      ADD COLUMN IF NOT EXISTS category_id CHAR(36) NULL,
      ADD COLUMN IF NOT EXISTS subcategory_id CHAR(36) NULL
  `).catch(() => undefined);

  await dedupeItemCategoriesByCode();

  // Prefer newest category per code (survives rename + accidental re-seed).
  await executeQuery(`
    UPDATE stock_items si
    INNER JOIN (
      SELECT c1.*
      FROM categories c1
      INNER JOIN (
        SELECT code, MAX(updated_at) AS max_u
        FROM categories
        WHERE kind = 'item' AND code IS NOT NULL AND TRIM(code) <> ''
        GROUP BY code
      ) latest
        ON latest.code = c1.code AND latest.max_u = c1.updated_at
      WHERE c1.kind = 'item'
    ) c
      ON si.category_code IS NOT NULL
     AND c.code COLLATE utf8mb4_unicode_ci = si.category_code COLLATE utf8mb4_unicode_ci
    SET si.category_id = c.id,
        si.category_name = c.name
  `).catch(() => undefined);

  await executeQuery(`
    UPDATE stock_items si
    INNER JOIN categories c
      ON c.kind = 'item'
     AND si.category_name IS NOT NULL
     AND TRIM(si.category_name) <> ''
     AND c.name COLLATE utf8mb4_unicode_ci = si.category_name COLLATE utf8mb4_unicode_ci
    SET si.category_id = c.id,
        si.category_code = COALESCE(si.category_code, c.code)
    WHERE si.category_id IS NULL OR TRIM(IFNULL(si.category_id, '')) = ''
  `).catch(() => undefined);

  await executeQuery(`
    UPDATE stock_items si
    INNER JOIN subcategories s
      ON si.category_id = s.category_id
     AND s.code IS NOT NULL
     AND si.subcat1 IS NOT NULL
     AND s.code COLLATE utf8mb4_unicode_ci = si.subcat1 COLLATE utf8mb4_unicode_ci
    SET si.subcategory_id = s.id,
        si.subcat1_name = s.name
    WHERE si.subcategory_id IS NULL OR TRIM(IFNULL(si.subcategory_id, '')) = ''
       OR si.subcat1_name COLLATE utf8mb4_unicode_ci <> s.name COLLATE utf8mb4_unicode_ci
  `).catch(() => undefined);

  await executeQuery(`
    UPDATE stock_items si
    INNER JOIN subcategories s
      ON si.category_id = s.category_id
     AND si.subcat1_name IS NOT NULL
     AND TRIM(si.subcat1_name) <> ''
     AND s.name COLLATE utf8mb4_unicode_ci = si.subcat1_name COLLATE utf8mb4_unicode_ci
    SET si.subcategory_id = s.id,
        si.subcat1 = COALESCE(si.subcat1, s.code)
    WHERE si.subcategory_id IS NULL OR TRIM(IFNULL(si.subcategory_id, '')) = ''
  `).catch(() => undefined);
}
