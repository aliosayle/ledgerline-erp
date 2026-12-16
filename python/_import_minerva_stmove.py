"""Import Minerva STMOVE → ATLAS stock_movements (READ Minerva, WRITE ATLAS only).

STMOVE is the stock movement ledger (~2.1M rows; ID2 == ITEMS.ID).
Idempotent via UNIQUE stock_movements.source_item_id = STMOVE.ID2.

Modes:
  python python/_import_minerva_stmove.py              # full catch-up (all FTYPEs)
  python python/_import_minerva_stmove.py --delta       # only ID2 > ATLAS MAX(source_item_id)
  python python/_import_minerva_stmove.py --since-id N  # only ID2 > N
  python python/_import_minerva_stmove.py --ftype 22    # one FTYPE
  python python/_import_minerva_stmove.py --dry-run

Also upserts Minerva stock INVOICE headers (FTYPE 14/15/22/23) into
stock_documents with source_id = INVOICE.ID (confirmed, history-only).

Does NOT write to Firebird. Does NOT recompute stock_item_sites
(use _import_minerva_sites_qty.py / SITES for on-hand truth).
"""
from __future__ import annotations

import argparse
import os
import sys
import time
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any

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

BATCH = 4000

FTYPE_MAP = {
    1: ("sales", "sales_invoice"),
    2: ("sales", "sales_return"),
    3: ("purchase", "purchase_invoice"),
    4: ("purchase", "purchase_return"),
    14: ("stock", "stock_adjust_out"),
    15: ("stock", "stock_adjust_in"),
    22: ("stock", "stock_transfer"),
    23: ("stock", "stock_opening"),
}

STOCK_DOC_FTYPES = (14, 15, 22, 23)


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


