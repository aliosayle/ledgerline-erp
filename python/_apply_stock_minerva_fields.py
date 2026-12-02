"""Apply stock Minerva field migration to local ATLAS MariaDB."""
from __future__ import annotations

import os
from pathlib import Path

import pymysql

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

sql_path = ROOT / "database" / "migrate_stock_item_minerva_fields.sql"
raw = sql_path.read_text(encoding="utf-8")
# strip USE + comments; split on ;
stmts = []
buf = []
for line in raw.splitlines():
    s = line.strip()
    if not s or s.startswith("--"):
        continue
    if s.upper().startswith("USE "):
        continue
    buf.append(line)
    if s.endswith(";"):
        stmts.append("\n".join(buf))
        buf = []

cn = pymysql.connect(
    host=os.environ.get("DB_HOST", "localhost"),
    user=os.environ.get("DB_USER", "root"),
    password=os.environ.get("DB_PASSWORD", ""),
    database=os.environ.get("DB_NAME", "ledgerline_erp"),
    port=int(os.environ.get("DB_PORT", "3306")),
    autocommit=True,
)
cur = cn.cursor()
for i, stmt in enumerate(stmts, 1):
    try:
        cur.execute(stmt)
        print(f"OK {i}/{len(stmts)}")
    except Exception as e:
        print(f"ERR {i}: {e}\n{stmt[:200]}")
cur.execute("SHOW COLUMNS FROM stock_items LIKE 'price_%'")
print("price cols", cur.fetchall())
cur.execute("SHOW TABLES LIKE 'stock_site%'")
print("tables", cur.fetchall())
cur.execute("SHOW TABLES LIKE 'stock_intprice%'")
print("intprice", cur.fetchall())
cn.close()
