"""Import Minerva depots/warehouses → ATLAS + backfill SI warehouse (ALIOSS RO).

Sources (Firebird, read-only ALIOSS):
  - ALLSTOCK           → stock_sites (site_code=ID, site_name=SITE, place→warehouse_code)
  - INVOICE.SITE       → sales_orders.warehouse   (source_id = INVOICE.ID)
  - ITEMS.SITE         → sales_order_lines.warehouse (line source_id = ITEMS.ID)

Writes ATLAS MariaDB only. Never writes Firebird.

Usage:
  python python/_import_minerva_depots.py              # stock_sites + SI backfill
  python python/_import_minerva_depots.py --sites-only
  python python/_import_minerva_depots.py --si-only
  python python/_import_minerva_depots.py --dry-run
  python python/_import_minerva_depots.py --limit-si 500
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import uuid
from pathlib import Path

import pymysql

sys.path.insert(0, str(Path(__file__).resolve().parent))
from minerva_ib_ro import connect_readonly

ROOT = Path(__file__).resolve().parents[1]
for env_path in (ROOT / "backend" / ".env", ROOT / "python" / ".env.minerva", ROOT / ".env"):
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


def atlas_connect():
    return pymysql.connect(
        host=os.environ.get("DB_HOST", "localhost"),
        user=os.environ.get("DB_USER", "root"),
        password=os.environ.get("DB_PASSWORD", ""),
        database=os.environ.get("DB_NAME", "ledgerline_erp"),
        port=int(os.environ.get("DB_PORT", "3306")),
        autocommit=False,
        charset="utf8mb4",
    )


def s(v) -> str:
    if v is None:
        return ""
    return str(v).strip()


def ensure_schema(cur) -> None:
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS stock_sites (
          id VARCHAR(36) NOT NULL,
          site_code VARCHAR(64) NOT NULL,
          site_name VARCHAR(120) NOT NULL,
          warehouse_code VARCHAR(32) NULL,
          source VARCHAR(32) NULL,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          sort_order INT NOT NULL DEFAULT 0,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          UNIQUE KEY uq_stock_sites_code (site_code),
          UNIQUE KEY uq_stock_sites_name (site_name),
          INDEX idx_stock_sites_active_sort (is_active, sort_order, site_name)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        """
    )


def upsert_allstock(cur, rows: list[dict], dry_run: bool) -> dict:
    """Upsert ALLSTOCK into stock_sites. Prefer ALLSTOCK names (Minerva Facture labels)."""
    inserted = updated = skipped = 0
    for i, r in enumerate(rows):
        code = s(r.get("ID"))
        name = s(r.get("SITE"))
        place = s(r.get("PLACE")) or None
        if not code or not name:
            skipped += 1
            continue
        sort_order = (i + 1) * 10
        # Avoid unique name collisions across different codes
        display = name
        cur.execute(
            "SELECT site_code FROM stock_sites WHERE site_name=%s AND site_code<>%s LIMIT 1",
            (display, code),
        )
        if cur.fetchone():
            display = f"{name} ({code})"

        cur.execute(
            "SELECT id, site_name, warehouse_code, source FROM stock_sites WHERE site_code=%s LIMIT 1",
            (code,),
        )
        existing = cur.fetchone()
        if existing:
            if dry_run:
                updated += 1
                continue
            cur.execute(
                """
                UPDATE stock_sites
                SET site_name=%s, warehouse_code=%s, source='minerva-allstock',
                    is_active=1, sort_order=%s
                WHERE site_code=%s
                """,
                (display, place, sort_order, code),
            )
            updated += 1
        else:
            if dry_run:
                inserted += 1
                continue
            cur.execute(
                """
                INSERT INTO stock_sites
                  (id, site_code, site_name, warehouse_code, source, is_active, sort_order)
                VALUES (%s,%s,%s,%s,'minerva-allstock',1,%s)
                """,
                (str(uuid.uuid4()), code, display, place, sort_order),
            )
            inserted += 1
    return {
        "allstock_rows": len(rows),
        "inserted": inserted,
        "updated": updated,
        "skipped": skipped,
    }