def ensure_schema(cur) -> None:
    cur.execute(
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
          INDEX idx_sm_item_moved (item_code, moved_at),
          INDEX idx_sm_doc (doc_family, doc_type, doc_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        """
    )
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS stock_documents (
          id VARCHAR(36) PRIMARY KEY,
          doc_type VARCHAR(32) NOT NULL,
          status VARCHAR(24) NOT NULL DEFAULT 'draft',
          doc_no VARCHAR(32) NULL,
          doc_date DATE NULL,
          site_from VARCHAR(64) NULL,
          site_to VARCHAR(64) NULL,
          note TEXT NULL,
          posted_at DATETIME NULL,
          posted_by VARCHAR(100) NULL,
          posted_journal_id BIGINT NULL,
          created_by VARCHAR(36) NULL,
          source_id VARCHAR(64) NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          INDEX idx_sd_type_status (doc_type, status, doc_date),
          UNIQUE KEY uq_sd_source (source_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        """
    )
    cur.execute(
        """
        SELECT COUNT(*) FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'stock_documents'
          AND COLUMN_NAME = 'source_id'
        """
    )
    if cur.fetchone()[0] == 0:
        cur.execute(
            "ALTER TABLE stock_documents ADD COLUMN source_id VARCHAR(64) NULL AFTER created_by"
        )
        cur.execute(
            """
            SELECT COUNT(*) FROM information_schema.STATISTICS
            WHERE TABLE_SCHEMA = DATABASE()
              AND TABLE_NAME = 'stock_documents'
              AND INDEX_NAME = 'uq_sd_source'
            """
        )
        if cur.fetchone()[0] == 0:
            cur.execute(
                "ALTER TABLE stock_documents ADD UNIQUE KEY uq_sd_source (source_id)"
            )
    # Minerva STMOVE parity extras (SID → Client/Account, price/disc/pack/vat, inv note)
    for col, ddl in (
        ("party_account_code", "VARCHAR(64) NULL"),
        ("unit_price", "DECIMAL(18,6) NULL"),
        ("discount_pct", "DECIMAL(18,4) NULL"),
        ("pack_qty", "DECIMAL(18,4) NULL"),
        ("vat_pct", "DECIMAL(18,4) NULL"),
        ("lot_qty", "DECIMAL(18,4) NULL"),
        ("bone", "VARCHAR(64) NULL"),
        ("inv_auto_no", "VARCHAR(64) NULL"),
        ("inv_note", "VARCHAR(500) NULL"),
        ("carton_qty", "DECIMAL(18,4) NULL"),
    ):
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


def atlas_max_source_id(cur) -> int:
    cur.execute(
        """
        SELECT COALESCE(MAX(CAST(source_item_id AS UNSIGNED)), 0)
        FROM stock_movements
        WHERE source_item_id REGEXP '^[0-9]+$'
        """
    )
    return int(cur.fetchone()[0] or 0)


def row_tuple(r: dict[str, Any]) -> tuple | None:
    id2 = r.get("ID2")
    if id2 is None:
        return None
    item = str(r.get("ITEM") or "").strip()
    if not item:
        return None
    ft = int(r.get("FTYPE") or 0)
    fam, dtype = FTYPE_MAP.get(ft, ("stock", f"ftype_{ft}"))
    debit = float(r.get("DEBITQTY") or 0)
    credit = float(r.get("CREDITQTY") or 0)
    delta = debit - credit
    moved = r.get("FDATE") or datetime.now()
    doc_no = str(r.get("ID") or "").strip()[:64] or None
    site = str(r.get("SITE") or "").strip()[:64] or None
    tsite = str(r.get("TSITE") or "").strip()[:64] or None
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
    return (
        str(uuid.uuid4()),
        item,
        moved,
        debit if debit > 0 else 0.0,
        credit if credit > 0 else 0.0,
        delta,
        fam,
        dtype,
        doc_no,
        site,
        tsite,
        "minerva STMOVE",
        str(int(id2)),
        sid,
        price_f,
        disc_f,
        pack_f,
        vat_f,
        auto_s,
    )


# INSERT IGNORE keeps ATLAS-native rows (no source_item_id) untouched and is
# idempotent on UNIQUE(source_item_id). Re-runs skip existing Minerva keys.
INSERT_SQL = """
INSERT IGNORE INTO stock_movements (
  id, item_code, moved_at, qty_in, qty_out, qty_delta,
  doc_family, doc_type, doc_no, site_from, site_to, note, source_item_id,
  party_account_code, unit_price, discount_pct, pack_qty, vat_pct, inv_auto_no
) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
"""


def fetch_keyset(
    ibc, ftype: int | None, after_id: int, batch: int
) -> list[dict]:
    """Keyset pagination: WHERE ID2 > last ORDER BY ID2 ROWS 1 TO batch."""
    where = ["ID2 > ?"]
    params: list[Any] = [after_id]
    if ftype is not None:
        where.append("FTYPE = ?")
        params.append(ftype)
    sql = (
        f"SELECT ID2, ID, FTYPE, FDATE, ITEM, SITE, TSITE, DEBITQTY, CREDITQTY, "
        f"SID, PRICE, DISCOUNT, PACK, VAT, AUTONO "
        f"FROM STMOVE WHERE {' AND '.join(where)} "
        f"ORDER BY ID2 ROWS 1 TO {int(batch)}"
    )
    ibc.execute(sql, params)
    cols = [c[0].upper() for c in ibc.description]
    return [dict(zip(cols, r)) for r in ibc.fetchall()]


def import_stmove(
    *,
    dry_run: bool = False,
    delta: bool = False,
    since_id: int | None = None,
    ftype: int | None = None,
    limit: int | None = None,
    skip_docs: bool = False,
) -> dict[str, Any]:
    t0 = time.time()
    cn = atlas()
    cur = cn.cursor()
    ensure_schema(cur)
    cn.commit()

    watermark = 0
    if since_id is not None:
        watermark = int(since_id)
    elif delta:
        watermark = atlas_max_source_id(cur)
    log(f"watermark ID2 > {watermark}  ftype={ftype or 'ALL'}  dry_run={dry_run}")

    ib = connect_readonly(timeout=180)
    ibc = ib.cursor()

    skipped = scanned = 0
    cur.execute("SELECT COUNT(*) FROM stock_movements")
    before_total = int(cur.fetchone()[0] or 0)
    log(f"ATLAS stock_movements before={before_total}")

    def flush(batch: list[tuple]) -> None:
        if not batch or dry_run:
            return
        cur.executemany(INSERT_SQL, batch)
        cn.commit()

    batch: list[tuple] = []
    cursor_id = watermark
    while True:
        if limit is not None and scanned >= limit:
            break
        take = BATCH
        if limit is not None:
            take = min(BATCH, limit - scanned)
        try:
            rows = fetch_keyset(ibc, ftype, cursor_id, take)
        except Exception as e:
            log(f"chunk fail after_id={cursor_id}: {e}")
            break
        if not rows:
            break
        for r in rows:
            scanned += 1
            try:
                cursor_id = max(cursor_id, int(r["ID2"]))
            except (TypeError, ValueError, KeyError):
                pass
            tup = row_tuple(r)
            if not tup:
                skipped += 1
                continue
            batch.append(tup)
            if len(batch) >= BATCH:
                flush(batch)
                batch = []
                log(
                    f"  …scanned={scanned} skip={skipped} "
                    f"cursor_id={cursor_id} ({time.time()-t0:.0f}s)"
                )
        if len(rows) < take:
            break

    if batch:
        flush(batch)

    cur.execute("SELECT COUNT(*) FROM stock_movements")
    after_total = int(cur.fetchone()[0] or 0)
    inserted = max(0, after_total - before_total)

    docs_upserted = 0
    if not dry_run and not skip_docs:
        docs_upserted = import_stock_docs(ibc, cur, cn)

    cur.execute("SELECT COUNT(*) FROM stock_movements")
    total = cur.fetchone()[0]
    cur.execute(
        "SELECT COUNT(*) FROM stock_movements WHERE source_item_id IS NOT NULL"
    )
    sourced = cur.fetchone()[0]
    cur.execute(
        """
        SELECT COALESCE(MAX(CAST(source_item_id AS UNSIGNED)), 0)
        FROM stock_movements WHERE source_item_id REGEXP '^[0-9]+$'
        """
    )
    max_sid = cur.fetchone()[0]
    ibc.execute("SELECT MAX(ID2) FROM STMOVE")
    ib_max = ibc.fetchone()[0]
    ib.close()
    cur.close()
    cn.close()

    stats = {
        "scanned": scanned,
        "inserted": inserted,
        "skipped": skipped,
        "stock_docs_upserted": docs_upserted,
        "movements_total": total,
        "movements_sourced": sourced,
        "max_source_item_id": int(max_sid or 0),
        "ib_max_id2": int(ib_max or 0),
        "elapsed_s": round(time.time() - t0, 1),
        "dry_run": dry_run,
        "watermark": watermark,
        "cursor_id": cursor_id,
    }
    log(f"DONE {stats}")
    return stats


def import_stock_docs(ibc, cur, cn) -> int:
    """Upsert Minerva stock INVOICE headers → stock_documents (source_id)."""
    ibc.execute(
        """
        SELECT ID, FTYPE, FDATE, SITE, TSITE
        FROM INVOICE
        WHERE FTYPE IN (14, 15, 22, 23)
        """
    )
    cols = [c[0].upper() for c in ibc.description]
    rows = [dict(zip(cols, r)) for r in ibc.fetchall()]
    log(f"stock INVOICE headers: {len(rows)}")
    n = 0
    for r in rows:
        src = str(r.get("ID") or "").strip()
        if not src:
            continue
        ft = int(r.get("FTYPE") or 0)
        _fam, dtype = FTYPE_MAP.get(ft, ("stock", f"ftype_{ft}"))
        doc_date = r.get("FDATE")
        site = str(r.get("SITE") or "").strip()[:64] or None
        tsite = str(r.get("TSITE") or "").strip()[:64] or None
        cur.execute(
            """
            INSERT INTO stock_documents (
              id, doc_type, status, doc_no, doc_date, site_from, site_to,
              note, posted_at, posted_by, source_id
            ) VALUES (%s,%s,'confirmed',%s,%s,%s,%s,%s,%s,'minerva',%s)
            ON DUPLICATE KEY UPDATE
              doc_type=IF(stock_documents.source_id IS NULL,
                          stock_documents.doc_type, VALUES(doc_type)),
              doc_date=IF(stock_documents.source_id IS NULL,
                          stock_documents.doc_date, VALUES(doc_date)),
              site_from=IF(stock_documents.source_id IS NULL,
                           stock_documents.site_from, VALUES(site_from)),
              site_to=IF(stock_documents.source_id IS NULL,
                         stock_documents.site_to, VALUES(site_to)),
              status=IF(stock_documents.source_id IS NULL,
                        stock_documents.status, VALUES(status)),
              posted_by=IF(stock_documents.source_id IS NULL,
                           stock_documents.posted_by, VALUES(posted_by)),
              note=IF(stock_documents.source_id IS NULL,
                      stock_documents.note, VALUES(note))
            """,
            (
                str(uuid.uuid4()),
                dtype,
                src[:32],
                doc_date,
                site,
                tsite,
                "minerva INVOICE",
                doc_date,
                src,
            ),
        )
        n += 1
        if n % 2000 == 0:
            cn.commit()
            log(f"  …stock docs {n}")
    cn.commit()
    return n


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Minerva STMOVE → ATLAS stock_movements")
    ap.add_argument("--delta", action="store_true", help="Only ID2 > ATLAS max source_item_id")
    ap.add_argument("--since-id", type=int, default=None, help="Only ID2 > N")
    ap.add_argument("--ftype", type=int, default=None, help="Single FTYPE filter")
    ap.add_argument("--limit", type=int, default=None, help="Cap scanned rows (smoke)")
    ap.add_argument("--skip-docs", action="store_true", help="Skip INVOICE→stock_documents")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args(argv)
    try:
        import_stmove(
            dry_run=args.dry_run,
            delta=args.delta,
            since_id=args.since_id,
            ftype=args.ftype,
            limit=args.limit,
            skip_docs=args.skip_docs,
        )
        return 0
    except Exception as e:
        log(f"FAIL: {e}")
        raise


if __name__ == "__main__":
    import os as _os

    code = 1
    try:
        code = main()
    finally:
        _os._exit(code)
