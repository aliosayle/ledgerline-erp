"""Import Minerva STOCK master → ATLAS stock_items."""
from __future__ import annotations

import csv
from pathlib import Path

import mysql.connector
from uuid import uuid4

STOCK_CANDIDATES = [
    Path(r"C:\Users\User\projects\ETL_minerva\csv_latest\STOCK.csv"),
    Path(r"C:\Users\User\Desktop\WEB AUDIT\data\csv\STOCK.csv"),
]
DETDESCR_CANDIDATES = [
    Path(r"C:\Users\User\projects\ETL_minerva\csv_latest\DETDESCR.csv"),
    Path(r"C:\Users\User\Desktop\WEB AUDIT\data\csv\DETDESCR.csv"),
]


def db():
    return mysql.connector.connect(
        host="localhost",
        user="root",
        password="goldfish",
        database="ledgerline_erp",
        charset="utf8mb4",
    )


def first_existing(paths):
    for p in paths:
        if p.exists():
            return p
    return None


def num(v, default=None):
    s = str(v or "").strip().replace(",", "")
    if not s:
        return default
    try:
        return float(s)
    except ValueError:
        return default


def nz(v, maxlen=None):
    s = str(v or "").strip()
    if not s:
        return None
    if maxlen:
        s = s[:maxlen]
    return s


def load_descr_map(path: Path | None) -> dict[str, str]:
    out: dict[str, str] = {}
    if not path:
        return out
    with path.open(encoding="utf-8-sig", newline="") as f:
        for r in csv.DictReader(f):
            for key in (r.get("ID"), r.get("MID")):
                k = nz(key)
                d = nz(r.get("DESCR"), 255)
                if k and d:
                    out[k] = d
                    out[k.lstrip("0") or k] = d
    return out