def backfill_si_headers(ibc, cur, *, dry_run: bool, limit: int | None) -> dict:
    """INVOICE.SITE → sales_orders.warehouse via temp table join (source_id = INVOICE.ID)."""
    cur.execute(
        """
        SELECT COUNT(*) FROM sales_orders
        WHERE doc_type = 'sales_invoice'
          AND source_id IS NOT NULL AND TRIM(source_id) <> ''
          AND (warehouse IS NULL OR TRIM(warehouse) = '')
        """
    )
    needed = int(cur.fetchone()[0])
    print(f"[si-hdr] blank warehouse headers needing SITE: {needed}")
    if needed == 0:
        return {"headers_needed": 0, "headers_updated": 0, "invoice_loaded": 0}

    cur.execute("DROP TEMPORARY TABLE IF EXISTS tmp_inv_site")
    cur.execute(
        """
        CREATE TEMPORARY TABLE tmp_inv_site (
          source_id VARCHAR(64) NOT NULL PRIMARY KEY,
          site_code VARCHAR(64) NOT NULL
        ) ENGINE=InnoDB
        """
    )

    ibc.execute("SELECT ID, SITE FROM INVOICE WHERE FTYPE = 1 AND SITE IS NOT NULL")
    loaded = 0
    batch: list[tuple[str, str]] = []
    while True:
        rows = ibc.fetchmany(3000)
        if not rows:
            break
        for inv_id, site in rows:
            mid, site_code = s(inv_id), s(site)
            if not mid or not site_code:
                continue
            batch.append((mid[:64], site_code[:64]))
            if len(batch) >= 1000:
                cur.executemany(
                    "INSERT IGNORE INTO tmp_inv_site (source_id, site_code) VALUES (%s,%s)",
                    batch,
                )
                loaded += len(batch)
                batch.clear()
                if loaded % 20000 < 1000:
                    print(f"[si-hdr] loaded INVOICE sites {loaded}")
    if batch:
        cur.executemany(
            "INSERT IGNORE INTO tmp_inv_site (source_id, site_code) VALUES (%s,%s)",
            batch,
        )
        loaded += len(batch)
    print(f"[si-hdr] INVOICE SITE rows loaded: {loaded}")

    if dry_run:
        cur.execute(
            """
            SELECT COUNT(*)
            FROM sales_orders so
            JOIN tmp_inv_site t ON t.source_id = so.source_id
            WHERE so.doc_type = 'sales_invoice'
              AND (so.warehouse IS NULL OR TRIM(so.warehouse) = '')
            """
        )
        matched = int(cur.fetchone()[0])
        return {
            "headers_needed": needed,
            "headers_updated": 0,
            "headers_would_update": matched,
            "invoice_loaded": loaded,
        }

    sql = """
        UPDATE sales_orders so
        JOIN tmp_inv_site t ON t.source_id = so.source_id
        SET so.warehouse = t.site_code
        WHERE so.doc_type = 'sales_invoice'
          AND (so.warehouse IS NULL OR TRIM(so.warehouse) = '')
        """
    if limit:
        # Update a capped set via nested ids
        cur.execute(
            """
            SELECT so.id
            FROM sales_orders so
            JOIN tmp_inv_site t ON t.source_id = so.source_id
            WHERE so.doc_type = 'sales_invoice'
              AND (so.warehouse IS NULL OR TRIM(so.warehouse) = '')
            LIMIT %s
            """,
            (limit,),
        )
        ids = [r[0] for r in cur.fetchall()]
        if not ids:
            updated = 0
        else:
            ph = ",".join(["%s"] * len(ids))
            cur.execute(
                f"""
                UPDATE sales_orders so
                JOIN tmp_inv_site t ON t.source_id = so.source_id
                SET so.warehouse = t.site_code
                WHERE so.id IN ({ph})
                """,
                ids,
            )
            updated = cur.rowcount
    else:
        cur.execute(sql)
        updated = cur.rowcount
    cur.connection.commit()
    return {
        "headers_needed": needed,
        "headers_updated": int(updated),
        "invoice_loaded": loaded,
    }


