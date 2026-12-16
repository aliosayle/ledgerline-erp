"""SCP depot CSV export to it-glpi and apply via local MariaDB (.env)."""
from __future__ import annotations

import json
from pathlib import Path

import paramiko

ROOT = Path(__file__).resolve().parents[1]
EXPORT = ROOT / "python" / "_depot_export"
REMOTE_DIR = "/tmp/atlas_depot_export"
HOST = "192.168.10.85"
USER = "it-glpi"
PASSWORD = "ASTRA@2026"

APPLY_SH = r'''#!/bin/bash
set -euo pipefail
ENVF=/home/it-glpi/projects/atlas-erp/backend/.env
DB_HOST=$(grep -E '^DB_HOST=' "$ENVF" | cut -d= -f2- | tr -d '\r')
DB_PORT=$(grep -E '^DB_PORT=' "$ENVF" | cut -d= -f2- | tr -d '\r')
DB_NAME=$(grep -E '^DB_NAME=' "$ENVF" | cut -d= -f2- | tr -d '\r')
DB_USER=$(grep -E '^DB_USER=' "$ENVF" | cut -d= -f2- | tr -d '\r')
DB_PASSWORD=$(grep -E '^DB_PASSWORD=' "$ENVF" | cut -d= -f2- | tr -d '\r')
DB_PORT=${DB_PORT:-3306}
DIR=/tmp/atlas_depot_export

mysql --local-infile=1 -h"$DB_HOST" -P"$DB_PORT" -u"$DB_USER" -p"$DB_PASSWORD" "$DB_NAME" <<SQL
SET GLOBAL local_infile=1;

CREATE TABLE IF NOT EXISTS tmp_stock_sites_import (
  id VARCHAR(36) NOT NULL,
  site_code VARCHAR(64) NOT NULL,
  site_name VARCHAR(120) NOT NULL,
  warehouse_code VARCHAR(32) NULL,
  source VARCHAR(32) NULL,
  is_active TINYINT NOT NULL DEFAULT 1,
  sort_order INT NOT NULL DEFAULT 0,
  PRIMARY KEY (site_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
TRUNCATE TABLE tmp_stock_sites_import;
LOAD DATA LOCAL INFILE '$DIR/stock_sites.csv'
INTO TABLE tmp_stock_sites_import
FIELDS TERMINATED BY ',' ENCLOSED BY '"'
IGNORE 1 LINES
(id, site_code, site_name, warehouse_code, source, is_active, sort_order);

UPDATE stock_sites ss
JOIN tmp_stock_sites_import t ON t.site_code COLLATE utf8mb4_unicode_ci = ss.site_code
SET ss.site_name = CONCAT(ss.site_name, ' __tmp__', ss.site_code)
WHERE ss.site_name COLLATE utf8mb4_unicode_ci <> t.site_name COLLATE utf8mb4_unicode_ci;

UPDATE stock_sites ss
JOIN tmp_stock_sites_import t ON t.site_code COLLATE utf8mb4_unicode_ci = ss.site_code
SET ss.site_name = t.site_name,
    ss.warehouse_code = NULLIF(t.warehouse_code,''),
    ss.source = t.source,
    ss.is_active = t.is_active,
    ss.sort_order = t.sort_order;

INSERT INTO stock_sites (id, site_code, site_name, warehouse_code, source, is_active, sort_order)
SELECT t.id, t.site_code, t.site_name, NULLIF(t.warehouse_code,''), t.source, t.is_active, t.sort_order
FROM tmp_stock_sites_import t
LEFT JOIN stock_sites ss ON ss.site_code = t.site_code COLLATE utf8mb4_unicode_ci
WHERE ss.site_code IS NULL;

CREATE TABLE IF NOT EXISTS tmp_si_hdr_wh (
  id VARCHAR(36) NOT NULL PRIMARY KEY,
  warehouse VARCHAR(64) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
TRUNCATE TABLE tmp_si_hdr_wh;
LOAD DATA LOCAL INFILE '$DIR/si_header_warehouse.csv'
INTO TABLE tmp_si_hdr_wh
FIELDS TERMINATED BY ',' ENCLOSED BY '"'
IGNORE 1 LINES
(id, warehouse);

UPDATE sales_orders so
JOIN tmp_si_hdr_wh t ON t.id COLLATE utf8mb4_unicode_ci = so.id
SET so.warehouse = t.warehouse
WHERE so.doc_type='sales_invoice'
  AND (so.warehouse IS NULL OR TRIM(so.warehouse)='');

CREATE TABLE IF NOT EXISTS tmp_si_hdr_wh_src (
  source_id VARCHAR(64) NOT NULL PRIMARY KEY,
  warehouse VARCHAR(64) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
TRUNCATE TABLE tmp_si_hdr_wh_src;
LOAD DATA LOCAL INFILE '$DIR/si_header_warehouse_by_source.csv'
INTO TABLE tmp_si_hdr_wh_src
FIELDS TERMINATED BY ',' ENCLOSED BY '"'
IGNORE 1 LINES
(source_id, warehouse);

UPDATE sales_orders so
JOIN tmp_si_hdr_wh_src t ON t.source_id COLLATE utf8mb4_unicode_ci = so.source_id
SET so.warehouse = t.warehouse
WHERE so.doc_type='sales_invoice'
  AND (so.warehouse IS NULL OR TRIM(so.warehouse)='');

CREATE TABLE IF NOT EXISTS tmp_si_line_wh (
  id VARCHAR(36) NOT NULL PRIMARY KEY,
  warehouse VARCHAR(64) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
TRUNCATE TABLE tmp_si_line_wh;
LOAD DATA LOCAL INFILE '$DIR/si_line_warehouse.csv'
INTO TABLE tmp_si_line_wh
FIELDS TERMINATED BY ',' ENCLOSED BY '"'
IGNORE 1 LINES
(id, warehouse);

UPDATE sales_order_lines sol
JOIN tmp_si_line_wh t ON t.id COLLATE utf8mb4_unicode_ci = sol.id
SET sol.warehouse = t.warehouse
WHERE sol.warehouse IS NULL OR TRIM(sol.warehouse)='';

CREATE TABLE IF NOT EXISTS tmp_si_line_wh_src (
  source_id VARCHAR(64) NOT NULL PRIMARY KEY,
  warehouse VARCHAR(64) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
TRUNCATE TABLE tmp_si_line_wh_src;
LOAD DATA LOCAL INFILE '$DIR/si_line_warehouse_by_source.csv'
INTO TABLE tmp_si_line_wh_src
FIELDS TERMINATED BY ',' ENCLOSED BY '"'
IGNORE 1 LINES
(source_id, warehouse);

UPDATE sales_order_lines sol
JOIN tmp_si_line_wh_src t ON t.source_id COLLATE utf8mb4_unicode_ci = sol.source_id
SET sol.warehouse = t.warehouse
WHERE sol.warehouse IS NULL OR TRIM(sol.warehouse)='';

-- Inherit header depot onto blank Minerva-sourced lines (stale ITEMS.ID)
UPDATE sales_order_lines sol
JOIN sales_orders so ON so.id = sol.sales_order_id
SET sol.warehouse = so.warehouse
WHERE so.doc_type='sales_invoice'
  AND so.source_id IS NOT NULL AND TRIM(so.source_id) <> ''
  AND so.warehouse IS NOT NULL AND TRIM(so.warehouse) <> ''
  AND (sol.warehouse IS NULL OR TRIM(sol.warehouse)='');

SELECT 'stock_sites', COUNT(*) FROM stock_sites;
SELECT CONCAT('src:', IFNULL(source,'NULL')), COUNT(*) FROM stock_sites GROUP BY source;
SELECT 'si_hdr_filled', SUM(warehouse IS NOT NULL AND TRIM(warehouse)<>'') FROM sales_orders WHERE doc_type='sales_invoice';
SELECT 'si_hdr_blank', SUM(warehouse IS NULL OR TRIM(warehouse)='') FROM sales_orders WHERE doc_type='sales_invoice';
SELECT 'si_hdr_blank_native', SUM(CASE WHEN source_id IS NULL OR TRIM(source_id)='' THEN 1 ELSE 0 END)
  FROM sales_orders WHERE doc_type='sales_invoice' AND (warehouse IS NULL OR TRIM(warehouse)='');
SELECT 'si_line_filled', SUM(sol.warehouse IS NOT NULL AND TRIM(sol.warehouse)<>'')
  FROM sales_order_lines sol JOIN sales_orders so ON so.id=sol.sales_order_id WHERE so.doc_type='sales_invoice';
SELECT 'si_line_blank', SUM(sol.warehouse IS NULL OR TRIM(sol.warehouse)='')
  FROM sales_order_lines sol JOIN sales_orders so ON so.id=sol.sales_order_id WHERE so.doc_type='sales_invoice';
SQL
'''


