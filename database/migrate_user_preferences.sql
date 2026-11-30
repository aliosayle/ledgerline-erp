-- Per-user UI preferences (e.g. CoA hide main accounts).
-- Applied on API boot via ensureUserPreferencesTable(); this file is the documented migration.

USE ledgerline_erp;

CREATE TABLE IF NOT EXISTS user_preferences (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  pref_key VARCHAR(120) NOT NULL,
  pref_value JSON NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_user_pref (user_id, pref_key),
  INDEX idx_user_prefs_user (user_id),
  CONSTRAINT fk_user_prefs_user
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Known keys (documented):
--   coa_hide_main_accounts  boolean  default true (Minerva-like: hide header/parent accounts)
