-- Journals List Minerva parity columns on account_movements
USE ledgerline_erp;

-- OTHER amount (SACCOUNT.DEBIT2 / CREDIT2)
SET @exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'account_movements' AND COLUMN_NAME = 'debit2');
SET @sql := IF(@exists = 0, 'ALTER TABLE account_movements ADD COLUMN debit2 DECIMAL(18,4) NULL AFTER credit_lc', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'account_movements' AND COLUMN_NAME = 'credit2');
SET @sql := IF(@exists = 0, 'ALTER TABLE account_movements ADD COLUMN credit2 DECIMAL(18,4) NULL AFTER debit2', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Name 2 account code (SACCOUNT.SSID)
SET @exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'account_movements' AND COLUMN_NAME = 'account2_code');
SET @sql := IF(@exists = 0, 'ALTER TABLE account_movements ADD COLUMN account2_code VARCHAR(32) NULL AFTER account_code', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- OTHER currency (SACCOUNT.MYSCURRID → ISO)
SET @exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'account_movements' AND COLUMN_NAME = 'other_currency_code');
SET @sql := IF(@exists = 0, 'ALTER TABLE account_movements ADD COLUMN other_currency_code VARCHAR(10) NULL AFTER currency_code', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- To Site (SACCOUNT.MYMGROUPID → departments)
SET @exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'account_movements' AND COLUMN_NAME = 'to_site_id');
SET @sql := IF(@exists = 0, 'ALTER TABLE account_movements ADD COLUMN to_site_id VARCHAR(32) NULL AFTER mgroup_id', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Site / Vat / Paid / Closing Date — nullable; no native SACCOUNT source
SET @exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'account_movements' AND COLUMN_NAME = 'site_code');
SET @sql := IF(@exists = 0, 'ALTER TABLE account_movements ADD COLUMN site_code VARCHAR(32) NULL AFTER to_site_id', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'account_movements' AND COLUMN_NAME = 'vat_amt');
SET @sql := IF(@exists = 0, 'ALTER TABLE account_movements ADD COLUMN vat_amt DECIMAL(18,4) NULL AFTER qty', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'account_movements' AND COLUMN_NAME = 'is_paid');
SET @sql := IF(@exists = 0, 'ALTER TABLE account_movements ADD COLUMN is_paid TINYINT(1) NULL AFTER is_closing', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'account_movements' AND COLUMN_NAME = 'closing_date');
SET @sql := IF(@exists = 0, 'ALTER TABLE account_movements ADD COLUMN closing_date DATE NULL AFTER is_paid', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
