-- Ledgerline ERP — schema + seed
CREATE DATABASE IF NOT EXISTS ledgerline_erp
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE ledgerline_erp;

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(36) PRIMARY KEY,
  username VARCHAR(100) NOT NULL UNIQUE,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  first_name VARCHAR(100) NULL,
  last_name VARCHAR(100) NULL,
  role VARCHAR(50) DEFAULT 'user',
  is_active BOOLEAN DEFAULT TRUE,
  department VARCHAR(100) NULL,
  phone_number VARCHAR(50) NULL,
  avatar VARCHAR(500) NULL,
  last_login TIMESTAMP NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_username (username),
  INDEX idx_email (email),
  INDEX idx_role (role)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS permissions (
  id VARCHAR(36) PRIMARY KEY,
  name VARCHAR(100) NOT NULL UNIQUE,
  description TEXT,
  resource VARCHAR(100) NOT NULL,
  action VARCHAR(100) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_resource_action (resource, action)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS user_permissions (
  user_id VARCHAR(36) NOT NULL,
  permission_id VARCHAR(36) NOT NULL,
  granted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  granted_by VARCHAR(36) NULL,
  PRIMARY KEY (user_id, permission_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (permission_id) REFERENCES permissions(id) ON DELETE CASCADE,
  FOREIGN KEY (granted_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS audit_logs (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NULL,
  username VARCHAR(255) NULL,
  action VARCHAR(50) NOT NULL,
  action_category VARCHAR(50) NULL,
  entity_type VARCHAR(100) NULL,
  entity_id VARCHAR(36) NULL,
  entity_reference VARCHAR(255) NULL,
  page VARCHAR(255) NULL,
  route VARCHAR(255) NULL,
  previous_value JSON NULL,
  new_value JSON NULL,
  changes JSON NULL,
  ip_address VARCHAR(45) NULL,
  user_agent TEXT NULL,
  status VARCHAR(20) DEFAULT 'success',
  error_message TEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_audit_user_id (user_id),
  INDEX idx_audit_action (action),
  INDEX idx_audit_entity (entity_type, entity_id),
  INDEX idx_audit_created_at (created_at),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS currencies (
  id VARCHAR(36) PRIMARY KEY,
  code VARCHAR(10) NOT NULL UNIQUE,
  name VARCHAR(100) NOT NULL,
  symbol VARCHAR(10) NULL,
  decimal_places INT NOT NULL DEFAULT 2,
  is_base BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  exchange_rate DECIMAL(18, 8) NOT NULL DEFAULT 1,
  secondary_rate DECIMAL(18, 8) NULL,
  source_code VARCHAR(20) NULL,
  notes TEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_currency_code (code),
  INDEX idx_currency_active (is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Append-only taux / exchange-rate history (see also migrate_currency_rate_history.sql)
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

CREATE TABLE IF NOT EXISTS accounts (
  id VARCHAR(36) PRIMARY KEY,
  code VARCHAR(32) NOT NULL UNIQUE,
  name VARCHAR(255) NOT NULL,
  parent_id VARCHAR(36) NULL,
  currency_id VARCHAR(36) NULL,
  level INT NOT NULL DEFAULT 1,
  is_header BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  control_type VARCHAR(32) NULL,
  contact VARCHAR(255) NULL,
  phone VARCHAR(50) NULL,
  email VARCHAR(255) NULL,
  address VARCHAR(500) NULL,
  category VARCHAR(100) NULL,
  -- Minerva-like New/Edit Account Info (nullable; see migrate_account_minerva_fields.sql)
  price_category VARCHAR(64) NULL,
  payment_days INT NULL,
  credit_limit DECIMAL(18, 2) NULL,
  discount_pct DECIMAL(8, 4) NULL,
  special_discount_pct DECIMAL(8, 4) NULL,
  start_date DATE NULL,
  end_date DATE NULL,
  default_job VARCHAR(100) NULL,
  default_department VARCHAR(100) NULL,
  ref_no VARCHAR(100) NULL,
  link VARCHAR(500) NULL,
  reg_no VARCHAR(100) NULL,
  attention VARCHAR(255) NULL,
  fax VARCHAR(50) NULL,
  transaction_type VARCHAR(64) NULL,
  bank_info VARCHAR(255) NULL,
  default_bank VARCHAR(255) NULL,
  auto_billing_active BOOLEAN NOT NULL DEFAULT FALSE,
  auto_billing_job VARCHAR(100) NULL,
  auto_billing_lines VARCHAR(100) NULL,
  auto_billing_contact VARCHAR(255) NULL,
  auto_billing_box VARCHAR(100) NULL,
  auto_billing_item VARCHAR(100) NULL,
  auto_billing_start_date DATE NULL,
  auto_billing_beg_counter DECIMAL(18, 4) NULL,
  job_obligatory BOOLEAN NOT NULL DEFAULT FALSE,
  depart_obligatory BOOLEAN NOT NULL DEFAULT FALSE,
  contact_obligatory BOOLEAN NOT NULL DEFAULT FALSE,
  description TEXT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_account_code (code),
  INDEX idx_accounts_name (name(191)),
  INDEX idx_accounts_code_name (code, name(64)),
  INDEX idx_accounts_header_code (is_header, code),
  INDEX idx_account_parent (parent_id),
  INDEX idx_account_level (level),
  FOREIGN KEY (parent_id) REFERENCES accounts(id) ON DELETE SET NULL,
  FOREIGN KEY (currency_id) REFERENCES currencies(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS user_grid_layouts (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  grid_key VARCHAR(120) NOT NULL,
  layout_json JSON NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_user_grid (user_id, grid_key),
  INDEX idx_grid_layouts_user (user_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS user_preferences (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  pref_key VARCHAR(120) NOT NULL,
  pref_value JSON NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_user_pref (user_id, pref_key),
  INDEX idx_user_prefs_user (user_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Minerva SACCOUNT journal lines (account movements)
CREATE TABLE IF NOT EXISTS account_movements (
  id BIGINT PRIMARY KEY COMMENT 'Minerva SACCOUNT.ID',
  journal_id BIGINT NOT NULL COMMENT 'Minerva JID',
  account_id VARCHAR(36) NULL,
  account_code VARCHAR(32) NOT NULL,
  entry_date DATE NOT NULL,
  value_date DATE NULL,
  doc_type SMALLINT NULL,
  doc_type_label VARCHAR(48) NULL,
  trans_no VARCHAR(64) NULL,
  ref_no VARCHAR(64) NULL,
  note VARCHAR(500) NULL,
  note2 VARCHAR(500) NULL,
  currency_id VARCHAR(36) NULL,
  currency_code VARCHAR(10) NULL,
  exchange_rate DECIMAL(18, 6) NULL,
  debit DECIMAL(18, 4) NOT NULL DEFAULT 0,
  credit DECIMAL(18, 4) NOT NULL DEFAULT 0,
  debit_lc DECIMAL(18, 4) NOT NULL DEFAULT 0,
  credit_lc DECIMAL(18, 4) NOT NULL DEFAULT 0,
  qty DECIMAL(18, 4) NULL,
  posted_by VARCHAR(100) NULL,
  job_id VARCHAR(32) NULL,
  contact_id VARCHAR(32) NULL,
  salesman_id VARCHAR(32) NULL,
  mgroup_id VARCHAR(32) NULL,
  is_closing TINYINT(1) NOT NULL DEFAULT 0,
  edited VARCHAR(20) NULL,
  server_at DATETIME NULL,
  auto_no VARCHAR(32) NULL,
  imported_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_mv_account_date (account_id, entry_date, id),
  INDEX idx_mv_code_date (account_code, entry_date, id),
  INDEX idx_mv_journal (journal_id),
  INDEX idx_mv_trans (trans_no),
  INDEX idx_mv_date (entry_date),
  INDEX idx_mv_doc_type (doc_type),
  FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE SET NULL,
  FOREIGN KEY (currency_id) REFERENCES currencies(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
