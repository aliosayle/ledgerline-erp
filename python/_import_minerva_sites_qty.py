"""Import Minerva Qty Detailed sources → ATLAS (READ Minerva, WRITE ATLAS only).

Sources (ALIOSS RO):
  - DOLPHIN_BISCOF_WAREHOUSES → stock_sites (code→name)
  - SITES → stock_item_sites (ITEM+SITE+STTYPE+QTY)  [Qty Detailed truth]

Does NOT write to Firebird.
"""
from __future__ import annotations

import os
import sys
import uuid
from pathlib import Path

import pymysql

sys.path.insert(0, str(Path(__file__).resolve().parent))
from minerva_ib_ro import connect_readonly

ROOT = Path(__file__).resolve().parents[1]
for env_path in (ROOT / "backend" / ".env", ROOT / ".env"):
    if not env_path.is_file():
        continue
    for line in env_path.read_text(encoding="utf-8", errors="replace").splitlines():
        s = line.strip()
        if not s or s.startswith("#") or "=" not in s:
            continue
        k, v = s.split("=", 1)
        k, v = k.strip(), v.strip().strip('"').strip("'")
        if k and k not in os.environ:
            os.environ[k] = v


def atlas():
    return pymysql.connect(
        host=os.environ.get("DB_HOST", "localhost"),
        user=os.environ.get("DB_USER", "root"),
        password=os.environ.get("DB_PASSWORD", ""),
        database=os.environ.get("DB_NAME", "ledgerline_erp"),
        port=int(os.environ.get("DB_PORT", "3306")),
        autocommit=False,
        charset="utf8mb4",
    )


def ensure(cur):
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS stock_sites (
          site_code VARCHAR(64) NOT NULL PRIMARY KEY,
          site_name VARCHAR(120) NOT NULL,
          warehouse_code VARCHAR(32) NULL,
          source VARCHAR(32) NULL,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          sort_order INT NOT NULL DEFAULT 0,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uq_stock_sites_name (site_name),
          INDEX idx_stock_sites_active_sort (is_active, sort_order, site_name)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        """
    )
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS stock_item_sites (
          id VARCHAR(36) PRIMARY KEY,
          item_code VARCHAR(64) NOT NULL,
          site_code VARCHAR(64) NOT NULL,
          sub_item VARCHAR(64) NOT NULL DEFAULT '-',
          qty DECIMAL(18, 4) NOT NULL DEFAULT 0,
          min_qty DECIMAL(18, 4) NULL,
          max_qty DECIMAL(18, 4) NULL,
          note VARCHAR(500) NULL,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY uq_sis_item_site (item_code, site_code),
          INDEX idx_sis_site (site_code),
          INDEX idx_sis_item (item_code)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        """
    )
    cur.execute(
        """
        SELECT COUNT(*) FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'stock_item_sites'
          AND COLUMN_NAME = 'sub_item'
        """
    )
    if cur.fetchone()[0] == 0:
        cur.execute(
            "ALTER TABLE stock_item_sites ADD COLUMN sub_item VARCHAR(64) NOT NULL DEFAULT '-' AFTER site_code"
        )