def backfill_inherit_header_warehouse(cur, *, dry_run: bool, limit: int | None) -> dict:
    """Fill blank SI lines from header warehouse when Minerva header SITE is known.

    Covers stale/wrong line source_id (ATLAS ITEMS.ID ≠ live Minerva ID) where
    INVOICE.SITE was already backfilled onto the header. Does not invent sites
    for ATLAS-native docs (no source_id on header).
    """
    cur.execute(
        """
        SELECT COUNT(*)
        FROM sales_order_lines sol
        JOIN sales_orders so ON so.id = sol.sales_order_id
        WHERE so.doc_type = 'sales_invoice'
          AND so.source_id IS NOT NULL AND TRIM(so.source_id) <> ''
          AND so.warehouse IS NOT NULL AND TRIM(so.warehouse) <> ''
          AND (sol.warehouse IS NULL OR TRIM(sol.warehouse) = '')
        """
    )
    needed = int(cur.fetchone()[0])
    print(f"[si-inherit] blank lines with filled Minerva header: {needed}")
    if needed == 0:
        return {"lines_needed": 0, "lines_updated": 0}

    if dry_run:
        return {"lines_needed": needed, "lines_updated": 0, "lines_would_update": needed}

    if limit:
        cur.execute(
            """
            SELECT sol.id
            FROM sales_order_lines sol
            JOIN sales_orders so ON so.id = sol.sales_order_id
            WHERE so.doc_type = 'sales_invoice'
              AND so.source_id IS NOT NULL AND TRIM(so.source_id) <> ''
              AND so.warehouse IS NOT NULL AND TRIM(so.warehouse) <> ''
              AND (sol.warehouse IS NULL OR TRIM(sol.warehouse) = '')
            LIMIT %s
            """,
            (limit,),
        )
        ids = [r[0] for r in cur.fetchall()]
        updated = 0
        for i in range(0, len(ids), 500):
            part = ids[i : i + 500]
            ph = ",".join(["%s"] * len(part))
            cur.execute(
                f"""
                UPDATE sales_order_lines sol
                JOIN sales_orders so ON so.id = sol.sales_order_id
                SET sol.warehouse = so.warehouse
                WHERE sol.id IN ({ph})
                """,
                part,
            )
            updated += cur.rowcount
    else:
        cur.execute(
            """
            UPDATE sales_order_lines sol
            JOIN sales_orders so ON so.id = sol.sales_order_id
            SET sol.warehouse = so.warehouse
            WHERE so.doc_type = 'sales_invoice'
              AND so.source_id IS NOT NULL AND TRIM(so.source_id) <> ''
              AND so.warehouse IS NOT NULL AND TRIM(so.warehouse) <> ''
              AND (sol.warehouse IS NULL OR TRIM(sol.warehouse) = '')
            """
        )
        updated = cur.rowcount
    cur.connection.commit()
    return {"lines_needed": needed, "lines_updated": int(updated)}


