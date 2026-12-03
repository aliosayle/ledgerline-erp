-- Minerva stock INVOICE headers → stock_documents.source_id (idempotent import key)
USE ledgerline_erp;

SET @col_exists := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'stock_documents'
    AND COLUMN_NAME = 'source_id'
);
SET @sql := IF(
  @col_exists = 0,
  'ALTER TABLE stock_documents ADD COLUMN source_id VARCHAR(64) NULL AFTER created_by',
  'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @idx_exists := (
  SELECT COUNT(*) FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'stock_documents'
    AND INDEX_NAME = 'uq_sd_source'
);
SET @sql2 := IF(
  @idx_exists = 0,
  'ALTER TABLE stock_documents ADD UNIQUE KEY uq_sd_source (source_id)',
  'SELECT 1'
);
PREPARE stmt2 FROM @sql2;
EXECUTE stmt2;
DEALLOCATE PREPARE stmt2;
