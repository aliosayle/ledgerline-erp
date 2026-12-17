"""Refresh ATLAS stock_items QTY / Reserve / Free / ORDERQTY / BQTY from Minerva STOCK.

Minerva Stock List reads these from STOCK master (not a live STMOVE re-sum):
  QTY        ← STOCK.QTY
  Reserve    ← STOCK.PROFORMAQTY
  Free       ← max(0, QTY − PROFORMAQTY)   (also ≈ STOCK.OFRE when present)
  ORDERQTY   ← STOCK.ORDERQTY
  BQTY       ← STOCK.BQTY

ALIOSS RO only. Writes ATLAS MariaDB.
"""
from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

import pymysql

sys.path.insert(0, str(Path(__file__).resolve().parent))
from minerva_ib_ro import DB, HOST, RO_USER, connect_readonly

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


def num(v, fallback=None):
    if v is None or v == "":
        return fallback
    try:
        return float(v)
    except (TypeError, ValueError):
        return fallback


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--item", default="", help="Single item_code")
    args = ap.parse_args()

    print(f"Minerva RO {RO_USER}@{HOST} {DB}")
    ib = connect_readonly(timeout=120)
    cur = ib.cursor()
    where = ""
    params: list = []
    item = str(args.item or "").strip()
    if item:
        where = " WHERE ITEM = ?"
        params.append(item)
    cur.execute(
        f"""
        SELECT ITEM, QTY, PROFORMAQTY, ORDERQTY, BQTY, OFRE
        FROM STOCK
        {where}
        ORDER BY ITEM
        """,
        params,
    )
    rows = cur.fetchall()
    ib.close()
    print(f"STOCK rows: {len(rows)}")

    ac = pymysql.connect(
        host=os.environ.get("DB_HOST", "localhost"),
        user=os.environ.get("DB_USER", "root"),
        password=os.environ.get("DB_PASSWORD", ""),
        database=os.environ.get("DB_NAME", "ledgerline_erp"),
        port=int(os.environ.get("DB_PORT", "3306")),
        autocommit=False,
        charset="utf8mb4",
    )
    cur = ac.cursor()
    updated = skipped = same = 0
    samples = []
    for rec in rows:
        code = str(rec[0] or "").strip()
        if not code:
            skipped += 1
            continue
        qty = num(rec[1], 0.0) or 0.0
        reserve = num(rec[2], 0.0) or 0.0
        order_qty = num(rec[3], 0.0) or 0.0
        b_qty = num(rec[4], 0.0) or 0.0
        ofre = num(rec[5], None)
        free = max(0.0, qty - reserve)
        # Prefer OFRE when it matches qty-reserve closely; else derived
        if ofre is not None and abs(ofre - free) < 0.05:
            free = ofre

        cur.execute(
            "SELECT qty, free_qty, reserve_qty, order_qty, b_qty FROM stock_items WHERE item_code=%s LIMIT 1",
            (code,),
        )
        ex = cur.fetchone()
        if not ex:
            skipped += 1
            continue
        old = {
            "qty": float(ex[0] or 0),
            "free": float(ex[1] or 0),
            "reserve": float(ex[2] or 0),
            "order": float(ex[3] or 0),
            "bqty": float(ex[4] or 0),
        }
        new = {"qty": qty, "free": free, "reserve": reserve, "order": order_qty, "bqty": b_qty}
        changed = any(abs(old[k] - new[k]) > 1e-6 for k in old)
        if not changed:
            same += 1
            continue
        cur.execute(
            """
            UPDATE stock_items
               SET qty=%s, free_qty=%s, reserve_qty=%s, order_qty=%s, b_qty=%s
             WHERE item_code=%s
            """,
            (qty, free, reserve, order_qty, b_qty, code),
        )
        updated += 1
        if len(samples) < 8 or code == "F001":
            samples.append({"item": code, "old": old, "new": new})

    print(f"updated={updated} unchanged={same} skipped={skipped}")
    for s in samples:
        print(s)
    if args.dry_run:
        ac.rollback()
        print("DRY RUN — rolled back")
    else:
        ac.commit()
        print("COMMITTED")
    ac.close()


if __name__ == "__main__":
    main()
