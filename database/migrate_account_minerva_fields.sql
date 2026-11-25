-- Extend accounts for Minerva-like New/Edit Account Info form.
-- All new columns nullable; existing CoA rows unchanged.
USE ledgerline_erp;

-- Commercial / credit terms (left column)
ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS price_category VARCHAR(64) NULL AFTER category,
  ADD COLUMN IF NOT EXISTS payment_days INT NULL AFTER price_category,
  ADD COLUMN IF NOT EXISTS credit_limit DECIMAL(18, 2) NULL AFTER payment_days,
  ADD COLUMN IF NOT EXISTS discount_pct DECIMAL(8, 4) NULL AFTER credit_limit,
  ADD COLUMN IF NOT EXISTS special_discount_pct DECIMAL(8, 4) NULL AFTER discount_pct,
  ADD COLUMN IF NOT EXISTS start_date DATE NULL AFTER special_discount_pct,
  ADD COLUMN IF NOT EXISTS end_date DATE NULL AFTER start_date;

-- Contact / org extras (right column)
ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS default_job VARCHAR(100) NULL AFTER end_date,
  ADD COLUMN IF NOT EXISTS default_department VARCHAR(100) NULL AFTER default_job,
  ADD COLUMN IF NOT EXISTS ref_no VARCHAR(100) NULL AFTER default_department,
  ADD COLUMN IF NOT EXISTS link VARCHAR(500) NULL AFTER ref_no,
  ADD COLUMN IF NOT EXISTS reg_no VARCHAR(100) NULL AFTER link,
  ADD COLUMN IF NOT EXISTS attention VARCHAR(255) NULL AFTER reg_no,
  ADD COLUMN IF NOT EXISTS fax VARCHAR(50) NULL AFTER attention,
  ADD COLUMN IF NOT EXISTS transaction_type VARCHAR(64) NULL AFTER fax,
  ADD COLUMN IF NOT EXISTS bank_info VARCHAR(255) NULL AFTER transaction_type,
  ADD COLUMN IF NOT EXISTS default_bank VARCHAR(255) NULL AFTER bank_info;

-- Auto Billing block
ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS auto_billing_active BOOLEAN NOT NULL DEFAULT FALSE AFTER default_bank,
  ADD COLUMN IF NOT EXISTS auto_billing_job VARCHAR(100) NULL AFTER auto_billing_active,
  ADD COLUMN IF NOT EXISTS auto_billing_lines VARCHAR(100) NULL AFTER auto_billing_job,
  ADD COLUMN IF NOT EXISTS auto_billing_contact VARCHAR(255) NULL AFTER auto_billing_lines,
  ADD COLUMN IF NOT EXISTS auto_billing_box VARCHAR(100) NULL AFTER auto_billing_contact,
  ADD COLUMN IF NOT EXISTS auto_billing_item VARCHAR(100) NULL AFTER auto_billing_box,
  ADD COLUMN IF NOT EXISTS auto_billing_start_date DATE NULL AFTER auto_billing_item,
  ADD COLUMN IF NOT EXISTS auto_billing_beg_counter DECIMAL(18, 4) NULL AFTER auto_billing_start_date;

-- Obligatory flags (footer)
ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS job_obligatory BOOLEAN NOT NULL DEFAULT FALSE AFTER auto_billing_beg_counter,
  ADD COLUMN IF NOT EXISTS depart_obligatory BOOLEAN NOT NULL DEFAULT FALSE AFTER job_obligatory,
  ADD COLUMN IF NOT EXISTS contact_obligatory BOOLEAN NOT NULL DEFAULT FALSE AFTER depart_obligatory;

-- MariaDB <10.6 may not support IF NOT EXISTS on ADD COLUMN; apply alters safely if needed.
