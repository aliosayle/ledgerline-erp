"""Bulk Minerva STMOVE → ATLAS stock_movements via temp TSV + LOAD DATA.

Faster than row-wise ODBC→INSERT for the ~2.1M full catch-up.
Idempotent: INSERT IGNORE on UNIQUE(source_item_id).

  python python/_import_minerva_stmove_bulk.py
  python python/_import_minerva_stmove_bulk.py --delta
  python python/_import_minerva_stmove_bulk.py --since-id N
  python python/_import_minerva_stmove_bulk.py --skip-docs
"""
from __future__ import annotations

import argparse
import csv
import os
import sys
import tempfile
import time
import uuid
from datetime import datetime
from pathlib import Path

import pymysql

sys.path.insert(0, str(Path(__file__).resolve().parent))
from minerva_ib_ro import connect_readonly
from _import_minerva_stmove import (  # noqa: E402
    FTYPE_MAP,
    atlas,
    atlas_max_source_id,
    ensure_schema,
    import_stock_docs,
    log,
)

FETCH = 20000


def fmt_dt(v) -> str:
    if v is None:
        return datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    if hasattr(v, "strftime"):
        return v.strftime("%Y-%m-%d %H:%M:%S")
    return str(v)[:19]


def export_tsv(path: Path, watermark: int, ftype: int | None, limit: int | None) -> int:
    ib = connect_readonly(timeout=180)
    ibc = ib.cursor()
    cursor_id = watermark
    written = 0
    t0 = time.time()
    with path.open("w", encoding="utf-8", newline="") as f:
        w = csv.writer(f, delimiter="\t", lineterminator="\n", quoting=csv.QUOTE_MINIMAL)
        while True:
            if limit is not None and written >= limit:
                break
            take = FETCH
            if limit is not None:
                take = min(FETCH, limit - written)
            where = ["ID2 > ?"]
            params: list = [cursor_id]
            if ftype is not None:
                where.append("FTYPE = ?")
                params.append(ftype)
            sql = (
                f"SELECT ID2, ID, FTYPE, FDATE, ITEM, SITE, TSITE, DEBITQTY, CREDITQTY, "
                f"SID, PRICE, DISCOUNT, PACK, VAT, AUTONO "
                f"FROM STMOVE WHERE {' AND '.join(where)} "
                f"ORDER BY ID2 ROWS 1 TO {int(take)}"
            )
            ibc.execute(sql, params)
            rows = ibc.fetchall()
            if not rows:
                break
            for r in rows:
                (
                    id2,
                    doc_id,
                    ft,
                    fdate,
                    item,
                    site,
                    tsite,
                    debit,
                    credit,
                    sid,
                    price,
                    disc,
                    pack,
                    vat,
                    auto,
                ) = r
                item_s = str(item or "").strip()
                if not item_s or id2 is None:
                    continue
                try:
                    cursor_id = max(cursor_id, int(id2))
                except (TypeError, ValueError):
                    continue
                ft_i = int(ft or 0)
                fam, dtype = FTYPE_MAP.get(ft_i, ("stock", f"ftype_{ft_i}"))
                d = float(debit or 0)
                c = float(credit or 0)
                auto_s = ""
                try:
                    if auto is not None and str(auto).strip() != "":
                        auto_s = str(int(auto))
                except (TypeError, ValueError):
                    auto_s = str(auto or "")[:64]
                w.writerow(
                    [
                        str(uuid.uuid4()),
                        item_s,
                        fmt_dt(fdate),
                        d if d > 0 else 0,
                        c if c > 0 else 0,
                        d - c,
                        fam,
                        dtype,
                        str(doc_id or "").strip()[:64],
                        str(site or "").strip()[:64],
                        str(tsite or "").strip()[:64],
                        "minerva STMOVE",
                        str(int(id2)),
                        str(sid or "").strip()[:64],
                        price if price is not None else "",
                        disc if disc is not None else "",
                        pack if pack is not None else "",
                        vat if vat is not None else "",
                        auto_s,
                    ]
                )
                written += 1
            log(f"  export …{written} cursor={cursor_id} ({time.time()-t0:.0f}s)")
            if len(rows) < take:
                break
    ib.close()
    return written