def main() -> None:
    files = [
        EXPORT / "stock_sites.csv",
        EXPORT / "si_header_warehouse.csv",
        EXPORT / "si_header_warehouse_by_source.csv",
        EXPORT / "si_line_warehouse.csv",
        EXPORT / "si_line_warehouse_by_source.csv",
    ]
    for p in files:
        if not p.is_file():
            raise SystemExit(f"missing {p}")

    ssh = paramiko.SSHClient()
    ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    ssh.connect(
        HOST,
        username=USER,
        password=PASSWORD,
        look_for_keys=False,
        allow_agent=False,
        timeout=30,
    )
    sftp = ssh.open_sftp()
    ssh.exec_command(f"mkdir -p {REMOTE_DIR}")[1].channel.recv_exit_status()

    for p in files:
        remote = f"{REMOTE_DIR}/{p.name}"
        print(f"upload {p.name} ({p.stat().st_size} bytes)…")
        sftp.put(str(p), remote)

    script_remote = "/tmp/apply_depot_export.sh"
    with sftp.file(script_remote, "w") as f:
        f.write(APPLY_SH)
    sftp.chmod(script_remote, 0o755)
    sftp.close()

    print("applying on it-glpi…")
    _stdin, stdout, stderr = ssh.exec_command(f"bash {script_remote}", get_pty=True)
    out = stdout.read().decode("utf-8", errors="replace")
    err = stderr.read().decode("utf-8", errors="replace")
    print("OUT:", out[-5000:])
    print("ERR:", err[-2000:])
    Path(ROOT / "python" / "_apply_depot_export_itglpi_out.json").write_text(
        json.dumps({"out": out, "err": err}, indent=2),
        encoding="utf-8",
    )
    ssh.close()


if __name__ == "__main__":
    main()
