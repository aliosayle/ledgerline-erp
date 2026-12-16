"""Hydrate empty Minerva stock_document_lines from Firebird STMOVE (RO).

Uses STMOVE.ID = stock_documents.source_id (indexed in IB) — no MariaDB doc_no scan.

  python python/_hydrate_stock_docs_from_ib.py --limit 200
  python python/_hydrate_stock_docs_from_ib.py --dry-run --limit 20
"""
from __future__ import annotations

import argparse
import os
import sys
import time
import uuid
from pathlib import Path

import pymysql

sys.path.insert(0, str(Path(__file__).resolve().parent))
from minerva_ib_ro import connect_readonly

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


def log(msg: str) -> None:
    print(msg, flush=True)


def atlas():
    return pymysql.connect(
        host=os.environ.get("DB_HOST", "localhost"),
        user=os.environ.get("DB_USER", "root"),
        password=os.environ.get("DB_PASSWORD", "goldfish"),
        database=os.environ.get("DB_NAME", "ledgerline_erp"),
        port=int(os.environ.get("DB_PORT", "3306")),
        autocommit=False,
        charset="utf8mb4",
    )


def lines_from_stmove(ibc, src: str, site_from, site_to) -> list[tuple[str, float, str | None]]:
    ibc.execute(
        "SELECT ITEM, SITE, TSITE, DEBITQTY, CREDITQTY FROM STMOVE WHERE ID = ?",
        (src,),
    )
    cols = [c[0].upper() for c in ibc.description]
    by_item: dict[str, dict] = {}
    for r in ibc.fetchall():
        row = dict(zip(cols, r))
        item = str(row.get("ITEM") or "").strip()
        if not item:
            continue
        d = float(row.get("DEBITQTY") or 0)
        c = float(row.get("CREDITQTY") or 0)
        qty = max(abs(d), abs(c))
        wh = str(row.get("SITE") or row.get("TSITE") or site_from or site_to or "").strip() or None
        g = by_item.get(item)
        if not g:
            by_item[item] = {"qty": qty, "warehouse": wh}
        else:
            g["qty"] = round(g["qty"] + qty, 4)
    return [(k, v["qty"], v["warehouse"]) for k, v in sorted(by_item.items())]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=500)
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    t0 = time.time()

    cn = atlas()
    cur = cn.cursor()
    cur.execute(
        """
        SELECT sd.id, sd.source_id, sd.site_from, sd.site_to, sd.doc_type
        FROM stock_documents sd
        WHERE sd.source_id IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM stock_document_lines l
            WHERE l.stock_document_id = sd.id
          )
        ORDER BY sd.doc_date DESC
        LIMIT %s
        """,
        (args.limit,),
    )
    docs = cur.fetchall()
    log(f"empty stock docs to hydrate: {len(docs)}")

    ib = connect_readonly(timeout=180)
    ibc = ib.cursor()
    filled = lines_n = skipped = 0
    for doc_id, source_id, site_from, site_to, doc_type in docs:
        src = str(source_id or "").strip()
        if not src:
            skipped += 1
            continue
        try:
            items = lines_from_stmove(ibc, src, site_from, site_to)
        except Exception as e:
            log(f"  IB fail {src}: {e}")
            skipped += 1
            continue
        if not items:
            skipped += 1
            continue
        if args.dry_run:
            filled += 1
            lines_n += len(items)
            continue
        i = 0
        for item, qty, wh in items:
            i += 1
            cur.execute(
                """
                INSERT INTO stock_document_lines
                  (id, stock_document_id, line_no, item_code, description, qty, warehouse, note, sort_order)
                VALUES (%s,%s,%s,%s,NULL,%s,%s,'minerva STMOVE',%s)
                """,
                (str(uuid.uuid4()), doc_id, i, item, qty, wh, i),
            )
        filled += 1
        lines_n += i
        if filled % 50 == 0:
            cn.commit()
            log(f"  …filled={filled} lines={lines_n} ({time.time()-t0:.0f}s)")
    if not args.dry_run:
        cn.commit()
    ib.close()
    cur.close()
    cn.close()
    log(
        {
            "filled": filled,
            "lines": lines_n,
            "skipped": skipped,
            "dry_run": args.dry_run,
            "elapsed_s": round(time.time() - t0, 1),
        }
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