def ensure_table(cur):
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS stock_items (
          id VARCHAR(36) PRIMARY KEY,
          item_code VARCHAR(64) NOT NULL,
          description VARCHAR(500) NOT NULL DEFAULT '',
          description2 VARCHAR(500) NULL,
          price DECIMAL(18, 6) NULL,
          price_a DECIMAL(18, 6) NULL,
          profit_pct DECIMAL(12, 4) NULL,
          free_qty DECIMAL(18, 4) NOT NULL DEFAULT 0,
          reserve_qty DECIMAL(18, 4) NOT NULL DEFAULT 0,
          qty DECIMAL(18, 4) NOT NULL DEFAULT 0,
          vat_pct DECIMAL(8, 4) NULL,
          order_qty DECIMAL(18, 4) NOT NULL DEFAULT 0,
          b_qty DECIMAL(18, 4) NOT NULL DEFAULT 0,
          sales_unit VARCHAR(64) NULL,
          category_code VARCHAR(64) NULL,
          category_name VARCHAR(255) NULL,
          subcat1 VARCHAR(64) NULL,
          subcat1_name VARCHAR(255) NULL,
          subcat2 VARCHAR(64) NULL,
          supplier_code VARCHAR(64) NULL,
          supplier_name VARCHAR(255) NULL,
          min_stock DECIMAL(18, 4) NULL,
          max_stock DECIMAL(18, 4) NULL,
          stock_type VARCHAR(32) NULL,
          masdar VARCHAR(64) NULL,
          pack DECIMAL(18, 4) NULL,
          barcode VARCHAR(64) NULL,
          cost_us DECIMAL(18, 6) NULL,
          cost_lc DECIMAL(18, 6) NULL,
          warehouse VARCHAR(64) NULL,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          source_item VARCHAR(64) NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uq_stock_item_code (item_code),
          UNIQUE KEY uq_stock_source (source_item)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        """
    )


def main():
    stock_path = first_existing(STOCK_CANDIDATES)
    if not stock_path:
        raise SystemExit("STOCK.csv not found")
    descr = load_descr_map(first_existing(DETDESCR_CANDIDATES))
    print("STOCK", stock_path)
    print("DETDESCR labels", len(descr))

    conn = db()
    cur = conn.cursor(dictionary=True)
    ensure_table(cur)
    conn.commit()

    with stock_path.open(encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    print("CSV rows", len(rows))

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
      ON DUPLICATE KEY UPDATE
        description=VALUES(description),
        description2=VALUES(description2),
        price=VALUES(price),
        price_a=VALUES(price_a),
        profit_pct=VALUES(profit_pct),
        free_qty=VALUES(free_qty),
        reserve_qty=VALUES(reserve_qty),
        qty=VALUES(qty),
        vat_pct=VALUES(vat_pct),
        order_qty=VALUES(order_qty),
        b_qty=VALUES(b_qty),
        sales_unit=VALUES(sales_unit),
        category_code=VALUES(category_code),
        category_name=VALUES(category_name),
        subcat1=VALUES(subcat1),
        subcat1_name=VALUES(subcat1_name),
        subcat2=VALUES(subcat2),
        supplier_code=VALUES(supplier_code),
        supplier_name=VALUES(supplier_name),
        min_stock=VALUES(min_stock),
        max_stock=VALUES(max_stock),
        stock_type=VALUES(stock_type),
        masdar=VALUES(masdar),
        pack=VALUES(pack),
        barcode=VALUES(barcode),
        cost_us=VALUES(cost_us),
        cost_lc=VALUES(cost_lc),
        warehouse=VALUES(warehouse),
        source_item=VALUES(source_item)
    """

    batch = []
    skipped = 0
    for r in rows:
        code = nz(r.get("ITEM"), 64)
        if not code or code.lower() in ("item", "code", "article"):
            skipped += 1
            continue
        qty = num(r.get("QTY"), 0.0) or 0.0
        reserve = num(r.get("PROFORMAQTY"), 0.0) or 0.0
        ofre = num(r.get("OFRE"), None)
        # Minerva OFRE sometimes holds INT_MIN garbage — ignore absurd values
        if ofre is not None and abs(ofre) < 1e9:
            free = ofre
        else:
            free = max(0.0, qty - reserve)
        cat = nz(r.get("CATEGORY"), 64)
        sub1 = nz(r.get("SUBCAT1"), 64)
        stype = nz(r.get("STYPE"), 32)
        # Minerva list shows "Stock" for many; keep code, UI can map
        prix = num(r.get("POSPRICE1"), None)
        if prix is None:
            prix = num(r.get("PRICEA"), None)
        batch.append(
            (
                str(uuid4()),
                code,
                nz(r.get("DESCR1"), 500) or code,
                nz(r.get("DESCR2"), 500),
                prix,
                num(r.get("PRICEA"), None),
                num(r.get("PROFIT"), None),
                free,
                reserve,
                qty,
                num(r.get("VAT"), None),
                num(r.get("ORDERQTY"), 0.0) or 0.0,
                num(r.get("BQTY"), 0.0) or 0.0,
                nz(r.get("SUNIT"), 64),
                cat,
                descr.get(cat or "") or descr.get((cat or "").strip()) if cat else None,
                sub1,
                descr.get(sub1 or "") if sub1 else None,
                nz(r.get("SUBCAT2"), 64),
                nz(r.get("SUPPLIER"), 64),
                nz(r.get("SUPPLIER"), 255),
                num(r.get("MINSTOCK"), None),
                num(r.get("MAXSTOCK"), None),
                stype,
                nz(r.get("MASDAR"), 64),
                num(r.get("PACK"), None),
                nz(r.get("BARCODE1"), 64),
                num(r.get("COSTUS"), None),
                num(r.get("COSTLC"), None),
                nz(r.get("WHEREIS"), 64),
                True,
                code,
            )
        )

    # Clear & reload for clean import of master
    cur.execute("DELETE FROM stock_items")
    cur.executemany(sql, batch)
    conn.commit()
    cur.execute(
        "SELECT COUNT(*) AS c, SUM(qty) AS qty_sum, SUM(free_qty) AS free_sum FROM stock_items"
    )
    stats = cur.fetchone()
    cur.close()
    conn.close()
    print(f"DONE inserted={len(batch)} skipped={skipped} stats={stats}")


if __name__ == "__main__":
    main()