def main():
    ib = connect_readonly(timeout=90)
    ic = ib.cursor()

    ic.execute(
        "SELECT WAREHOUSE_CODE, WAREHOUSE_NAME, MINERVA_CODE FROM DOLPHIN_BISCOF_WAREHOUSES"
    )
    warehouses = []
    for code, name, mcode in ic.fetchall():
        warehouses.append(
            (
                str(mcode or "").strip(),
                str(name or "").strip(),
                str(code or "").strip() or None,
            )
        )
    warehouses = [w for w in warehouses if w[0] and w[1]]
    print(f"warehouses: {len(warehouses)}")

    # SITES schema: ITEM, SITE, STTYPE, QTY, COSTUS, CARTOON, TOTALUS
    ic.execute("SELECT ITEM, SITE, STTYPE, QTY FROM SITES")
    site_rows = []
    for item, site, sttype, qty in ic.fetchall():
        site_rows.append(
            (
                str(item or "").strip(),
                str(site or "").strip(),
                (str(sttype).strip() if sttype is not None and str(sttype).strip() else "-"),
                float(qty or 0),
            )
        )
    ib.close()
    print(f"SITES rows: {len(site_rows)}")

    cn = atlas()
    cur = cn.cursor()
    ensure(cur)

    # Prefer warehouse names; fall back to INTPRICESFIELDS-style names already in stock_intprice_sites
    upserted_sites = 0
    for i, (scode, sname, wcode) in enumerate(warehouses):
        # unique site_name may collide — suffix code if needed
        name = sname
        cur.execute("SELECT site_code FROM stock_sites WHERE site_name=%s AND site_code<>%s", (name, scode))
        if cur.fetchone():
            name = f"{sname} ({scode})"
        cur.execute(
            """
            INSERT INTO stock_sites
              (id, site_code, site_name, warehouse_code, source, is_active, sort_order)
            VALUES (%s,%s,%s,%s,'minerva-dolphin',1,%s)
            ON DUPLICATE KEY UPDATE
              site_name=VALUES(site_name),
              warehouse_code=VALUES(warehouse_code),
              source=VALUES(source),
              sort_order=VALUES(sort_order)
            """,
            (str(uuid.uuid4()), scode, name, wcode, (i + 1) * 10),
        )
        upserted_sites += 1

    # Also pull any intprice site names not already present
    cur.execute("SELECT site_code, site_name FROM stock_intprice_sites")
    for scode, sname in cur.fetchall():
        scode, sname = str(scode).strip(), str(sname).strip()
        if not scode or not sname:
            continue
        cur.execute("SELECT 1 FROM stock_sites WHERE site_code=%s", (scode,))
        if cur.fetchone():
            continue
        name = sname
        cur.execute("SELECT site_code FROM stock_sites WHERE site_name=%s", (name,))
        if cur.fetchone():
            name = f"{sname} ({scode})"
        cur.execute(
            """
            INSERT INTO stock_sites (id, site_code, site_name, source, is_active, sort_order)
            VALUES (%s,%s,%s,'minerva-intprice',1,9000)
            """,
            (str(uuid.uuid4()), scode, name),
        )
        upserted_sites += 1

    print(f"stock_sites upserted~ {upserted_sites}")

    # Replace balances from Minerva SITES (truth for Qty Detailed).
    # For Minerva-sourced items, drop ATLAS-only site leftovers (test transfers etc.)
    # so Qty Detailed matches Minerva; keep rows for ATLAS-native items.
    cur.execute("SELECT item_code FROM stock_items WHERE source_item IS NOT NULL")
    minerva_items = {r[0] for r in cur.fetchall()}
    imported_keys: set[tuple[str, str]] = set()

    upserted = 0
    for item, site, sub, qty in site_rows:
        if not item or not site:
            continue
        imported_keys.add((item, site))
        cur.execute(
            "SELECT id FROM stock_item_sites WHERE item_code=%s AND site_code=%s LIMIT 1",
            (item, site),
        )
        existing = cur.fetchone()
        if existing:
            cur.execute(
                """
                UPDATE stock_item_sites
                SET sub_item=%s, qty=%s, note='minerva SITES'
                WHERE id=%s
                """,
                (sub, qty, existing[0]),
            )
        else:
            cur.execute(
                """
                INSERT INTO stock_item_sites (id, item_code, site_code, sub_item, qty, note)
                VALUES (%s,%s,%s,%s,%s,'minerva SITES')
                """,
                (str(uuid.uuid4()), item, site, sub, qty),
            )
        upserted += 1
        if upserted % 2000 == 0:
            cn.commit()
            print(f"  …{upserted}")

    cn.commit()

    # Remove leftover site rows on Minerva items not present in current SITES snapshot
    cur.execute("SELECT id, item_code, site_code FROM stock_item_sites")
    removed = 0
    for sid, item, site in cur.fetchall():
        if item not in minerva_items:
            continue
        if (item, site) in imported_keys:
            continue
        cur.execute("DELETE FROM stock_item_sites WHERE id=%s", (sid,))
        removed += 1
    cn.commit()
    print(f"removed ATLAS-only site leftovers on Minerva items: {removed}")

    cur.execute("SELECT COUNT(*) FROM stock_item_sites")
    print("stock_item_sites total", cur.fetchone()[0])
    cur.execute(
        "SELECT COUNT(*) FROM stock_item_sites WHERE item_code='F005' AND ABS(qty)>0.0001"
    )
    print("F005 nonzero", cur.fetchone()[0])
    cur.execute("SELECT SUM(qty) FROM stock_item_sites WHERE item_code='F005'")
    print("F005 sum", cur.fetchone()[0])
    cn.close()
    print("done")


if __name__ == "__main__":
    main()
