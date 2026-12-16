"""Hydrate one Minerva stock_document's lines from Firebird ITEMS (RO) or ATLAS movements.

Prefer Firebird ITEMS by invoice ID (= stock_documents.source_id) — indexed in IB,
avoids MariaDB full scan on stock_movements.doc_no.

  python python/_hydrate_one_stock_doc.py --source-id AT17171630AZB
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


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--source-id", required=True)
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    src = args.source_id.strip()

    cn = atlas()
    cur = cn.cursor()
    cur.execute(
        "SELECT id, doc_type, site_from, site_to FROM stock_documents WHERE source_id=%s OR doc_no=%s LIMIT 1",
        (src, src),
    )
    doc = cur.fetchone()
    if not doc:
        print({"ok": False, "error": "stock_document not found", "source_id": src})
        return 1
    doc_id, doc_type, site_from, site_to = doc
    cur.execute("SELECT COUNT(*) FROM stock_document_lines WHERE stock_document_id=%s", (doc_id,))
    existing = int(cur.fetchone()[0] or 0)
    if existing:
        print({"ok": True, "skipped": True, "doc_id": doc_id, "existing_lines": existing})
        return 0

    ib = connect_readonly(timeout=60)
    ibc = ib.cursor()
    # ITEMS.MID or ITEMS linked via STMOVE.ID — try ITEMS where MID matches invoice id string/int
    # Minerva stock invoice id is alphanumeric; ITEMS.MID is often numeric. Prefer STMOVE by ID.
    ibc.execute(
        """
        SELECT ITEM, SITE, TSITE, DEBITQTY, CREDITQTY
        FROM STMOVE
        WHERE ID = ?
        """,
        (src,),
    )
    cols = [c[0].upper() for c in ibc.description]
    rows = [dict(zip(cols, r)) for r in ibc.fetchall()]
    ib.close()

    # Aggregate by item
    by_item: dict[str, dict] = {}
    for r in rows:
        item = str(r.get("ITEM") or "").strip()
        if not item:
            continue
        d = float(r.get("DEBITQTY") or 0)
        c = float(r.get("CREDITQTY") or 0)
        qty = max(abs(d), abs(c))
        wh = str(r.get("SITE") or r.get("TSITE") or site_from or site_to or "").strip() or None
        g = by_item.get(item)
        if not g:
            by_item[item] = {"qty": qty, "warehouse": wh}
        else:
            g["qty"] = round(g["qty"] + qty, 4)

    print({"doc_id": doc_id, "doc_type": doc_type, "ib_rows": len(rows), "line_items": len(by_item)})
    if args.dry_run or not by_item:
        cn.close()
        return 0 if by_item else 2

    i = 0
    for item, g in sorted(by_item.items()):
        i += 1
        cur.execute(
            """
            INSERT INTO stock_document_lines
              (id, stock_document_id, line_no, item_code, description, qty, warehouse, note, sort_order)
            VALUES (%s,%s,%s,%s,NULL,%s,%s,NULL,%s)
            """,
            (str(uuid.uuid4()), doc_id, i, item, g["qty"], g["warehouse"], i),
        )
    cn.commit()
    cur.close()
    cn.close()
    print({"ok": True, "lines_inserted": i, "doc_id": doc_id, "source_id": src})
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
