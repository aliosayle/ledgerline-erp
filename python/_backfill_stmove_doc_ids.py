"""Link Minerva STMOVE → ATLAS docs (WRITE ATLAS only).

Two modes:
  1) --hydrate-lines  (default, fast): fill empty stock_document_lines from
     stock_movements for Minerva stock headers (source_id set).
  2) --link-doc-ids: permanent UPDATE of stock_movements.doc_id in batches
     (optional; Statement open already resolves via JOIN at read time).

  python python/_backfill_stmove_doc_ids.py
  python python/_backfill_stmove_doc_ids.py --dry-run
  python python/_backfill_stmove_doc_ids.py --link-doc-ids --batch 5000
"""
from __future__ import annotations

import argparse
import os
import sys
import time
import uuid
from pathlib import Path

import pymysql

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


def link_family_batched(cur, cn, family: str, table: str, batch: int, dry_run: bool) -> int:
    """Update doc_id using a temp keyset of unmatched movement ids."""
    total = 0
    while True:
        cur.execute(
            f"""
            SELECT m.id, d.id AS doc_id
            FROM stock_movements m
            INNER JOIN {table} d
              ON (d.source_id = m.doc_no OR d.doc_no = m.doc_no)
            WHERE m.doc_family = %s
              AND m.doc_id IS NULL
              AND m.doc_no IS NOT NULL
              AND m.doc_no <> ''
            LIMIT %s
            """,
            (family, batch),
        )
        rows = cur.fetchall()
        if not rows:
            break
        if dry_run:
            return total + len(rows)
        # Batch update via CASE
        ids = [r[0] for r in rows]
        case_parts = []
        params: list = []
        for mid, did in rows:
            case_parts.append("WHEN %s THEN %s")
            params.extend([mid, did])
        params.extend(ids)
        cur.execute(
            f"""
            UPDATE stock_movements
            SET doc_id = CASE id {' '.join(case_parts)} END
            WHERE id IN ({','.join(['%s'] * len(ids))})
            """,
            params,
        )
        cn.commit()
        total += len(rows)
        log(f"  {family} linked +{len(rows)} (total {total})")
        if len(rows) < batch:
            break
    return total


def hydrate_stock_lines(cur, cn, dry_run: bool, limit: int | None) -> dict[str, int]:
    cur.execute(
        """
        SELECT sd.id, sd.source_id, sd.doc_no, sd.site_from, sd.site_to
        FROM stock_documents sd
        WHERE sd.source_id IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM stock_document_lines l
            WHERE l.stock_document_id = sd.id
          )
        """
        + (" LIMIT %s" if limit else ""),
        (limit,) if limit else (),
    )
    docs = cur.fetchall()
    stats = {"docs": len(docs), "lines": 0, "docs_filled": 0}
    for doc_id, source_id, doc_no, site_from, site_to in docs:
        src = str(source_id or doc_no or "").strip()
        cur.execute(
            """
            SELECT
              m.item_code,
              ROUND(GREATEST(SUM(m.qty_in), SUM(m.qty_out)), 4) AS qty,
              COALESCE(
                NULLIF(MAX(m.site_from), ''),
                NULLIF(MAX(m.site_to), ''),
                %s
              ) AS warehouse,
              MAX(NULLIF(m.note, '')) AS note
            FROM stock_movements m
            WHERE m.doc_id = %s
               OR (%s <> '' AND m.doc_family = 'stock' AND m.doc_no = %s)
            GROUP BY m.item_code
            ORDER BY MIN(m.moved_at), m.item_code
            """,
            (site_from or site_to, doc_id, src, src),
        )
        rows = cur.fetchall()
        if not rows:
            continue
        if dry_run:
            stats["lines"] += len(rows)
            stats["docs_filled"] += 1
            continue
        i = 0
        for item_code, qty, warehouse, note in rows:
            code = str(item_code or "").strip()
            if not code:
                continue
            i += 1
            cur.execute(
                """
                INSERT INTO stock_document_lines
                  (id, stock_document_id, line_no, item_code, description, qty, warehouse, note, sort_order)
                VALUES (%s,%s,%s,%s,NULL,%s,%s,%s,%s)
                """,
                (
                    str(uuid.uuid4()),
                    doc_id,
                    i,
                    code,
                    abs(float(qty or 0)),
                    warehouse or site_from or site_to,
                    note,
                    i,
                ),
            )
            stats["lines"] += 1
        if i:
            stats["docs_filled"] += 1
        if stats["docs_filled"] % 200 == 0:
            cn.commit()
            log(f"  …hydrate docs_filled={stats['docs_filled']} lines={stats['lines']}")
    if not dry_run:
        cn.commit()
    return stats


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument(
        "--link-doc-ids",
        action="store_true",
        help="Also permanently set stock_movements.doc_id (batched)",
    )
    ap.add_argument("--batch", type=int, default=5000)
    ap.add_argument("--limit-docs", type=int, default=None, help="Cap docs to hydrate")
    ap.add_argument("--skip-hydrate", action="store_true")
    args = ap.parse_args(argv)
    t0 = time.time()
    cn = atlas()
    cur = cn.cursor()

    result: dict = {"dry_run": args.dry_run}

    if args.link_doc_ids:
        result["sales_linked"] = link_family_batched(
            cur, cn, "sales", "sales_orders", args.batch, args.dry_run
        )
        result["purchase_linked"] = link_family_batched(
            cur, cn, "purchase", "purchase_orders", args.batch, args.dry_run
        )
        result["stock_linked"] = link_family_batched(
            cur, cn, "stock", "stock_documents", args.batch, args.dry_run
        )

    if not args.skip_hydrate:
        result["stock_lines"] = hydrate_stock_lines(cur, cn, args.dry_run, args.limit_docs)

    cur.close()
    cn.close()
    result["elapsed_s"] = round(time.time() - t0, 1)
    log(result)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
