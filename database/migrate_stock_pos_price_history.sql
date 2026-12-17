-- Append-only POS / list price history for stock_items.price (Minerva POSPRICE1).
-- Applied on API boot via ensureStockPosPriceHistorySchema(); this file is the documented migration.
-- Site (INTPRICE) history remains in stock_site_price_history — do not mix.

USE ledgerline_erp;

CREATE TABLE IF NOT EXISTS stock_pos_price_history (
  id VARCHAR(36) PRIMARY KEY,
  item_code VARCHAR(64) NOT NULL,
  old_price DECIMAL(18, 6) NULL,
  new_price DECIMAL(18, 6) NOT NULL,
  changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  changed_by_user_id VARCHAR(36) NULL,
  changed_by_username VARCHAR(100) NULL,
  note VARCHAR(500) NULL,
  INDEX idx_spph_item_changed (item_code, changed_at, id),
  INDEX idx_spph_changed_at (changed_at),
  INDEX idx_spph_note (note(191))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
