"""Phase 6: seed stock_item_sites from Minerva DETSTOCK (link skeleton).

DETSTOCK.QTY is often NULL in COFU — we seed site rows at qty 0 (or live QTY when present).
Transfer posts then maintain per-site balances in ATLAS.
"""
from __future__ import annotations

from uuid import uuid4

import mysql.connector
import pyodbc

CLIENT = r"C:\Windows\System32\ibclient64.dll"
DRIVER = "{Devart ODBC Driver for InterBase}"


def connect_ib():
    return pyodbc.connect(
        f"DRIVER={DRIVER};Data Source=100.200.10.1;Database=D:\\dolly2008\\COFU2026.DOL;"
        f"User ID=DOLLYSOFT;Password=!@#$!$;Client Library={CLIENT};",
        timeout=60,
    )


def atlas():
    return mysql.connector.connect(
        host="localhost",
        user="root",
        password="goldfish",
        database="ledgerline_erp",
        charset="utf8mb4",
    )


def main():
    ib = connect_ib()
    cur = ib.cursor()
    cur.execute("SELECT ITEM, SITE, QTY, MINQTY, MAXQTY, MYNOTE FROM DETSTOCK")
    cols = [c[0] for c in cur.description]
    rows = [{cols[i]: r[i] for i in range(len(cols))} for r in cur.fetchall()]
    ib.close()
    print("fetched DETSTOCK", len(rows))

    cn = atlas()
    ac = cn.cursor()
    ac.execute(
        """
        CREATE TABLE IF NOT EXISTS stock_item_sites (
          id VARCHAR(36) PRIMARY KEY,
          item_code VARCHAR(64) NOT NULL,
          site_code VARCHAR(64) NOT NULL,
          qty DECIMAL(18, 4) NOT NULL DEFAULT 0,
          min_qty DECIMAL(18, 4) NULL,
          max_qty DECIMAL(18, 4) NULL,
          note VARCHAR(500) NULL,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY uq_sis_item_site (item_code, site_code)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        """
    )
    ac.execute("SELECT item_code FROM stock_items")
    have = {r[0] for r in ac.fetchall()}

    inserted = 0
    skipped = 0
    for r in rows:
        item = str(r.get("ITEM") or "").strip()
        site = str(r.get("SITE") or "").strip()
        if not item or not site or item not in have:
            skipped += 1
            continue
        qty = float(r["QTY"]) if r.get("QTY") is not None else 0.0
        minq = float(r["MINQTY"]) if r.get("MINQTY") is not None else None
        maxq = float(r["MAXQTY"]) if r.get("MAXQTY") is not None else None
        note = str(r.get("MYNOTE") or "")[:500] or "minerva DETSTOCK"
        try:
            ac.execute(
                """
                INSERT INTO stock_item_sites (id, item_code, site_code, qty, min_qty, max_qty, note)
                VALUES (%s,%s,%s,%s,%s,%s,%s)
                ON DUPLICATE KEY UPDATE
                  min_qty = COALESCE(VALUES(min_qty), min_qty),
                  max_qty = COALESCE(VALUES(max_qty), max_qty),
                  note = COALESCE(VALUES(note), note)
                """,
                (str(uuid4()), item, site, qty, minq, maxq, note),
            )
            inserted += 1
        except Exception as e:
            skipped += 1
            if skipped < 5:
                print("skip", item, site, e)
    cn.commit()
    ac.execute("SELECT COUNT(*) FROM stock_item_sites")
    print("inserted/updated", inserted, "skipped", skipped, "total sites", ac.fetchone()[0])
    ac.close()
    cn.close()


if __name__ == "__main__":
    main()
