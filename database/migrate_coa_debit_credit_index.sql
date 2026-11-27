-- Covering index for CoA debit/credit aggregates (SUM per account_id).
-- Enables index-only GROUP BY without touching the full movement row.
USE ledgerline_erp;

-- Idempotent: skip if already present
SET @idx_exists := (
  SELECT COUNT(*) FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'account_movements'
    AND INDEX_NAME = 'idx_mv_account_dc'
);

SET @sql := IF(
  @idx_exists = 0,
  'CREATE INDEX idx_mv_account_dc ON account_movements (account_id, debit, credit)',
  'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
