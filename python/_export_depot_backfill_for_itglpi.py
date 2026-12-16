"""Export local ATLAS depot masters + SI warehouse backfill for it-glpi apply."""
from __future__ import annotations

import csv
import os
from pathlib import Path

import pymysql

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "python" / "_depot_export"
OUT.mkdir(parents=True, exist_ok=True)

for env_path in (ROOT / "backend" / ".env", ROOT / "python" / ".env.minerva"):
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


def main() -> None:
    cn = pymysql.connect(
        host=os.environ.get("DB_HOST", "localhost"),
        user=os.environ.get("DB_USER", "root"),
        password=os.environ.get("DB_PASSWORD", ""),
        database=os.environ.get("DB_NAME", "ledgerline_erp"),
        port=int(os.environ.get("DB_PORT", "3306")),
        charset="utf8mb4",
    )
    cur = cn.cursor()

    sites_path = OUT / "stock_sites.csv"
    with sites_path.open("w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["id", "site_code", "site_name", "warehouse_code", "source", "is_active", "sort_order"])
        cur.execute(
            """
            SELECT id, site_code, site_name, warehouse_code, source, is_active, sort_order
            FROM stock_sites ORDER BY sort_order, site_code
            """
        )
        n_sites = 0
        for row in cur.fetchall():
            w.writerow(row)
            n_sites += 1

    hdr_path = OUT / "si_header_warehouse.csv"
    with hdr_path.open("w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["id", "warehouse"])
        cur.execute(
            """
            SELECT id, warehouse FROM sales_orders
            WHERE doc_type='sales_invoice'
              AND warehouse IS NOT NULL AND TRIM(warehouse) <> ''
            """
        )
        n_hdr = 0
        for row in cur.fetchall():
            w.writerow(row)
            n_hdr += 1

    # source_id map — survives UUID drift between DESKTOP dump and it-glpi
    hdr_src_path = OUT / "si_header_warehouse_by_source.csv"
    with hdr_src_path.open("w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["source_id", "warehouse"])
        cur.execute(
            """
            SELECT source_id, warehouse FROM sales_orders
            WHERE doc_type='sales_invoice'
              AND source_id IS NOT NULL AND TRIM(source_id) <> ''
              AND warehouse IS NOT NULL AND TRIM(warehouse) <> ''
            """
        )
        n_hdr_src = 0
        for row in cur.fetchall():
            w.writerow(row)
            n_hdr_src += 1

    line_path = OUT / "si_line_warehouse.csv"
    with line_path.open("w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["id", "warehouse"])
        cur.execute(
            """
            SELECT sol.id, sol.warehouse
            FROM sales_order_lines sol
            JOIN sales_orders so ON so.id = sol.sales_order_id
            WHERE so.doc_type='sales_invoice'
              AND sol.warehouse IS NOT NULL AND TRIM(sol.warehouse) <> ''
            """
        )
        n_line = 0
        while True:
            rows = cur.fetchmany(20000)
            if not rows:
                break
            w.writerows(rows)
            n_line += len(rows)
            if n_line % 200000 < 20000:
                print(f"lines exported {n_line}")

    line_src_path = OUT / "si_line_warehouse_by_source.csv"
    with line_src_path.open("w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["source_id", "warehouse"])
        cur.execute(
            """
            SELECT sol.source_id, sol.warehouse
            FROM sales_order_lines sol
            JOIN sales_orders so ON so.id = sol.sales_order_id
            WHERE so.doc_type='sales_invoice'
              AND sol.source_id IS NOT NULL AND TRIM(sol.source_id) <> ''
              AND sol.warehouse IS NOT NULL AND TRIM(sol.warehouse) <> ''
            """
        )
        n_line_src = 0
        while True:
            rows = cur.fetchmany(20000)
            if not rows:
                break
            w.writerows(rows)
            n_line_src += len(rows)

    print(
        {
            "sites": n_sites,
            "headers": n_hdr,
            "headers_by_source": n_hdr_src,
            "lines": n_line,
            "lines_by_source": n_line_src,
            "out": str(OUT),
        }
    )
    cn.close()


if __name__ == "__main__":
    main()
