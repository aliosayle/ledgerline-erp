-- Qty Detailed: site master + sub_item on stock_item_sites (Minerva SITES parity)
USE ledgerline_erp;

CREATE TABLE IF NOT EXISTS stock_sites (
  site_code VARCHAR(64) NOT NULL PRIMARY KEY,
  site_name VARCHAR(120) NOT NULL,
  warehouse_code VARCHAR(32) NULL,
  source VARCHAR(32) NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_stock_sites_name (site_name),
  INDEX idx_stock_sites_active_sort (is_active, sort_order, site_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- sub_item mirrors Minerva SITES.STTYPE (often '-')
SET @col_exists := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'stock_item_sites'
    AND COLUMN_NAME = 'sub_item'
);
SET @sql := IF(
  @col_exists = 0,
  'ALTER TABLE stock_item_sites ADD COLUMN sub_item VARCHAR(64) NOT NULL DEFAULT ''-'' AFTER site_code',
  'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