def leftover_breakdown(cur) -> dict:
    """Classify remaining blank SI warehouses (native vs Minerva-sourced)."""
    cur.execute(
        """
        SELECT
          SUM(CASE WHEN source_id IS NULL OR TRIM(source_id)='' THEN 1 ELSE 0 END) native,
          SUM(CASE WHEN source_id IS NOT NULL AND TRIM(source_id)<>'' THEN 1 ELSE 0 END) with_src
        FROM sales_orders
        WHERE doc_type='sales_invoice'
          AND (warehouse IS NULL OR TRIM(warehouse)='')
        """
    )
    hn, hs = cur.fetchone()
    cur.execute(
        """
        SELECT
          SUM(CASE WHEN so.source_id IS NULL OR TRIM(so.source_id)='' THEN 1 ELSE 0 END) native_hdr,
          SUM(CASE WHEN so.source_id IS NOT NULL AND TRIM(so.source_id)<>''
                    AND (sol.source_id IS NULL OR TRIM(sol.source_id)='') THEN 1 ELSE 0 END) minerva_hdr_no_line_src,
          SUM(CASE WHEN so.source_id IS NOT NULL AND TRIM(so.source_id)<>''
                    AND sol.source_id IS NOT NULL AND TRIM(sol.source_id)<>'' THEN 1 ELSE 0 END) with_line_src
        FROM sales_order_lines sol
        JOIN sales_orders so ON so.id = sol.sales_order_id
        WHERE so.doc_type='sales_invoice'
          AND (sol.warehouse IS NULL OR TRIM(sol.warehouse)='')
        """
    )
    ln, lm, ls = cur.fetchone()
    cur.execute(
        """
        SELECT so.doc_no, so.source_id
        FROM sales_orders so
        WHERE so.doc_type='sales_invoice'
          AND (so.warehouse IS NULL OR TRIM(so.warehouse)='')
          AND (so.source_id IS NULL OR TRIM(so.source_id)='')
        ORDER BY so.doc_no
        LIMIT 20
        """
    )
    native_hdrs = [{"doc_no": a, "source_id": b} for a, b in cur.fetchall()]
    return {
        "blank_headers_native": int(hn or 0),
        "blank_headers_with_source_id": int(hs or 0),
        "blank_lines_native_header": int(ln or 0),
        "blank_lines_minerva_header_no_line_src": int(lm or 0),
        "blank_lines_with_line_source_id": int(ls or 0),
        "native_blank_headers_sample": native_hdrs,
    }


