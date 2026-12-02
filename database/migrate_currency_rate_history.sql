-- Append-only exchange-rate (taux) history for currencies.
-- Applied on API boot via ensureCurrencyRateHistoryTable(); this file is the documented migration.

USE ledgerline_erp;

CREATE TABLE IF NOT EXISTS currency_rate_history (
  id VARCHAR(36) PRIMARY KEY,
  currency_id VARCHAR(36) NOT NULL,
  old_rate DECIMAL(18, 8) NULL,
  new_rate DECIMAL(18, 8) NOT NULL,
  old_secondary_rate DECIMAL(18, 8) NULL,
  new_secondary_rate DECIMAL(18, 8) NULL,
  changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  changed_by_user_id VARCHAR(36) NULL,
  changed_by_username VARCHAR(100) NULL,
  note VARCHAR(500) NULL,
  INDEX idx_crh_currency_changed (currency_id, changed_at, id),
  INDEX idx_crh_changed_at (changed_at),
  CONSTRAINT fk_crh_currency
    FOREIGN KEY (currency_id) REFERENCES currencies(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Seed one initial history row per currency when the table is empty,
-- so existing rates are not blank when Ali first opens history.
INSERT INTO currency_rate_history (
  id, currency_id, old_rate, new_rate, old_secondary_rate, new_secondary_rate,
  changed_at, changed_by_user_id, changed_by_username, note
)
SELECT
  UUID(),
  c.id,
  NULL,
  c.exchange_rate,
  NULL,
  c.secondary_rate,
  COALESCE(c.updated_at, c.created_at, CURRENT_TIMESTAMP),
  NULL,
  NULL,
  'Initial rate (seeded)'
FROM currencies c
WHERE NOT EXISTS (SELECT 1 FROM currency_rate_history LIMIT 1);
