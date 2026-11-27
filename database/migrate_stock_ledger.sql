-- ATLAS stock movements + stock documents (Phases 1–3)
USE ledgerline_erp;

CREATE TABLE IF NOT EXISTS stock_movements (
  id VARCHAR(36) PRIMARY KEY,
  item_code VARCHAR(64) NOT NULL,
  moved_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  qty_in DECIMAL(18, 4) NOT NULL DEFAULT 0,
  qty_out DECIMAL(18, 4) NOT NULL DEFAULT 0,
  qty_delta DECIMAL(18, 4) NOT NULL DEFAULT 0,
  reserve_delta DECIMAL(18, 4) NOT NULL DEFAULT 0,
  order_delta DECIMAL(18, 4) NOT NULL DEFAULT 0,
  b_qty_delta DECIMAL(18, 4) NOT NULL DEFAULT 0,
  doc_family VARCHAR(24) NOT NULL DEFAULT 'stock',
  doc_type VARCHAR(32) NOT NULL,
  doc_id VARCHAR(36) NULL,
  doc_no VARCHAR(64) NULL,
  line_id VARCHAR(36) NULL,
  site_from VARCHAR(64) NULL,
  site_to VARCHAR(64) NULL,
  note VARCHAR(500) NULL,
  posted_by VARCHAR(100) NULL,
  source_item_id VARCHAR(64) NULL COMMENT 'Minerva ITEMS.ID (import link)',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_sm_item_moved (item_code, moved_at),
  INDEX idx_sm_doc (doc_family, doc_type, doc_id),
  UNIQUE KEY uq_sm_source_item (source_item_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS stock_documents (
  id VARCHAR(36) PRIMARY KEY,
  doc_type VARCHAR(32) NOT NULL COMMENT 'stock_adjust_in|stock_adjust_out|stock_opening|stock_transfer',
  status VARCHAR(24) NOT NULL DEFAULT 'draft',
  doc_no VARCHAR(32) NULL,
  doc_date DATE NULL,
  site_from VARCHAR(64) NULL,
  site_to VARCHAR(64) NULL,
  note TEXT NULL,
  posted_at DATETIME NULL,
  posted_by VARCHAR(100) NULL,
  created_by VARCHAR(36) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_sd_type_status (doc_type, status, doc_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS stock_document_lines (
  id VARCHAR(36) PRIMARY KEY,
  stock_document_id VARCHAR(36) NOT NULL,
  line_no INT NOT NULL DEFAULT 1,
  item_code VARCHAR(64) NOT NULL,
  description VARCHAR(500) NULL,
  qty DECIMAL(18, 4) NOT NULL DEFAULT 0,
  warehouse VARCHAR(64) NULL,
  note VARCHAR(500) NULL,
  sort_order INT NOT NULL DEFAULT 0,
  INDEX idx_sdl_doc (stock_document_id, sort_order),
  INDEX idx_sdl_item (item_code),
  CONSTRAINT fk_sdl_doc FOREIGN KEY (stock_document_id) REFERENCES stock_documents(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
