"""Full/recent Minerva ITEMS → stock_movements (link-only, no qty re-apply).

Strategy (2M+ SI rows is too large for one shot):
  - ALL FTYPE 14/15/22/23 (stock-native) for ATLAS item codes
  - ALL FTYPE 3 (PI) for ATLAS item codes
  - Recent FTYPE 1 (SI): last ~150k by FDATE DESC, filtered to ATLAS codes

Idempotent via UNIQUE source_item_id (ITEMS.ID).
"""
from __future__ import annotations

from datetime import datetime
from uuid import uuid4

import mysql.connector
import pyodbc

CLIENT = r"C:\Windows\System32\ibclient64.dll"
DRIVER = "{Devart ODBC Driver for InterBase}"
SI_RECENT = 100000
AT_RECENT = 50000  # FTYPE 22 transfers — full is 213k; take recent window
BATCH = 3000

FTYPE_MAP = {
    1: ("sales", "sales_invoice"),
    3: ("purchase", "purchase_invoice"),
    14: ("stock", "stock_adjust_out"),
    15: ("stock", "stock_adjust_in"),
    22: ("stock", "stock_transfer"),
    23: ("stock", "stock_opening"),
}


def connect_ib():
    return pyodbc.connect(
        f"DRIVER={DRIVER};Data Source=100.200.10.1;Database=D:\\dolly2008\\COFU2026.DOL;"
        f"User ID=DOLLYSOFT;Password=!@#$!$;Client Library={CLIENT};",
        timeout=120,
    )


def atlas():
    return mysql.connector.connect(
        host="localhost",
        user="root",
        password="goldfish",
        database="ledgerline_erp",
        charset="utf8mb4",
    )


def ensure_table(ac):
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


def fetch_chunk(cur, sql):
    cur.execute(sql)
    cols = [c[0] for c in cur.description]
    return [{cols[i]: r[i] for i in range(len(cols))} for r in cur.fetchall()]


def insert_rows(ac, cn, rows, have):
    inserted = skipped = 0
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
        fam, dtype = FTYPE_MAP.get(ft, ("stock", f"ftype_{ft}"))
        debit = float(r.get("DEBITQTY") or 0)
        credit = float(r.get("CREDITQTY") or 0)
        delta = debit - credit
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
                    debit if debit > 0 else 0,
                    credit if credit > 0 else 0,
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
    return inserted, skipped


def main():
    cn = atlas()
    ac = cn.cursor()
    ensure_table(ac)
    ac.execute("SELECT item_code FROM stock_items")
    have = {r[0] for r in ac.fetchall()}
    print("atlas items", len(have))

    total_ins = total_skip = 0

    # Full stock-native + PI (manageable sizes)
    for ft in (14, 15, 23, 3):
        print(f"=== FTYPE {ft} FULL ===")
        offset = 0
        while True:
            ib = connect_ib()
            cur = ib.cursor()
            start = offset + 1
            end = offset + BATCH
            sql = (
                f"SELECT ID, ITEM, FTYPE, DEBITQTY, CREDITQTY, MID, FDATE, SITE, TSITE "
                f"FROM ITEMS WHERE FTYPE={ft} ORDER BY ID "
                f"ROWS {start} TO {end}"
            )
            try:
                rows = fetch_chunk(cur, sql)
            except Exception as e:
                print("chunk fail", ft, start, e)
                ib.close()
                break
            ib.close()
            if not rows:
                break
            ins, sk = insert_rows(ac, cn, rows, have)
            total_ins += ins
            total_skip += sk
            print(f"  rows {start}-{start+len(rows)-1} ins={ins} skip={sk} total_ins={total_ins}")
            if len(rows) < BATCH:
                break
            offset += BATCH

    # Recent transfers + recent SI (full SI is 1.8M)
    for ft, cap, label in ((22, AT_RECENT, "AT recent"), (1, SI_RECENT, "SI recent")):
        print(f"=== FTYPE {ft} {label} cap={cap} ===")
        offset = 0
        while offset < cap:
            ib = connect_ib()
            cur = ib.cursor()
            start = offset + 1
            end = offset + BATCH
            sql = (
                f"SELECT ID, ITEM, FTYPE, DEBITQTY, CREDITQTY, MID, FDATE, SITE, TSITE "
                f"FROM ITEMS WHERE FTYPE={ft} ORDER BY FDATE DESC "
                f"ROWS {start} TO {end}"
            )
            try:
                rows = fetch_chunk(cur, sql)
            except Exception as e:
                print(f"{label} chunk fail", start, e)
                ib.close()
                break
            ib.close()
            if not rows:
                break
            ins, sk = insert_rows(ac, cn, rows, have)
            total_ins += ins
            total_skip += sk
            print(f"  {label} {start}-{start+len(rows)-1} ins={ins} skip={sk} total_ins={total_ins}")
            if len(rows) < BATCH:
                break
            offset += BATCH

    ac.execute("SELECT COUNT(*) FROM stock_movements")
    print("DONE inserted_this_run", total_ins, "skipped", total_skip, "movements_total", ac.fetchone()[0])
    ac.close()
    cn.close()


if __name__ == "__main__":
    main()
