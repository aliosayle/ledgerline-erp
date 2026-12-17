"""ALIOSS RO + ATLAS: STOCK.QTY vs STMOVE sum; ATLAS master qty vs movements/sites."""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

import pymysql

sys.path.insert(0, str(Path(__file__).resolve().parent))
from minerva_ib_ro import DB, HOST, RO_USER, connect_readonly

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

OUT = Path(__file__).with_name("_probe_minerva_stock_qty_truth_out.json")
ITEMS = ["F001", "F003", "F005", "F190"]


def f(v):
    try:
        return float(v) if v is not None else None
    except (TypeError, ValueError):
        return None


def main():
    out: dict = {
        "minerva": {"host": HOST, "db": DB, "user": RO_USER},
        "items": {},
        "minerva_sample": [],
    }

    ib = connect_readonly(timeout=120)
    cur = ib.cursor()

    cur.execute(
        """
        SELECT rf.RDB$FIELD_NAME
        FROM RDB$RELATION_FIELDS rf
        WHERE rf.RDB$RELATION_NAME = 'STOCK'
        ORDER BY rf.RDB$FIELD_POSITION
        """
    )
    stock_cols = [str(r[0]).strip() for r in cur.fetchall() if r[0]]
    out["minerva"]["stock_has_qty"] = "QTY" in stock_cols
    out["minerva"]["stock_qtyish"] = [c for c in stock_cols if "QTY" in c.upper() or c in ("RESERVE", "FREE")]

    cur.execute(
        """
        SELECT rf.RDB$FIELD_NAME
        FROM RDB$RELATION_FIELDS rf
        WHERE rf.RDB$RELATION_NAME = 'STMOVE'
        ORDER BY rf.RDB$FIELD_POSITION
        """
    )
    st_cols = [str(r[0]).strip() for r in cur.fetchall() if r[0]]
    out["minerva"]["stmove_qtyish"] = [c for c in st_cols if "QTY" in c.upper()]

    # Detect STMOVE signed qty column
    if "QTY" in st_cols:
        move_sql = "SELECT COUNT(*), COALESCE(SUM(QTY),0) FROM STMOVE WHERE ITEM = ?"
        method = "SUM(STMOVE.QTY)"
    elif "INQTY" in st_cols and "OUTQTY" in st_cols:
        move_sql = (
            "SELECT COUNT(*), COALESCE(SUM(INQTY),0)-COALESCE(SUM(OUTQTY),0) "
            "FROM STMOVE WHERE ITEM = ?"
        )
        method = "SUM(INQTY)-SUM(OUTQTY)"
    else:
        move_sql = None
        method = "unknown"

    out["minerva"]["move_method"] = method

    for item in ITEMS:
        cur.execute(
            "SELECT ITEM, QTY, PROFORMAQTY, ORDERQTY, BQTY FROM STOCK WHERE ITEM = ?",
            [item],
        )
        row = cur.fetchone()
        stock = None
        if row:
            stock = {
                "ITEM": str(row[0]).strip(),
                "QTY": f(row[1]),
                "PROFORMAQTY": f(row[2]),
                "ORDERQTY": f(row[3]),
                "BQTY": f(row[4]),
            }
        move_n = move_sum = None
        if move_sql:
            cur.execute(move_sql, [item])
            n, s = cur.fetchone()
            move_n, move_sum = int(n), f(s)
        delta = None
        if stock and stock["QTY"] is not None and move_sum is not None:
            delta = round(stock["QTY"] - move_sum, 6)
        out["items"][item] = {
            "stock": stock,
            "stmove": {"n": move_n, "sum": move_sum, "method": method},
            "stock_minus_stmove": delta,
            "match": delta is not None and abs(delta) < 0.01,
        }

    # Sample specific high-traffic items + a few from STOCK with QTY
    sample_items = list(ITEMS)
    cur.execute("SELECT ITEM, QTY FROM STOCK WHERE QTY IS NOT NULL AND QTY <> 0")
    all_qty = [(str(a).strip(), f(b)) for a, b in cur.fetchall()]
    # take 25 largest by absolute qty in Python (IB ORDER BY ABS flaky on this ODBC)
    all_qty.sort(key=lambda x: abs(x[1] or 0), reverse=True)
    for item, _sq in all_qty[:25]:
        if item not in sample_items:
            sample_items.append(item)
    matches = mismatches = 0
    for item in sample_items[:30]:
        cur.execute("SELECT QTY FROM STOCK WHERE ITEM = ?", [item])
        r0 = cur.fetchone()
        sq = f(r0[0]) if r0 else None
        if not move_sql or sq is None:
            continue
        cur.execute(move_sql, [item])
        r = cur.fetchone()
        mq = f(r[1])
        d = round((sq or 0) - (mq or 0), 6)
        ok = abs(d) < 0.01
        matches += int(ok)
        mismatches += int(not ok)
        if len(out["minerva_sample"]) < 15:
            out["minerva_sample"].append(
                {"item": item, "stock_qty": sq, "stmove": mq, "delta": d, "ok": ok}
            )
    out["minerva_sample_stats"] = {
        "n": matches + mismatches,
        "matches": matches,
        "mismatches": mismatches,
        "note": "STOCK.QTY compared to STMOVE sum; form does not edit QTY",
    }
    ib.close()

    # ATLAS
    ac = pymysql.connect(
        host=os.environ.get("DB_HOST", "localhost"),
        user=os.environ.get("DB_USER", "root"),
        password=os.environ.get("DB_PASSWORD", ""),
        database=os.environ.get("DB_NAME", "ledgerline_erp"),
        port=int(os.environ.get("DB_PORT", "3306")),
        cursorclass=pymysql.cursors.DictCursor,
    )
    cur = ac.cursor()
    atlas_items = {}
    for item in ITEMS:
        cur.execute(
            "SELECT item_code, qty, free_qty, reserve_qty, order_qty, b_qty FROM stock_items WHERE item_code=%s",
            (item,),
        )
        si = cur.fetchone()
        cur.execute(
            """
            SELECT COUNT(*) n,
                   COALESCE(SUM(qty_delta),0) td,
                   COALESCE(SUM(qty_in),0) tin,
                   COALESCE(SUM(qty_out),0) tout
            FROM stock_movements WHERE item_code=%s
            """,
            (item,),
        )
        mv = cur.fetchone()
        cur.execute(
            "SELECT COALESCE(SUM(qty),0) site_sum FROM stock_item_sites WHERE item_code=%s",
            (item,),
        )
        site = cur.fetchone()
        master = f(si["qty"]) if si else None
        move = f(mv["td"]) if mv else None
        ss = f(site["site_sum"]) if site else None
        atlas_items[item] = {
            "master_qty": master,
            "move_delta": move,
            "site_sum": ss,
            "master_minus_move": round(master - move, 6) if master is not None and move is not None else None,
            "master_minus_site": round(master - ss, 6) if master is not None and ss is not None else None,
            "movements_n": int(mv["n"]) if mv else 0,
        }

    cur.execute(
        """
        SELECT COUNT(*) c FROM stock_items si
        LEFT JOIN (
          SELECT item_code, SUM(qty_delta) td FROM stock_movements GROUP BY item_code
        ) m ON m.item_code = si.item_code
        WHERE ABS(si.qty - COALESCE(m.td, 0)) > 0.01
        """
    )
    mismatch_move = cur.fetchone()["c"]
    cur.execute(
        """
        SELECT COUNT(*) c FROM stock_items si
        LEFT JOIN (
          SELECT item_code, SUM(qty) ss FROM stock_item_sites GROUP BY item_code
        ) s ON s.item_code = si.item_code
        WHERE ABS(si.qty - COALESCE(s.ss, 0)) > 0.01
        """
    )
    mismatch_site = cur.fetchone()["c"]
    cur.execute(
        """
        SELECT si.item_code, si.qty AS master_qty,
               COALESCE(m.td, 0) AS move_delta,
               COALESCE(s.ss, 0) AS site_sum
        FROM stock_items si
        LEFT JOIN (
          SELECT item_code, SUM(qty_delta) td FROM stock_movements GROUP BY item_code
        ) m ON m.item_code = si.item_code
        LEFT JOIN (
          SELECT item_code, SUM(qty) ss FROM stock_item_sites GROUP BY item_code
        ) s ON s.item_code = si.item_code
        WHERE ABS(si.qty - COALESCE(m.td, 0)) > 0.01
        ORDER BY ABS(si.qty - COALESCE(m.td, 0)) DESC
        LIMIT 15
        """
    )
    out["atlas"] = {
        "items": atlas_items,
        "master_vs_move_mismatch_n": mismatch_move,
        "master_vs_site_mismatch_n": mismatch_site,
        "mismatches_top15": cur.fetchall(),
    }
    ac.close()

    OUT.write_text(json.dumps(out, indent=2, default=str), encoding="utf-8")
    print(json.dumps(out, indent=2, default=str))
    print("wrote", OUT)


if __name__ == "__main__":
    main()
