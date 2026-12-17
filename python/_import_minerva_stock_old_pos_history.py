"""Import Minerva STOCK_OLD POSPRICE1 chronology → ATLAS stock_pos_price_history.

READ-ONLY Minerva (ALIOSS). Writes ATLAS MariaDB only — never Minerva.

Target Firebird DB = whatever python/.env.minerva / minerva_ib_ro points at
(ATLAS sync default: COFU2026 on 100.200.10.1 — not Lubumbashi Reports).

Strategy:
  - Stream STOCK_OLD ordered by ITEM, CDATE
  - Keep only POSPRICE1 *change points* per item (skip consecutive same price)
  - Insert only for item_codes that exist in ATLAS stock_items
  - Idempotent: skip items that already have note LIKE 'Minerva STOCK_OLD%'
    unless --force (then deletes those notes for selected items first)

Usage:
  python python/_import_minerva_stock_old_pos_history.py --dry-run --limit-items 20
  python python/_import_minerva_stock_old_pos_history.py
  python python/_import_minerva_stock_old_pos_history.py --item F001 --force
"""
from __future__ import annotations

import argparse
import os
import sys
import uuid
from datetime import datetime
from pathlib import Path

import pymysql

sys.path.insert(0, str(Path(__file__).resolve().parent))
from minerva_ib_ro import DB, HOST, RO_USER, connect_readonly  # noqa: E402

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

NOTE_PREFIX = "Minerva STOCK_OLD"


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


def ensure_table(cur):
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS stock_pos_price_history (
          id VARCHAR(36) PRIMARY KEY,
          item_code VARCHAR(64) NOT NULL,
          old_price DECIMAL(18, 6) NULL,
          new_price DECIMAL(18, 6) NOT NULL,
          changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          changed_by_user_id VARCHAR(36) NULL,
          changed_by_username VARCHAR(100) NULL,
          note VARCHAR(500) NULL,
          INDEX idx_spph_item_changed (item_code, changed_at, id),
          INDEX idx_spph_changed_at (changed_at),
          INDEX idx_spph_note (note(191))
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        """
    )


def to_float(v):
    if v is None:
        return None
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def to_dt(v):
    if v is None:
        return None
    if isinstance(v, datetime):
        return v
    s = str(v).strip()
    if not s:
        return None
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d", "%d.%m.%Y"):
        try:
            return datetime.strptime(s[:19], fmt)
        except ValueError:
            continue
    return None


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--force", action="store_true", help="Re-import: wipe prior STOCK_OLD notes first")
    ap.add_argument("--item", type=str, default="", help="Single ATLAS item_code")
    ap.add_argument("--limit-items", type=int, default=0, help="Max distinct items to import (0=all)")
    ap.add_argument("--batch", type=int, default=500, help="Commit every N inserts")
    args = ap.parse_args()

    print(f"Minerva RO: user={RO_USER} host={HOST} db={DB}")
    print("ALIOSS read-only — never writing Minerva")

    ib = connect_readonly(timeout=180)
    ic = ib.cursor()

    # Firebird: only the columns we need; ORDER BY ITEM, CDATE for change detection.
    where = ""
    params: list = []
    item_filter = str(args.item or "").strip()
    if item_filter:
        where = " WHERE ITEM = ?"
        params.append(item_filter)

    sql = f"""
        SELECT ITEM, POSPRICE1, CDATE, USER_
        FROM STOCK_OLD
        {where}
        ORDER BY ITEM, CDATE
    """
    print("Querying STOCK_OLD …")
    ic.execute(sql, params)
    rows = ic.fetchall()
    ib.close()
    print(f"STOCK_OLD rows fetched: {len(rows)}")

    # Collapse to change points per item
    changes: list[tuple[str, float | None, float, datetime | None, str | None]] = []
    last_item = None
    last_price = None
    items_seen: set[str] = set()
    for item_raw, pos, cdate, user in rows:
        item = str(item_raw or "").strip()
        if not item:
            continue
        if args.limit_items and item not in items_seen and len(items_seen) >= args.limit_items:
            # skip remaining new items once limit reached (still finish current item)
            if item != last_item:
                continue
        price = to_float(pos)
        if price is None:
            continue
        if item != last_item:
            items_seen.add(item)
            last_item = item
            last_price = None
        if last_price is not None and float(last_price) == float(price):
            continue
        changes.append((item, last_price, price, to_dt(cdate), str(user).strip() if user else None))
        last_price = price

    print(f"Distinct items with POS snapshots: {len(items_seen)}")
    print(f"POS change points: {len(changes)}")

    ac = atlas()
    cur = ac.cursor()
    ensure_table(cur)

    cur.execute("SELECT item_code FROM stock_items")
    known = {r[0] for r in cur.fetchall()}
    print(f"ATLAS stock_items: {len(known)}")

    if args.force:
        if item_filter:
            cur.execute(
                "DELETE FROM stock_pos_price_history WHERE item_code=%s AND note LIKE %s",
                (item_filter, f"{NOTE_PREFIX}%"),
            )
        elif args.limit_items:
            # wipe only items we will touch
            touch = sorted(items_seen)[: args.limit_items] if not item_filter else [item_filter]
            for code in touch:
                cur.execute(
                    "DELETE FROM stock_pos_price_history WHERE item_code=%s AND note LIKE %s",
                    (code, f"{NOTE_PREFIX}%"),
                )
        else:
            cur.execute(
                "DELETE FROM stock_pos_price_history WHERE note LIKE %s",
                (f"{NOTE_PREFIX}%",),
            )
        print(f"Force: deleted prior {NOTE_PREFIX}* rows (affected={cur.rowcount})")

    # Items already imported (skip unless force just cleared them)
    cur.execute(
        "SELECT DISTINCT item_code FROM stock_pos_price_history WHERE note LIKE %s",
        (f"{NOTE_PREFIX}%",),
    )
    already = {r[0] for r in cur.fetchall()}

    inserted = skipped_item = skipped_dup = 0
    batch_n = 0
    for item, old_p, new_p, changed_at, user in changes:
        if item not in known:
            skipped_item += 1
            continue
        if item in already and not args.force:
            skipped_dup += 1
            continue
        cur.execute(
            """
            INSERT INTO stock_pos_price_history
              (id, item_code, old_price, new_price, changed_at,
               changed_by_user_id, changed_by_username, note)
            VALUES (%s,%s,%s,%s,COALESCE(%s, CURRENT_TIMESTAMP),NULL,%s,%s)
            """,
            (
                str(uuid.uuid4()),
                item,
                old_p,
                new_p,
                changed_at,
                user or "minerva",
                NOTE_PREFIX,
            ),
        )
        inserted += 1
        batch_n += 1
        if batch_n >= max(1, args.batch):
            if not args.dry_run:
                ac.commit()
            batch_n = 0

    print(
        f"inserted={inserted} skipped_unknown_item={skipped_item} "
        f"skipped_already_imported={skipped_dup}"
    )
    if args.dry_run:
        ac.rollback()
        print("DRY RUN — rolled back")
    else:
        ac.commit()
        print("COMMITTED")
    ac.close()


if __name__ == "__main__":
    main()
