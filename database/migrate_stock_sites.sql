-- Phase 6: per-site stock balances (DETSTOCK parity) + stock-doc GL journal link
USE ledgerline_erp;

CREATE TABLE IF NOT EXISTS stock_item_sites (
  id VARCHAR(36) PRIMARY KEY,
  item_code VARCHAR(64) NOT NULL,
  site_code VARCHAR(64) NOT NULL,
  qty DECIMAL(18, 4) NOT NULL DEFAULT 0,
  min_qty DECIMAL(18, 4) NULL,
  max_qty DECIMAL(18, 4) NULL,
  note VARCHAR(500) NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_sis_item_site (item_code, site_code),
  INDEX idx_sis_site (site_code),
  INDEX idx_sis_item (item_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
