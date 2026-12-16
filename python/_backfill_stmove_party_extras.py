"""Backfill stock_movements party + Minerva STMOVE extras (ALIOSS RO → ATLAS write).

Walks STMOVE by ID2 keyset and UPDATEs Atlas rows keyed by source_item_id.
Fixes Items Statement Client (VENTE / 7010002 → CAISSE… / GENERAL STOCK).

  python python/_backfill_stmove_party_extras.py
  python python/_backfill_stmove_party_extras.py --item F262
  python python/_backfill_stmove_party_extras.py --since-id N
  python python/_backfill_stmove_party_extras.py --limit 5000
  python python/_backfill_stmove_party_extras.py --force
"""
from __future__ import annotations

import argparse
import os
import sys
import time
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
from minerva_ib_ro import connect_readonly
from _import_minerva_stmove import atlas, ensure_schema, log

ROOT = Path(__file__).resolve().parents[1]
for env_path in (ROOT / "backend" / ".env", ROOT / ".env", ROOT / "python" / ".env.minerva"):
    if not env_path.is_file():
        continue
    for line in env_path.read_text(encoding="utf-8", errors="replace").splitlines():
        sline = line.strip()
        if not sline or sline.startswith("#") or "=" not in sline:
            continue
        k, v = sline.split("=", 1)
        k, v = k.strip(), v.strip().strip('"').strip("'")
        if k and k not in os.environ:
            os.environ[k] = v

FETCH = 2000
UPDATE_SQL = """
UPDATE stock_movements
SET party_account_code = %s,
    unit_price = %s,
    discount_pct = %s,
    pack_qty = %s,
    vat_pct = %s,
    inv_auto_no = %s,
    inv_note = %s,
    carton_qty = %s
WHERE source_item_id = %s
  AND (%s = 1 OR party_account_code IS NULL OR party_account_code = '')
"""


def ensure_extras_columns(cur) -> None:
    ensure_schema(cur)
    wanted = {
        "party_account_code": "VARCHAR(64) NULL",
        "unit_price": "DECIMAL(18,6) NULL",
        "discount_pct": "DECIMAL(18,4) NULL",
        "pack_qty": "DECIMAL(18,4) NULL",
        "vat_pct": "DECIMAL(18,4) NULL",
        "lot_qty": "DECIMAL(18,4) NULL",
        "bone": "VARCHAR(64) NULL",
        "inv_auto_no": "VARCHAR(64) NULL",
        "inv_note": "VARCHAR(500) NULL",
        "carton_qty": "DECIMAL(18,4) NULL",
    }
    for col, ddl in wanted.items():
        cur.execute(
            """
            SELECT COUNT(*) FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE()
              AND TABLE_NAME = 'stock_movements'
              AND COLUMN_NAME = %s
            """,
            (col,),
        )
        if cur.fetchone()[0] == 0:
            cur.execute(f"ALTER TABLE stock_movements ADD COLUMN {col} {ddl}")
            log(f"added column {col}")


def fetch_stmove_page(ibc, after_id: int, take: int, item: str | None) -> list[dict]:
    # STMOVE-only (no INVOICE join) — join stalls ODBC on large keysets.
    # inv_note falls back to SO/PO note in the statement API for SI/PI.
    where = ["ID2 > ?"]
    params: list[Any] = [after_id]
    if item:
        where.append("ITEM = ?")
        params.append(item.strip())
    sql = f"""
    SELECT ID2, SID, PRICE, DISCOUNT, PACK, VAT, AUTONO, CARTOON
    FROM STMOVE
    WHERE {' AND '.join(where)}
    ORDER BY ID2
    ROWS 1 TO {int(take)}
    """
    ibc.execute(sql, params)
    cols = [c[0].upper() for c in ibc.description]
    return [dict(zip(cols, r)) for r in ibc.fetchall()]


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Backfill STMOVE party/price extras onto Atlas movements")
    ap.add_argument("--item", help="Limit to one item_code (e.g. F262)")
    ap.add_argument("--since-id", type=int, default=0, help="Start after this STMOVE.ID2")
    ap.add_argument("--limit", type=int, default=None)
    ap.add_argument("--force", action="store_true", help="Refresh rows that already have party_account_code")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args(argv)

    t0 = time.time()
    cn = atlas()
    cur = cn.cursor()
    ensure_extras_columns(cur)
    cn.commit()

    ib = connect_readonly(timeout=180)
    ibc = ib.cursor()

    cursor_id = int(args.since_id or 0)
    scanned = updated = 0
    force_i = 1 if args.force else 0
    log(
        f"keyset backfill after_id={cursor_id} item={args.item or '*'} force={args.force}"
    )

    while True:
        if args.limit is not None and scanned >= args.limit:
            break
        take = FETCH
        if args.limit is not None:
            take = min(FETCH, args.limit - scanned)
        rows = fetch_stmove_page(ibc, cursor_id, take, args.item)
        if not rows:
            break
        batch = []
        for r in rows:
            try:
                id2 = int(r["ID2"])
            except (TypeError, ValueError, KeyError):
                continue
            cursor_id = max(cursor_id, id2)
            sid = str(r.get("SID") or "").strip()[:64] or None
            price = r.get("PRICE")
            disc = r.get("DISCOUNT")
            pack = r.get("PACK")
            vat = r.get("VAT")
            auto = r.get("AUTONO")
            auto_s = str(int(auto)) if auto is not None and str(auto).strip() != "" else None
            try:
                price_f = float(price) if price is not None else None
            except (TypeError, ValueError):
                price_f = None
            try:
                disc_f = float(disc) if disc is not None else None
            except (TypeError, ValueError):
                disc_f = None
            try:
                pack_f = float(pack) if pack is not None else None
            except (TypeError, ValueError):
                pack_f = None
            try:
                vat_f = float(vat) if vat is not None else None
            except (TypeError, ValueError):
                vat_f = None
            cartoon = r.get("CARTOON")
            try:
                cartoon_f = float(cartoon) if cartoon is not None else None
            except (TypeError, ValueError):
                cartoon_f = None
            batch.append(
                (
                    sid,
                    price_f,
                    disc_f,
                    pack_f,
                    vat_f,
                    auto_s,
                    None,  # inv_note: filled from SO note at read time for SI/PI
                    cartoon_f,
                    str(id2),
                    force_i,
                )
            )
        scanned += len(rows)
        if batch and not args.dry_run:
            cur.executemany(UPDATE_SQL, batch)
            cn.commit()
            updated += cur.rowcount if cur.rowcount and cur.rowcount > 0 else len(batch)
        log(
            f"  …scanned={scanned} cursor={cursor_id} updated≈{updated} ({time.time()-t0:.0f}s)"
        )
        if len(rows) < take:
            break

    ib.close()
    cur.close()
    cn.close()
    log(
        f"done scanned={scanned} updated≈{updated} dry_run={args.dry_run} ({time.time()-t0:.1f}s)"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
