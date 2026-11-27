"""Phase 5: link-only Minerva ITEMS → stock_movements (no qty re-apply).

Inserts movement audit rows with source_item_id = ITEMS.ID for recent lines.
Balances stay as imported on stock_items.
"""
from __future__ import annotations

from datetime import datetime
from uuid import uuid4

import mysql.connector
import pyodbc

CLIENT = r"C:\Windows\System32\ibclient64.dll"
DRIVER = "{Devart ODBC Driver for InterBase}"
LIMIT = 5000  # recent sample per FTYPE group — full history can be huge


def connect_ib():
    return pyodbc.connect(
        f"DRIVER={DRIVER};Data Source=100.200.10.1;Database=D:\\dolly2008\\COFU2026.DOL;"
        f"User ID=DOLLYSOFT;Password=!@#$!$;Client Library={CLIENT};",
        timeout=30,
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
    # Sample recent SI/PI/AO/AI/AT/Opening lines (link only)
    cur.execute(
        f"""
        SELECT ID, ITEM, FTYPE, DEBITQTY, CREDITQTY, MID, FDATE, SITE, TSITE
        FROM ITEMS
        WHERE FTYPE IN (1,3,14,15,22,23)
        ORDER BY FDATE DESC
        ROWS {LIMIT}
        """
    )
    cols = [c[0] for c in cur.description]
    rows = [{cols[i]: r[i] for i in range(len(cols))} for r in cur.fetchall()]
    ib.close()
    print("fetched", len(rows))

    ftype_map = {
        1: ("sales", "sales_invoice"),
        3: ("purchase", "purchase_invoice"),
        14: ("stock", "stock_adjust_out"),
        15: ("stock", "stock_adjust_in"),
        22: ("stock", "stock_transfer"),
        23: ("stock", "stock_opening"),
    }

    cn = atlas()
    ac = cn.cursor()
    ac.execute(
        """
        CREATE TABLE IF NOT EXISTS stock_movements (
          id VARCHAR(36) PRIMARY KEY,
          item_code VARCHAR(64) NOT NULL,
          moved_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          qty_in DECIMAL(18, 4) NOT NULL DEFAULT 0,
          qty_out DECIMAL(18, 4) NOT NULL DEFAULT 0,
          qty_delta DECIMAL(18, 4) NOT NULL DEFAULT 0,
          reserve_delta DECIMAL(18, 4) NOT NULL DEFAULT 0,
          order_delta DECIMAL(18, 4) NOT NULL DEFAULT 0,
          b_qty_delta DECIMAL(18, 4) NOT NULL DEFAULT 0,
          doc_family VARCHAR(24) NOT NULL DEFAULT 'stock',
          doc_type VARCHAR(32) NOT NULL,
          doc_id VARCHAR(36) NULL,
          doc_no VARCHAR(64) NULL,
          line_id VARCHAR(36) NULL,
          site_from VARCHAR(64) NULL,
          site_to VARCHAR(64) NULL,
          note VARCHAR(500) NULL,
          posted_by VARCHAR(100) NULL,
          source_item_id VARCHAR(64) NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY uq_sm_source_item (source_item_id),
          INDEX idx_sm_item_moved (item_code, moved_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        """
    )
    # Only link items that exist in ATLAS
    ac.execute("SELECT item_code FROM stock_items")
    have = {r[0] for r in ac.fetchall()}

    inserted = 0
    skipped = 0
    for r in rows:
        item = str(r.get("ITEM") or "").strip()
        if not item or item not in have:
            skipped += 1
            continue
        sid = str(int(r["ID"])) if r.get("ID") is not None else None
        if not sid:
            skipped += 1
            continue
        ft = int(r.get("FTYPE") or 0)
        fam, dtype = ftype_map.get(ft, ("stock", f"ftype_{ft}"))
        debit = float(r.get("DEBITQTY") or 0)
        credit = float(r.get("CREDITQTY") or 0)
        delta = debit - credit
        qty_in = debit if debit > 0 else 0
        qty_out = credit if credit > 0 else 0
        moved = r.get("FDATE") or datetime.now()
        mid = str(r.get("MID") or "")[:64]
        try:
            ac.execute(
                """
                INSERT IGNORE INTO stock_movements (
                  id, item_code, moved_at, qty_in, qty_out, qty_delta,
                  doc_family, doc_type, doc_no, site_from, site_to, note, source_item_id
                ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                """,
                (
                    str(uuid4()),
                    item,
                    moved,
                    qty_in,
                    qty_out,
                    delta,
                    fam,
                    dtype,
                    mid,
                    str(r.get("SITE") or "")[:64] or None,
                    str(r.get("TSITE") or "")[:64] or None,
                    "minerva ITEMS link-only",
                    sid,
                ),
            )
            if ac.rowcount:
                inserted += 1
            else:
                skipped += 1
        except Exception:
            skipped += 1
    cn.commit()
    print("inserted", inserted, "skipped", skipped)
    ac.close()
    cn.close()


if __name__ == "__main__":
    main()
