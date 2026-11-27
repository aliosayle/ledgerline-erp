-- Journals list grid indexes (date + type filters over account_movements)
USE ledgerline_erp;

-- Fast default date-desc paging
SET @exists := (
  SELECT COUNT(*) FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'account_movements'
    AND INDEX_NAME = 'idx_mv_date_id'
);
SET @sql := IF(
  @exists = 0,
  'CREATE INDEX idx_mv_date_id ON account_movements (entry_date, id)',
  'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Type filter + date
SET @exists := (
  SELECT COUNT(*) FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'account_movements'
    AND INDEX_NAME = 'idx_mv_type_date_id'
);
SET @sql := IF(
  @exists = 0,
  'CREATE INDEX idx_mv_type_date_id ON account_movements (doc_type, entry_date, id)',
  'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
