-- Stable FKs for stock item category / subcategory (names stay denormalized for display).
-- Backfill + rename cascade live in categoryMasterService / stockItemService ensure.

ALTER TABLE stock_items
  ADD COLUMN IF NOT EXISTS category_id CHAR(36) NULL AFTER category_name,
  ADD COLUMN IF NOT EXISTS subcategory_id CHAR(36) NULL AFTER subcat1_name;

CREATE INDEX IF NOT EXISTS idx_stock_category_id ON stock_items (category_id);
CREATE INDEX IF NOT EXISTS idx_stock_subcategory_id ON stock_items (subcategory_id);