def load_tsv(path: Path) -> int:
    cn = atlas()
    cur = cn.cursor()
    ensure_schema(cur)
    cn.commit()
    cur.execute("SELECT COUNT(*) FROM stock_movements")
    before = int(cur.fetchone()[0] or 0)

    # LOCAL INFILE may be disabled; fall back to LOAD DATA with server path
    # Use pymysql + LOAD DATA LOCAL if allowed.
    abs_path = str(path.resolve()).replace("\\", "/")
    sql = f"""
    LOAD DATA LOCAL INFILE %s
    INTO TABLE stock_movements
    CHARACTER SET utf8mb4
    FIELDS TERMINATED BY '\\t'
    LINES TERMINATED BY '\\n'
    (id, item_code, moved_at, qty_in, qty_out, qty_delta,
     doc_family, doc_type, doc_no, site_from, site_to, note, source_item_id,
     party_account_code, unit_price, discount_pct, pack_qty, vat_pct, inv_auto_no)
    """
    # Empty strings → NULL for nullable site cols via SET
    # Keep simple; empty site becomes ''
    try:
        cur.execute("SET SESSION foreign_key_checks=0")
        n = cur.execute(sql, (abs_path,))
        cn.commit()
        log(f"LOAD DATA affected≈{n}")
    except Exception as e:
        log(f"LOAD DATA LOCAL failed ({e}); falling back to batched INSERT IGNORE")
        cn.rollback()
        batch = []
        inserted_est = 0
        with path.open(encoding="utf-8", newline="") as f:
            for row in csv.reader(f, delimiter="\t"):
                if len(row) < 13:
                    continue
                # blank sites → None
                site_from = row[9] or None
                site_to = row[10] or None

                def num_or_none(v):
                    s = (v or "").strip()
                    if s == "":
                        return None
                    try:
                        return float(s)
                    except ValueError:
                        return None

                batch.append(
                    (
                        row[0],
                        row[1],
                        row[2],
                        row[3],
                        row[4],
                        row[5],
                        row[6],
                        row[7],
                        row[8] or None,
                        site_from,
                        site_to,
                        row[11],
                        row[12],
                        (row[13].strip()[:64] if len(row) > 13 and row[13].strip() else None),
                        num_or_none(row[14] if len(row) > 14 else None),
                        num_or_none(row[15] if len(row) > 15 else None),
                        num_or_none(row[16] if len(row) > 16 else None),
                        num_or_none(row[17] if len(row) > 17 else None),
                        (row[18].strip()[:64] if len(row) > 18 and row[18].strip() else None),
                    )
                )
                if len(batch) >= 5000:
                    cur.executemany(
                        """
                        INSERT IGNORE INTO stock_movements (
                          id, item_code, moved_at, qty_in, qty_out, qty_delta,
                          doc_family, doc_type, doc_no, site_from, site_to, note, source_item_id,
                          party_account_code, unit_price, discount_pct, pack_qty, vat_pct, inv_auto_no
                        ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                        """,
                        batch,
                    )
                    cn.commit()
                    inserted_est += len(batch)
                    batch = []
                    log(f"  insert …{inserted_est}")
            if batch:
                cur.executemany(
                    """
                    INSERT IGNORE INTO stock_movements (
                      id, item_code, moved_at, qty_in, qty_out, qty_delta,
                      doc_family, doc_type, doc_no, site_from, site_to, note, source_item_id,
                      party_account_code, unit_price, discount_pct, pack_qty, vat_pct, inv_auto_no
                    ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                    """,
                    batch,
                )
                cn.commit()

    cur.execute("SELECT COUNT(*) FROM stock_movements")
    after = int(cur.fetchone()[0] or 0)
    cur.close()
    cn.close()
    return after - before


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--delta", action="store_true")
    ap.add_argument("--since-id", type=int, default=None)
    ap.add_argument("--ftype", type=int, default=None)
    ap.add_argument("--limit", type=int, default=None)
    ap.add_argument("--skip-docs", action="store_true")
    ap.add_argument("--keep-tsv", action="store_true")
    args = ap.parse_args(argv)

    t0 = time.time()
    cn = atlas()
    cur = cn.cursor()
    ensure_schema(cur)
    cn.commit()
    watermark = 0
    if args.since_id is not None:
        watermark = int(args.since_id)
    elif args.delta:
        watermark = atlas_max_source_id(cur)
    cur.close()
    cn.close()
    log(f"bulk STMOVE import watermark ID2 > {watermark}")

    tmp = Path(tempfile.gettempdir()) / f"atlas_stmove_{int(time.time())}.tsv"
    try:
        n = export_tsv(tmp, watermark, args.ftype, args.limit)
        log(f"exported {n} rows → {tmp} ({tmp.stat().st_size/1e6:.1f} MB)")
        if n == 0:
            log("nothing to import")
        else:
            # Enable local_infile for this connection
            os.environ.setdefault("MYSQL_CLIENT_FLAGS", "")
            added = load_tsv(tmp)
            log(f"net new movements ≈ {added}")
    finally:
        if not args.keep_tsv and tmp.exists():
            try:
                tmp.unlink()
            except OSError:
                pass

    if not args.skip_docs:
        cn = atlas()
        cur = cn.cursor()
        ib = connect_readonly(timeout=120)
        ibc = ib.cursor()
        docs = import_stock_docs(ibc, cur, cn)
        ib.close()
        cur.close()
        cn.close()
        log(f"stock_docs upserted {docs}")

    cn = atlas()
    cur = cn.cursor()
    cur.execute("SELECT COUNT(*) FROM stock_movements")
    total = cur.fetchone()[0]
    cur.execute(
        "SELECT COUNT(*) FROM stock_movements WHERE source_item_id IS NOT NULL"
    )
    sourced = cur.fetchone()[0]
    cur.execute(
        """
        SELECT COALESCE(MAX(CAST(source_item_id AS UNSIGNED)),0)
        FROM stock_movements WHERE source_item_id REGEXP '^[0-9]+$'
        """
    )
    mx = cur.fetchone()[0]
    cur.close()
    cn.close()
    log(
        f"DONE total={total} sourced={sourced} max_source={mx} "
        f"elapsed={time.time()-t0:.0f}s"
    )
    return 0


if __name__ == "__main__":
    import os as _os

    code = 1
    try:
        code = main()
    finally:
        _os._exit(code)
