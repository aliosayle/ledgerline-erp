"""Quick state probe for Statement open / Minerva doc coverage."""
from __future__ import annotations

import json
import urllib.request

import pymysql

cn = pymysql.connect(
    host="localhost",
    user="root",
    password="goldfish",
    database="ledgerline_erp",
    cursorclass=pymysql.cursors.DictCursor,
    read_timeout=120,
)
cur = cn.cursor()

cur.execute(
    """
    SELECT doc_family, doc_type,
      SUM(doc_id IS NULL) null_doc,
      SUM(doc_id IS NOT NULL) has_doc,
      COUNT(*) n
    FROM stock_movements
    GROUP BY doc_family, doc_type
    ORDER BY n DESC
    """
)
print("MOVEMENTS", cur.fetchall())

for label, sql in [
    ("stock_docs_sourced", "SELECT COUNT(*) c FROM stock_documents WHERE source_id IS NOT NULL"),
    ("stock_doc_lines", "SELECT COUNT(*) c FROM stock_document_lines"),
    ("sales_sourced", "SELECT COUNT(*) c FROM sales_orders WHERE source_id IS NOT NULL"),
    ("sales_lines", "SELECT COUNT(*) c FROM sales_order_lines"),
    ("purchase_sourced", "SELECT COUNT(*) c FROM purchase_orders WHERE source_id IS NOT NULL"),
    ("purchase_lines", "SELECT COUNT(*) c FROM purchase_order_lines"),
]:
    cur.execute(sql)
    print(label, cur.fetchone())

cur.execute(
    """
    SELECT m.doc_type, m.doc_no, m.doc_id,
      (SELECT id FROM sales_orders so
        WHERE so.source_id=m.doc_no OR so.doc_no=m.doc_no LIMIT 1) so_id,
      (SELECT COUNT(*) FROM sales_order_lines l
        JOIN sales_orders so ON so.id=l.sales_order_id
        WHERE so.source_id=m.doc_no OR so.doc_no=m.doc_no) so_lines
    FROM stock_movements m
    WHERE m.item_code=%s AND m.doc_type='sales_invoice' AND m.doc_no IS NOT NULL
    ORDER BY m.moved_at DESC LIMIT 1
    """,
    ("F003",),
)
print("F003_SI", cur.fetchone())

cur.execute(
    """
    SELECT m.doc_type, m.doc_no, m.doc_id,
      (SELECT id FROM stock_documents sd
        WHERE sd.source_id=m.doc_no OR sd.doc_no=m.doc_no LIMIT 1) sd_id,
      (SELECT COUNT(*) FROM stock_document_lines l
        JOIN stock_documents sd ON sd.id=l.stock_document_id
        WHERE sd.source_id=m.doc_no OR sd.doc_no=m.doc_no) sd_lines
    FROM stock_movements m
    WHERE m.item_code=%s AND m.doc_type='stock_transfer' AND m.doc_no IS NOT NULL
    ORDER BY m.moved_at DESC LIMIT 1
    """,
    ("F003",),
)
print("F003_XFER", cur.fetchone())

# linkability counts (not permanent doc_id)
cur.execute(
    """
    SELECT COUNT(*) c FROM stock_movements m
    JOIN sales_orders so ON so.source_id = m.doc_no
    WHERE m.doc_type='sales_invoice'
    """
)
print("SI_linkable_via_source_id", cur.fetchone())

cur.execute(
    """
    SELECT COUNT(*) c FROM stock_movements m
    JOIN stock_documents sd ON sd.source_id = m.doc_no
    WHERE m.doc_family='stock'
    """
)
print("STOCK_linkable_via_source_id", cur.fetchone())
cn.close()

# API resolve
req = urllib.request.Request(
    "http://127.0.0.1:3010/api/auth/login",
    data=json.dumps({"username": "admin", "password": "admin123"}).encode(),
    headers={"Content-Type": "application/json"},
    method="POST",
)
with urllib.request.urlopen(req, timeout=20) as resp:
    login = json.loads(resp.read().decode())
token = login.get("token") or (login.get("data") or {}).get("token")
print("LOGIN_OK", bool(token), list(login.keys())[:8])
