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
    const existing = await executeQuerySingle<{ id: string }>(
      `SELECT id FROM categories WHERE kind = 'item' AND name = ? LIMIT 1`,
      [name]
    );
    if (existing) continue;
    await executeQuery(
      `INSERT INTO categories (id, code, name, kind, is_active)
       VALUES (?, ?, ?, 'item', 1)`,
      [uuidv4(), nzCode(row.category_code), name]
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
      const id = uuidv4();
      await executeQuery(
        `INSERT INTO categories (id, code, name, kind, is_active) VALUES (?, NULL, ?, 'item', 1)`,
        [id, catName]
      );
      parent = { id };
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
  const row = await getCategoryById(id);
  if (!row) throw Object.assign(new Error('Update failed'), { status: 500 });
  return row;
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
  const row = await getSubcategoryById(id);
  if (!row) throw Object.assign(new Error('Update failed'), { status: 500 });
  return row;
}

export async function deleteSubcategory(id: string) {
  await ensureCategoryMastersSchema();
  await executeQuery(`DELETE FROM subcategories WHERE id = ?`, [id]);
}

/** Resolve stock item category/subcat codes from master names when saving. */
export async function resolveItemCategoryCodes(data: {
  categoryName?: string | null;
  categoryCode?: string | null;
  subcat1Name?: string | null;
  subcat1?: string | null;
}) {
  await ensureCategoryMastersSchema();
  let categoryCode = data.categoryCode ?? null;
  let categoryName = data.categoryName ?? null;
  let subcat1 = data.subcat1 ?? null;
  let subcat1Name = data.subcat1Name ?? null;

  if (categoryName) {
    const cat = await findCategoryByName('item', categoryName);
    if (cat) {
      categoryName = cat.name;
      if (!categoryCode) categoryCode = cat.code;
    }
  }

  if (subcat1Name && categoryName) {
    const cat = await findCategoryByName('item', categoryName);
    if (cat) {
      const sub = await executeQuerySingle<{ code: string | null; name: string }>(
        `SELECT code, name FROM subcategories
         WHERE category_id = ? AND name = ? LIMIT 1`,
        [cat.id, String(subcat1Name).trim()]
      );
      if (sub) {
        subcat1Name = sub.name;
        if (!subcat1) subcat1 = sub.code;
      }
    }
  }

  return { categoryCode, categoryName, subcat1, subcat1Name };
}