def backfill_si_lines(ibc, cur, *, dry_run: bool, limit: int | None) -> dict:
    """ITEMS.SITE → sales_order_lines.warehouse via temp table (source_id = ITEMS.ID)."""
    cur.execute(
        """
        SELECT COUNT(*)
        FROM sales_order_lines sol
        JOIN sales_orders so ON so.id = sol.sales_order_id
        WHERE so.doc_type = 'sales_invoice'
          AND so.source_id IS NOT NULL AND TRIM(so.source_id) <> ''
          AND sol.source_id IS NOT NULL AND TRIM(sol.source_id) <> ''
          AND (sol.warehouse IS NULL OR TRIM(sol.warehouse) = '')
        """
    )
    needed = int(cur.fetchone()[0])
    print(f"[si-line] blank warehouse lines needing SITE: {needed}")
    if needed == 0:
        return {"lines_needed": 0, "lines_updated": 0, "items_loaded": 0}

    cur.execute("DROP TEMPORARY TABLE IF EXISTS tmp_item_site")
    cur.execute(
        """
        CREATE TEMPORARY TABLE tmp_item_site (
          source_id VARCHAR(64) NOT NULL PRIMARY KEY,
          site_code VARCHAR(64) NOT NULL
        ) ENGINE=InnoDB
        """
    )

    ibc.execute("SELECT ID, SITE FROM ITEMS WHERE FTYPE = 1 AND SITE IS NOT NULL")
    loaded = 0
    batch: list[tuple[str, str]] = []
    while True:
        rows = ibc.fetchmany(5000)
        if not rows:
            break
        for item_id, site in rows:
            lid, site_code = s(item_id), s(site)
            if not lid or not site_code:
                continue
            batch.append((lid[:64], site_code[:64]))
            if len(batch) >= 2000:
                cur.executemany(
                    "INSERT IGNORE INTO tmp_item_site (source_id, site_code) VALUES (%s,%s)",
                    batch,
                )
                loaded += len(batch)
                batch.clear()
                if loaded % 100000 < 2000:
                    print(f"[si-line] loaded ITEMS sites {loaded}")
                    cur.connection.commit()
    if batch:
        cur.executemany(
            "INSERT IGNORE INTO tmp_item_site (source_id, site_code) VALUES (%s,%s)",
            batch,
        )
        loaded += len(batch)
    cur.connection.commit()
    print(f"[si-line] ITEMS SITE rows loaded: {loaded}")

    if dry_run:
        cur.execute(
            """
            SELECT COUNT(*)
            FROM sales_order_lines sol
            JOIN sales_orders so ON so.id = sol.sales_order_id
            JOIN tmp_item_site t ON t.source_id = sol.source_id
            WHERE so.doc_type = 'sales_invoice'
              AND (sol.warehouse IS NULL OR TRIM(sol.warehouse) = '')
            """
        )
        matched = int(cur.fetchone()[0])
        return {
            "lines_needed": needed,
            "lines_updated": 0,
            "lines_would_update": matched,
            "items_loaded": loaded,
        }

    if limit:
        cur.execute(
            """
            SELECT sol.id
            FROM sales_order_lines sol
            JOIN sales_orders so ON so.id = sol.sales_order_id
            JOIN tmp_item_site t ON t.source_id = sol.source_id
            WHERE so.doc_type = 'sales_invoice'
              AND (sol.warehouse IS NULL OR TRIM(sol.warehouse) = '')
            LIMIT %s
            """,
            (limit,),
        )
        ids = [r[0] for r in cur.fetchall()]
        if not ids:
            updated = 0
        else:
            # chunk updates
            updated = 0
            for i in range(0, len(ids), 500):
                part = ids[i : i + 500]
                ph = ",".join(["%s"] * len(part))
                cur.execute(
                    f"""
                    UPDATE sales_order_lines sol
                    JOIN tmp_item_site t ON t.source_id = sol.source_id
                    SET sol.warehouse = t.site_code
                    WHERE sol.id IN ({ph})
                    """,
                    part,
                )
                updated += cur.rowcount
    else:
        cur.execute(
            """
            UPDATE sales_order_lines sol
            JOIN sales_orders so ON so.id = sol.sales_order_id
            JOIN tmp_item_site t ON t.source_id = sol.source_id
            SET sol.warehouse = t.site_code
            WHERE so.doc_type = 'sales_invoice'
              AND (sol.warehouse IS NULL OR TRIM(sol.warehouse) = '')
            """
        )
        updated = cur.rowcount
    cur.connection.commit()
    return {
        "lines_needed": needed,
        "lines_updated": int(updated),
        "items_loaded": loaded,
    }


def counts(cur) -> dict:
    cur.execute("SELECT COUNT(*) FROM stock_sites")
    sites = cur.fetchone()[0]
    cur.execute(
        "SELECT source, COUNT(*) c FROM stock_sites GROUP BY source ORDER BY c DESC"
    )
    by_source = {s(a): int(b) for a, b in cur.fetchall()}
    cur.execute(
        """
        SELECT COUNT(*) total,
               SUM(warehouse IS NULL OR TRIM(warehouse)='') blank,
               SUM(warehouse IS NOT NULL AND TRIM(warehouse)<>'') filled
        FROM sales_orders WHERE doc_type='sales_invoice'
        """
    )
    ht, hb, hf = cur.fetchone()
    cur.execute(
        """
        SELECT COUNT(*) total,
               SUM(sol.warehouse IS NULL OR TRIM(sol.warehouse)='') blank,
               SUM(sol.warehouse IS NOT NULL AND TRIM(sol.warehouse)<>'') filled
        FROM sales_order_lines sol
        JOIN sales_orders so ON so.id = sol.sales_order_id
        WHERE so.doc_type='sales_invoice'
        """
    )
    lt, lb, lf = cur.fetchone()
    return {
        "stock_sites": int(sites),
        "stock_sites_by_source": by_source,
        "si_headers": {"total": int(ht), "blank": int(hb or 0), "filled": int(hf or 0)},
        "si_lines": {"total": int(lt), "blank": int(lb or 0), "filled": int(lf or 0)},
    }


