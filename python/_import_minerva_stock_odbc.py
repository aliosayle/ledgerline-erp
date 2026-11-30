"""Phase 0: truncate + reload ATLAS stock_items from live Minerva COFU (ODBC)."""
from __future__ import annotations

from pathlib import Path
from uuid import uuid4

import mysql.connector
import pyodbc

CLIENT = r"C:\Windows\System32\ibclient64.dll"
DRIVER = "{Devart ODBC Driver for InterBase}"
HOST = "100.200.10.1"
DB = r"D:\dolly2008\COFU2026.DOL"
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from minerva_ib_ro import RO_USER, RO_PASSWORD

USERS = [(RO_USER, RO_PASSWORD)]

DETDESCR_CANDIDATES = [
    Path(r"C:\Users\User\projects\ETL_minerva\csv_latest\DETDESCR.csv"),
    Path(r"C:\Users\User\Desktop\WEB AUDIT\data\csv\DETDESCR.csv"),
]


def atlas_db():
    return mysql.connector.connect(
        host="localhost",
        user="root",
        password="goldfish",
        database="ledgerline_erp",
        charset="utf8mb4",
    )


def connect_ib():
    last = None
    for user, pwd in USERS:
        try:
            cs = (
                f"DRIVER={DRIVER};Data Source={HOST};Database={DB};"
                f"User ID={user};Password={pwd};Client Library={CLIENT};"
            )
            cn = pyodbc.connect(cs, timeout=30)
            print("IB connected as", user)
            return cn
        except Exception as e:
            last = e
            print("IB fail", user, e)
    raise SystemExit(f"IB connect failed: {last}")


def num(v, default=None):
    if v is None:
        return default
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def nz(v, maxlen=None):
    if v is None:
        return None
    s = str(v).strip()
    if not s:
        return None
    return s[:maxlen] if maxlen else s


def load_descr():
    import csv

    out = {}
    for p in DETDESCR_CANDIDATES:
        if not p.exists():
            continue
        with p.open(encoding="utf-8-sig", newline="") as f:
            for r in csv.DictReader(f):
                for key in (r.get("ID"), r.get("MID")):
                    k = nz(key)
                    d = nz(r.get("DESCR"), 255)
                    if k and d:
                        out[k] = d
        print("DETDESCR", p, len(out))
        break
    return out


def main():
    descr = load_descr()
    ib = connect_ib()
    cur = ib.cursor()
    cur.execute(
        """
        SELECT ITEM, DESCR1, DESCR2, POSPRICE1, PRICEA, PROFIT, QTY, OFRE, PROFORMAQTY,
               ORDERQTY, BQTY, VAT, SUNIT, CATEGORY, SUBCAT1, SUBCAT2, SUPPLIER,
               MINSTOCK, MAXSTOCK, STYPE, MASDAR, PACK, BARCODE1, COSTUS, COSTLC, WHEREIS
        FROM STOCK
        ORDER BY ITEM
        """
    )
    cols = [c[0] for c in cur.description]
    rows = []
    for r in cur.fetchall():
        rec = {cols[i]: r[i] for i in range(len(cols))}
        code = nz(rec.get("ITEM"), 64)
        if not code or code.lower() in ("item", "code", "article"):
            continue
        if code.upper().startswith(("STRESS", "TEST-DUP", "SEED-STOCK")):
            continue
        qty = num(rec.get("QTY"), 0.0) or 0.0
        reserve = num(rec.get("PROFORMAQTY"), 0.0) or 0.0
        ofre = num(rec.get("OFRE"), None)
        if ofre is not None and abs(ofre) < 1e9:
            free = ofre
        else:
            free = max(0.0, qty - reserve)
        # Enforce invariant Free = max(0, qty - reserve) for ATLAS
        free = max(0.0, qty - reserve)
        cat = nz(rec.get("CATEGORY"), 64)
        sub1 = nz(rec.get("SUBCAT1"), 64)
        prix = num(rec.get("POSPRICE1"), None)
        if prix is None:
            prix = num(rec.get("PRICEA"), None)
        rows.append(
            (
                str(uuid4()),
                code,
                nz(rec.get("DESCR1"), 500) or code,
                nz(rec.get("DESCR2"), 500),
                prix,
                num(rec.get("PRICEA"), None),
                num(rec.get("PROFIT"), None),
                free,
                reserve,
                qty,
                num(rec.get("VAT"), None),
                num(rec.get("ORDERQTY"), 0.0) or 0.0,
                num(rec.get("BQTY"), 0.0) or 0.0,
                nz(rec.get("SUNIT"), 64),
                cat,
                descr.get(cat or "") if cat else None,
                sub1,
                descr.get(sub1 or "") if sub1 else None,
                nz(rec.get("SUBCAT2"), 64),
                nz(rec.get("SUPPLIER"), 64),
                nz(rec.get("SUPPLIER"), 255),
                num(rec.get("MINSTOCK"), None),
                num(rec.get("MAXSTOCK"), None),
                nz(str(rec.get("STYPE")) if rec.get("STYPE") is not None else None, 32),
                nz(rec.get("MASDAR"), 64),
                num(rec.get("PACK"), None),
                nz(rec.get("BARCODE1"), 64),
                num(rec.get("COSTUS"), None),
                num(rec.get("COSTLC"), None),
                nz(rec.get("WHEREIS"), 64),
                True,
                code,
            )
        )
    ib.close()
    print("IB rows", len(rows))

    cn = atlas_db()
    ac = cn.cursor()
    # Drop stress duplicates / wipe master for clean reload
    ac.execute("DELETE FROM stock_movements")
    ac.execute("DELETE FROM stock_document_lines")
    ac.execute("DELETE FROM stock_documents")
    ac.execute("DELETE FROM stock_items")
    sql = """
      INSERT INTO stock_items (
        id, item_code, description, description2, price, price_a, profit_pct,
        free_qty, reserve_qty, qty, vat_pct, order_qty, b_qty, sales_unit,
        category_code, category_name, subcat1, subcat1_name, subcat2,
        supplier_code, supplier_name, min_stock, max_stock, stock_type, masdar,
        pack, barcode, cost_us, cost_lc, warehouse, is_active, source_item
      ) VALUES (
        %s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s
      )
    """
    # Ensure tables exist for movements wipe (may be empty on first run)
    try:
        ac.executemany(sql, rows)
    except mysql.connector.Error as e:
        if e.errno == 1146:  # table missing
            print("stock_movements missing — ignore wipe, insert items only")
            cn.rollback()
            ac.execute("DELETE FROM stock_items")
            ac.executemany(sql, rows)
        else:
            raise
    cn.commit()
    ac.execute(
        "SELECT COUNT(*) c, SUM(qty) qty_sum, SUM(free_qty) free_sum, SUM(reserve_qty) res_sum FROM stock_items"
    )
    print("STATS", ac.fetchone())
    ac.execute("SELECT item_code, qty, reserve_qty, free_qty, order_qty, b_qty FROM stock_items WHERE item_code='F001'")
    print("F001", ac.fetchone())
    ac.close()
    cn.close()
    print("DONE", len(rows))


if __name__ == "__main__":
    main()
