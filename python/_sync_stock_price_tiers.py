"""Sync STOCK PRICEB–F / PRICE1–4 / barcodes / oldprice into ATLAS stock_items (Minerva RO → ATLAS)."""
from __future__ import annotations

import os
import sys
from pathlib import Path

import pymysql

sys.path.insert(0, str(Path(__file__).resolve().parent))
from minerva_ib_ro import connect_readonly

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


def num(v):
    if v is None or v == "":
        return None
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def nz(v, n=64):
    if v is None:
        return None
    s = str(v).strip()
    return s[:n] if s else None


ib = connect_readonly(timeout=60)
ic = ib.cursor()
ic.execute(
    """
    SELECT ITEM, PRICEB, PRICEC, PRICED, PRICEE, PRICEF,
           PRICE1, PRICE2, PRICE3, PRICE4, OLDPRICE,
           PACK1, PACK2, PACK3, PACK4,
           BARCODE2, BARCODE3, BARCODE4,
           BCOSTUS, BCOSTLC, MAXDISC, SALESDISC, PURCHDISC,
           GWEIGHT, NWEIGHT, VOLUME, VATRAISON
    FROM STOCK
    """
)
cols = [d[0].upper() for d in ic.description]
rows = [dict(zip(cols, r)) for r in ic.fetchall()]
ib.close()
print("STOCK rows", len(rows))

ac = pymysql.connect(
    host=os.environ.get("DB_HOST", "localhost"),
    user=os.environ.get("DB_USER", "root"),
    password=os.environ.get("DB_PASSWORD", ""),
    database=os.environ.get("DB_NAME", "ledgerline_erp"),
    port=int(os.environ.get("DB_PORT", "3306")),
    autocommit=True,
)
cur = ac.cursor()
updated = 0
for rec in rows:
    code = nz(rec.get("ITEM"))
    if not code:
        continue
    cur.execute(
        """
        UPDATE stock_items SET
          price_b=%s, price_c=%s, price_d=%s, price_e=%s, price_f=%s,
          price_1=%s, price_2=%s, price_3=%s, price_4=%s, old_price=%s,
          pack_1=%s, pack_2=%s, pack_3=%s, pack_4=%s,
          barcode_2=%s, barcode_3=%s, barcode_4=%s,
          bcost_us=%s, bcost_lc=%s, max_disc=%s, sales_disc=%s, purch_disc=%s,
          gweight=%s, nweight=%s, volume=%s, vat_raison=%s
        WHERE item_code=%s AND source_item IS NOT NULL
        """,
        (
            num(rec.get("PRICEB")),
            num(rec.get("PRICEC")),
            num(rec.get("PRICED")),
            num(rec.get("PRICEE")),
            num(rec.get("PRICEF")),
            num(rec.get("PRICE1")),
            num(rec.get("PRICE2")),
            num(rec.get("PRICE3")),
            num(rec.get("PRICE4")),
            num(rec.get("OLDPRICE")),
            num(rec.get("PACK1")),
            num(rec.get("PACK2")),
            num(rec.get("PACK3")),
            num(rec.get("PACK4")),
            nz(rec.get("BARCODE2")),
            nz(rec.get("BARCODE3")),
            nz(rec.get("BARCODE4")),
            num(rec.get("BCOSTUS")),
            num(rec.get("BCOSTLC")),
            num(rec.get("MAXDISC")),
            num(rec.get("SALESDISC")),
            num(rec.get("PURCHDISC")),
            num(rec.get("GWEIGHT")),
            num(rec.get("NWEIGHT")),
            num(rec.get("VOLUME")),
            nz(rec.get("VATRAISON")),
            code,
        ),
    )
    updated += cur.rowcount
print("updated", updated)
ac.close()
