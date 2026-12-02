-- Item / account / price category masters + item subcategories (parent-linked).
-- Seeded from distinct existing text values on first API boot (see categoryMasterService).

CREATE TABLE IF NOT EXISTS categories (
  id CHAR(36) PRIMARY KEY,
  code VARCHAR(64) NULL,
  name VARCHAR(255) NOT NULL,
  kind ENUM('item', 'account', 'price') NOT NULL DEFAULT 'item',
  notes VARCHAR(500) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_categories_kind_name (kind, name),
  KEY idx_categories_kind (kind),
  KEY idx_categories_active (is_active),
  KEY idx_categories_code (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS subcategories (
  id CHAR(36) PRIMARY KEY,
  category_id CHAR(36) NOT NULL,
  code VARCHAR(64) NULL,
  name VARCHAR(255) NOT NULL,
  notes VARCHAR(500) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_subcategories_parent_name (category_id, name),
  KEY idx_subcategories_category (category_id),
  KEY idx_subcategories_active (is_active),
  CONSTRAINT fk_subcategories_category
    FOREIGN KEY (category_id) REFERENCES categories(id)
    ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
