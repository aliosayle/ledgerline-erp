"""Verify Minerva SITES / STMOVE vs ATLAS after stock import (RO Minerva)."""
from __future__ import annotations

import json
import sys
from decimal import Decimal
from pathlib import Path

import pymysql

sys.path.insert(0, str(Path(__file__).resolve().parent))
from minerva_ib_ro import connect_readonly

SAMPLE_ITEMS = ("F005", "F001", "F717")


def q4(v) -> Decimal:
    return Decimal(str(v or 0)).quantize(Decimal("0.0001"))


def main() -> None:
    out: dict = {"ok": True, "checks": []}

    ib = connect_readonly(timeout=90)
    ic = ib.cursor()
    ic.execute("SELECT COUNT(*) FROM SITES")
    ib_sites = int(ic.fetchone()[0])
    ic.execute("SELECT COUNT(*) FROM STMOVE")
    ib_stmove = int(ic.fetchone()[0])
    ic.execute("SELECT MAX(ID2) FROM STMOVE")
    ib_max = int(ic.fetchone()[0] or 0)
    ic.execute("SELECT COUNT(*) FROM STOCK")
    ib_stock = int(ic.fetchone()[0])

    cn = pymysql.connect(
        host="localhost",
        user="root",
        password="goldfish",
        database="ledgerline_erp",
        cursorclass=pymysql.cursors.DictCursor,
    )
    cur = cn.cursor()
    cur.execute("SELECT COUNT(*) c FROM stock_item_sites")
    atlas_sites = int(cur.fetchone()["c"])
    cur.execute("SELECT COUNT(*) c FROM stock_sites")
    atlas_site_master = int(cur.fetchone()["c"])
    cur.execute("SELECT COUNT(*) c FROM stock_movements")
    atlas_moves = int(cur.fetchone()["c"])
    cur.execute(
        "SELECT COUNT(*) c FROM stock_movements WHERE source_item_id IS NOT NULL"
    )
    atlas_sourced = int(cur.fetchone()["c"])
    cur.execute(
        """
        SELECT COALESCE(MAX(CAST(source_item_id AS UNSIGNED)),0) mx
        FROM stock_movements WHERE source_item_id REGEXP '^[0-9]+$'
        """
    )
    atlas_max = int(cur.fetchone()["mx"])
    cur.execute(
        "SELECT COUNT(*) c FROM stock_documents WHERE source_id IS NOT NULL"
    )
    atlas_docs = int(cur.fetchone()["c"])
    cur.execute("SELECT COUNT(*) c FROM stock_items")
    atlas_items = int(cur.fetchone()["c"])

    out["counts"] = {
        "ib_sites": ib_sites,
        "atlas_stock_item_sites": atlas_sites,
        "atlas_stock_sites": atlas_site_master,
        "ib_stmove": ib_stmove,
        "atlas_stock_movements": atlas_moves,
        "atlas_sourced_movements": atlas_sourced,
        "ib_max_id2": ib_max,
        "atlas_max_source_item_id": atlas_max,
        "id2_lag": ib_max - atlas_max,
        "atlas_stock_docs_sourced": atlas_docs,
        "ib_stock": ib_stock,
        "atlas_stock_items": atlas_items,
    }

    samples = []
    for code in SAMPLE_ITEMS:
        ic.execute(
            "SELECT SITE, STTYPE, QTY FROM SITES WHERE ITEM=? AND QTY<>0 ORDER BY SITE",
            [code],
        )
        cols = [c[0] for c in ic.description]
        ib_rows = [dict(zip(cols, r)) for r in ic.fetchall()]
        ic.execute("SELECT SUM(QTY) FROM SITES WHERE ITEM=?", [code])
        ib_sum = q4(ic.fetchone()[0])
        ic.execute("SELECT QTY FROM STOCK WHERE ITEM=?", [code])
        row = ic.fetchone()
        ib_stock_qty = q4(row[0]) if row else None

        cur.execute(
            """
            SELECT site_code, sub_item, qty
            FROM stock_item_sites
            WHERE item_code=%s AND ABS(qty)>0.0001
            ORDER BY site_code
            """,
            (code,),
        )
        atlas_rows = cur.fetchall()
        cur.execute(
            "SELECT SUM(qty) s FROM stock_item_sites WHERE item_code=%s", (code,)
        )
        atlas_sum = q4(cur.fetchone()["s"])
        cur.execute(
            """
            SELECT COUNT(*) c FROM stock_movements
            WHERE item_code=%s AND source_item_id IS NOT NULL
            """,
            (code,),
        )
        move_n = int(cur.fetchone()["c"])
        ic.execute("SELECT COUNT(*) FROM STMOVE WHERE ITEM=?", [code])
        ib_move_n = int(ic.fetchone()[0])

        ib_map = {
            (str(r["SITE"]).strip(), str(r.get("STTYPE") or "-").strip() or "-"): q4(
                r["QTY"]
            )
            for r in ib_rows
        }
        atlas_map = {
            (str(r["site_code"]).strip(), str(r.get("sub_item") or "-").strip() or "-"): q4(
                r["qty"]
            )
            for r in atlas_rows
        }
        keys = sorted(set(ib_map) | set(atlas_map))
        mismatches = []
        for k in keys:
            a = atlas_map.get(k, Decimal("0"))
            b = ib_map.get(k, Decimal("0"))
            if a != b:
                mismatches.append({"site": k[0], "sub": k[1], "atlas": str(a), "ib": str(b)})

        sample = {
            "item": code,
            "ib_sum": str(ib_sum),
            "atlas_sum": str(atlas_sum),
            "sum_match": ib_sum == atlas_sum,
            "ib_stock_qty": str(ib_stock_qty) if ib_stock_qty is not None else None,
            "site_mismatches": mismatches,
            "ib_nonzero_sites": len(ib_rows),
            "atlas_nonzero_sites": len(atlas_rows),
            "ib_stmove_lines": ib_move_n,
            "atlas_sourced_moves": move_n,
            "moves_coverage": round(move_n / ib_move_n, 4) if ib_move_n else None,
        }
        samples.append(sample)
        if mismatches or ib_sum != atlas_sum:
            out["ok"] = False
        if ib_move_n and move_n < ib_move_n * 0.98:
            out["ok"] = False
            out["checks"].append(f"{code} movement coverage low: {move_n}/{ib_move_n}")

    out["samples"] = samples
    if atlas_max < ib_max:
        out["ok"] = False
        out["checks"].append(f"source_item_id lag: atlas {atlas_max} < ib {ib_max}")

    ib.close()
    cn.close()
    print(json.dumps(out, indent=2, default=str))
    raise SystemExit(0 if out["ok"] else 1)


if __name__ == "__main__":
    main()
