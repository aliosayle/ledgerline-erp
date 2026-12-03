-- ATLAS RBAC: per-user / per-role time windows for movements & docs.
-- create_backdate_days: how far in the past a new entry's date may be
-- update_max_age_days: oldest entry age that may still be edited
-- view_history_days: how far back movement rows may be returned to the client
-- NULL = unlimited. Applied on API boot via ensureRbacSchema().

USE ledgerline_erp;

CREATE TABLE IF NOT EXISTS user_time_windows (
  id CHAR(36) PRIMARY KEY,
  user_id CHAR(36) NOT NULL,
  resource VARCHAR(64) NOT NULL,
  create_backdate_days INT NULL,
  update_max_age_days INT NULL,
  view_history_days INT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_user_tw (user_id, resource),
  KEY idx_user_tw_user (user_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS role_time_windows (
  id CHAR(36) PRIMARY KEY,
  role_id CHAR(36) NOT NULL,
  resource VARCHAR(64) NOT NULL,
  create_backdate_days INT NULL,
  update_max_age_days INT NULL,
  view_history_days INT NULL,
  UNIQUE KEY uq_role_tw (role_id, resource),
  KEY idx_role_tw_role (role_id),
  FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
