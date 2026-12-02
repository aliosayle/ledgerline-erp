"""Import Minerva INTPRICESFIELDS + INTPRICES → ATLAS site prices (READ Minerva, WRITE ATLAS only).

ALIOSS RO for Minerva. Seeds:
  - stock_intprice_sites from INTPRICESFIELDS
  - stock_site_prices + initial history from INTPRICES (current)
Does NOT import INTPRICES_OLD (271k) by default — pass --history-old to sample recent.
"""
from __future__ import annotations

import argparse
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


META_COLS = {
    "ITEM",
    "DESCR",
    "CDATE",
    "USER_",
    "MYYEAR",
    "MYMONTH",
}


def ensure_tables(cur):
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS stock_intprice_sites (
          id VARCHAR(36) PRIMARY KEY,
          site_code VARCHAR(64) NOT NULL,
          site_name VARCHAR(100) NOT NULL,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          sort_order INT NOT NULL DEFAULT 0,
          source VARCHAR(32) NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uq_sis_site_code (site_code),
          UNIQUE KEY uq_sis_site_name (site_name)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        """
    )
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS stock_site_prices (
          id VARCHAR(36) PRIMARY KEY,
          item_code VARCHAR(64) NOT NULL,
          site_code VARCHAR(64) NOT NULL,
          price DECIMAL(18, 6) NOT NULL DEFAULT 0,
          note VARCHAR(500) NULL,
          updated_by_user_id VARCHAR(36) NULL,
          updated_by_username VARCHAR(100) NULL,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY uq_ssp_item_site (item_code, site_code),
          INDEX idx_ssp_site (site_code),
          INDEX idx_ssp_item (item_code)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        """
    )
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS stock_site_price_history (
          id VARCHAR(36) PRIMARY KEY,
          item_code VARCHAR(64) NOT NULL,
          site_code VARCHAR(64) NOT NULL,
          old_price DECIMAL(18, 6) NULL,
          new_price DECIMAL(18, 6) NOT NULL,
          changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          changed_by_user_id VARCHAR(36) NULL,
          changed_by_username VARCHAR(100) NULL,
          note VARCHAR(500) NULL,
          INDEX idx_ssph_item_site_changed (item_code, site_code, changed_at, id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        """
    )


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--limit-items", type=int, default=0, help="0 = all")
    args = ap.parse_args()

    ib = connect_readonly(timeout=60)
    ic = ib.cursor()
    ic.execute("SELECT INTNAME, INTSITE FROM INTPRICESFIELDS ORDER BY INTNAME")
    fields = [(str(a).strip(), str(b).strip()) for a, b in ic.fetchall()]
    print(f"INTPRICESFIELDS: {len(fields)} place→site maps")

    ic.execute("SELECT * FROM INTPRICES")
    colnames = [d[0].upper() for d in ic.description]
    price_rows = []
    for r in ic.fetchall():
        price_rows.append({colnames[i]: r[i] for i in range(len(colnames))})
    ib.close()
    print(f"INTPRICES rows: {len(price_rows)}")

    name_to_code = {n.upper(): c for n, c in fields}
    # Also map by exact INTNAME as stored on INTPRICES columns
    col_to_code = {}
    for name, code in fields:
        col_to_code[name.upper()] = code

    # Fallback: for INTPRICES columns not in FIELDS, invent code from name (should not happen)
    place_cols = [c for c in colnames if c not in META_COLS]
    missing = [c for c in place_cols if c.upper() not in col_to_code]
    if missing:
        print("WARNING place cols without INTPRICESFIELDS:", missing)

    ac = atlas()
    cur = ac.cursor()
    ensure_tables(cur)

    # Sites master
    sort = 0
    for name, code in fields:
        sort += 10
        cur.execute(
            "SELECT id FROM stock_intprice_sites WHERE site_code=%s OR site_name=%s LIMIT 1",
            (code, name),
        )
        ex = cur.fetchone()
        if ex:
            cur.execute(
                """
                UPDATE stock_intprice_sites
                   SET site_code=%s, site_name=%s, is_active=1, sort_order=%s, source='minerva'
                 WHERE id=%s
                """,
                (code, name, sort, ex[0]),
            )
        else:
            cur.execute(
                """
                INSERT INTO stock_intprice_sites (id, site_code, site_name, is_active, sort_order, source)
                VALUES (%s,%s,%s,1,%s,'minerva')
                """,
                (str(uuid.uuid4()), code, name, sort),
            )
    print(f"upserted {len(fields)} intprice sites")

    cur.execute("SELECT item_code FROM stock_items")
    known = {r[0] for r in cur.fetchall()}

    upserted = skipped = hist = 0
    rows_iter = price_rows
    if args.limit_items:
        rows_iter = price_rows[: args.limit_items]

    for rec in rows_iter:
        item = str(rec.get("ITEM") or "").strip()
        if not item or item not in known:
            skipped += 1
            continue
        user = rec.get("USER_")
        user_s = str(user).strip() if user else "minerva"
        for col in place_cols:
            code = col_to_code.get(col.upper())
            if not code:
                continue
            val = rec.get(col)
            if val is None:
                continue
            try:
                price = float(val)
            except (TypeError, ValueError):
                continue
            if price == 0:
                # keep zeros — still a recorded site price in Minerva
                pass
            cur.execute(
                "SELECT id, price FROM stock_site_prices WHERE item_code=%s AND site_code=%s LIMIT 1",
                (item, code),
            )
            ex = cur.fetchone()
            if ex:
                old = float(ex[1]) if ex[1] is not None else None
                if old == price:
                    continue
                cur.execute(
                    """
                    UPDATE stock_site_prices
                       SET price=%s, updated_by_username=%s
                     WHERE id=%s
                    """,
                    (price, user_s, ex[0]),
                )
                cur.execute(
                    """
                    INSERT INTO stock_site_price_history
                      (id, item_code, site_code, old_price, new_price, changed_by_username, note)
                    VALUES (%s,%s,%s,%s,%s,%s,%s)
                    """,
                    (
                        str(uuid.uuid4()),
                        item,
                        code,
                        old,
                        price,
                        user_s,
                        "Minerva INTPRICES sync",
                    ),
                )
                hist += 1
                upserted += 1
            else:
                cur.execute(
                    """
                    INSERT INTO stock_site_prices
                      (id, item_code, site_code, price, updated_by_username, note)
                    VALUES (%s,%s,%s,%s,%s,%s)
                    """,
                    (
                        str(uuid.uuid4()),
                        item,
                        code,
                        price,
                        user_s,
                        "Minerva INTPRICES",
                    ),
                )
                cur.execute(
                    """
                    INSERT INTO stock_site_price_history
                      (id, item_code, site_code, old_price, new_price, changed_by_username, note)
                    VALUES (%s,%s,%s,NULL,%s,%s,%s)
                    """,
                    (
                        str(uuid.uuid4()),
                        item,
                        code,
                        price,
                        user_s,
                        "Initial from Minerva INTPRICES",
                    ),
                )
                hist += 1
                upserted += 1

    print(f"price upserts={upserted} hist={hist} skipped_items={skipped}")
    if args.dry_run:
        ac.rollback()
        print("DRY RUN — rolled back")
    else:
        ac.commit()
        print("COMMITTED")
    ac.close()


if __name__ == "__main__":
    main()
