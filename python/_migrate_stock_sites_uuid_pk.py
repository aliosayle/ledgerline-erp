"""One-shot: promote stock_sites PK from site_code → UUID id (keep site_code unique)."""
from __future__ import annotations

import uuid

import pymysql

cn = pymysql.connect(
    host="localhost",
    user="root",
    password="goldfish",
    database="ledgerline_erp",
    autocommit=True,
    cursorclass=pymysql.cursors.DictCursor,
)
cur = cn.cursor()
cur.execute("SHOW COLUMNS FROM stock_sites")
cols = {c["Field"]: c for c in cur.fetchall()}
print("before", {k: (v["Type"], v["Key"]) for k, v in cols.items() if k in ("id", "site_code")})

if "id" not in cols:
    cur.execute("ALTER TABLE stock_sites ADD COLUMN id VARCHAR(36) NULL FIRST")
    cur.execute("SELECT site_code FROM stock_sites WHERE id IS NULL OR id = ''")
    for r in cur.fetchall():
        cur.execute(
            "UPDATE stock_sites SET id=%s WHERE site_code=%s AND (id IS NULL OR id='')",
            (str(uuid.uuid4()), r["site_code"]),
        )
    cur.execute("ALTER TABLE stock_sites MODIFY COLUMN id VARCHAR(36) NOT NULL")
    try:
        cur.execute("ALTER TABLE stock_sites DROP PRIMARY KEY")
    except Exception as e:
        print("drop pk", e)
    cur.execute("ALTER TABLE stock_sites ADD PRIMARY KEY (id)")
    try:
        cur.execute("ALTER TABLE stock_sites ADD UNIQUE KEY uq_stock_sites_code (site_code)")
    except Exception as e:
        print("add unique", e)
else:
    # ensure PK is on id
    if cols["id"]["Key"] != "PRI":
        try:
            cur.execute("ALTER TABLE stock_sites DROP PRIMARY KEY")
        except Exception as e:
            print("drop pk", e)
        cur.execute("UPDATE stock_sites SET id=%s WHERE id IS NULL OR id=''", (str(uuid.uuid4()),))
        # backfill any nulls one-by-one
        cur.execute("SELECT site_code FROM stock_sites WHERE id IS NULL OR id=''")
        for r in cur.fetchall():
            cur.execute(
                "UPDATE stock_sites SET id=%s WHERE site_code=%s",
                (str(uuid.uuid4()), r["site_code"]),
            )
        cur.execute("ALTER TABLE stock_sites MODIFY COLUMN id VARCHAR(36) NOT NULL")
        cur.execute("ALTER TABLE stock_sites ADD PRIMARY KEY (id)")
    if cols["site_code"]["Key"] == "PRI":
        pass
    elif cols["site_code"]["Key"] not in ("UNI",):
        try:
            cur.execute("ALTER TABLE stock_sites ADD UNIQUE KEY uq_stock_sites_code (site_code)")
        except Exception as e:
            print("add unique", e)

cur.execute("SHOW COLUMNS FROM stock_sites")
cols = {c["Field"]: c for c in cur.fetchall()}
print("after", {k: (v["Type"], v["Key"]) for k, v in cols.items() if k in ("id", "site_code")})
cur.execute("SELECT id, site_code, site_name FROM stock_sites WHERE site_code IN ('74','26')")
print(cur.fetchall())
cur.execute("SELECT COUNT(*) c FROM stock_sites")
print("count", cur.fetchone())
cn.close()
print("done")