def sample_proof(cur) -> list[dict]:
    cur.execute(
        """
        SELECT so.id, so.doc_no, so.warehouse hdr,
               sol.line_no, sol.item_code, sol.warehouse line_wh,
               ss.site_name
        FROM sales_orders so
        JOIN sales_order_lines sol ON sol.sales_order_id = so.id
        LEFT JOIN stock_sites ss ON ss.site_code = COALESCE(NULLIF(TRIM(sol.warehouse),''), so.warehouse)
        WHERE so.doc_type='sales_invoice'
          AND so.source_id IS NOT NULL
          AND TRIM(COALESCE(NULLIF(sol.warehouse,''), so.warehouse)) <> ''
          AND sol.item_code IS NOT NULL AND TRIM(sol.item_code) <> ''
        ORDER BY so.order_date DESC, so.doc_no DESC, sol.line_no
        LIMIT 8
        """
    )
    cols = [d[0] for d in cur.description]
    return [dict(zip(cols, r)) for r in cur.fetchall()]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--sites-only", action="store_true")
    ap.add_argument("--si-only", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--limit-si", type=int, default=None, help="Cap SI header/line backfill")
    ap.add_argument(
        "--out",
        default=str(ROOT / "python" / "_import_minerva_depots_out.json"),
        help="Write stats JSON",
    )
    args = ap.parse_args()

    t0 = time.time()
    stats: dict = {"dry_run": args.dry_run}

    ib = connect_readonly(timeout=300)
    ibc = ib.cursor()
    cn = atlas_connect()
    cur = cn.cursor()
    ensure_schema(cur)

    stats["before"] = counts(cur)
    print("BEFORE", json.dumps(stats["before"], indent=2))

    do_sites = not args.si_only
    do_si = not args.sites_only

    if do_sites:
        ibc.execute("SELECT ID, SITE, PLACE, SIDNO FROM ALLSTOCK")
        cols = [d[0].upper() for d in ibc.description]
        allstock = [dict(zip(cols, r)) for r in ibc.fetchall()]
        print(f"[sites] ALLSTOCK rows={len(allstock)}")
        site_stats = upsert_allstock(cur, allstock, args.dry_run)
        stats["sites"] = site_stats
        if not args.dry_run:
            cn.commit()
        print("[sites]", site_stats)

    if do_si:
        hdr = backfill_si_headers(ibc, cur, dry_run=args.dry_run, limit=args.limit_si)
        stats["si_headers"] = hdr
        print("[si-hdr]", hdr)
        # Fresh cursor description after large updates
        lines = backfill_si_lines(ibc, cur, dry_run=args.dry_run, limit=args.limit_si)
        stats["si_lines"] = lines
        print("[si-line]", lines)
        # Stale line source_id → inherit INVOICE.SITE from header
        inherit = backfill_inherit_header_warehouse(
            cur, dry_run=args.dry_run, limit=args.limit_si
        )
        stats["si_inherit"] = inherit
        print("[si-inherit]", inherit)

    stats["after"] = counts(cur)
    stats["leftovers"] = leftover_breakdown(cur)
    stats["sample"] = sample_proof(cur)
    stats["elapsed_s"] = round(time.time() - t0, 1)
    print("AFTER", json.dumps(stats["after"], indent=2))
    print("LEFTOVERS", json.dumps(stats["leftovers"], indent=2, default=str))
    print("SAMPLE", json.dumps(stats["sample"], indent=2, default=str))

    Path(args.out).write_text(json.dumps(stats, indent=2, default=str), encoding="utf-8")
    print("wrote", args.out)

    ib.close()
    cur.close()
    cn.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
