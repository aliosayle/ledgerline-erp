"""READ-ONLY gap audit: Minerva COFU Firebird vs ATLAS MariaDB + UI surface.

Never INSERT/UPDATE/DELETE on Firebird. ATLAS reads only.
Writes JSON report under python/ for the docs compiler.
"""
from __future__ import annotations

import json
from pathlib import Path

import pyodbc
import pymysql

import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from minerva_ib_ro import CLIENT, DRIVER, HOST, DB, RO_USER, RO_PASSWORD

OUT = Path(__file__).with_name("_probe_minerva_atlas_gap_audit.json")

# Prefer ALIOSS read-only on live COFU; fallback local desktop copy.
_pw = RO_PASSWORD
_user = RO_USER or "ALIOSS"
if not _pw:
    raise SystemExit("Set MINERVA_PASSWORD in python/.env.minerva (gitignored)")
FB_VARIANTS = [
    (
        "network",
        f"DRIVER={DRIVER};Data Source={HOST};Database={DB};"
        f"User ID={_user};Password={_pw};Client Library={CLIENT};",
    ),
    (
        "local_desktop",
        f"DRIVER={DRIVER};Database=C:\\Users\\User\\Desktop\\minerva\\COFU2026.dol;"
        f"User ID={_user};Password={_pw};Client Library={CLIENT};",
    ),
]


def load_env():
    env = {}
    for line in Path(__file__).resolve().parents[1].joinpath("backend/.env").read_text().splitlines():
        if "=" in line and not line.strip().startswith("#"):
            k, v = line.split("=", 1)
            env[k.strip()] = v.strip()
    return env


def ser(o):
    if hasattr(o, "isoformat"):
        return o.isoformat()
    if isinstance(o, dict):
        return {k: ser(v) for k, v in o.items()}
    if isinstance(o, list):
        return [ser(x) for x in o]
    if isinstance(o, (bytes, bytearray)):
        return bytes(o).decode("utf-8", "replace")
    return o


def fb_connect():
    last = None
    for name, cs in FB_VARIANTS:
        try:
            cn = pyodbc.connect(cs, timeout=45)
            print("FB_OK", name)
            return cn, name
        except Exception as e:
            last = e
            print("FB_FAIL", name, str(e)[:160])
    raise last  # type: ignore


def rows(cur, sql):
    cur.execute(sql)
    cols = [c[0] for c in cur.description]
    return [{cols[i]: r[i] for i in range(len(cols))} for r in cur.fetchall()]


def safe(report, key, fn):
    try:
        report[key] = fn()
        print("OK", key)
    except Exception as e:
        report[key] = {"error": str(e)[:500]}
        print("ERR", key, e)


def probe_firebird(report):
    cn, src = fb_connect()
    report["firebird_source"] = src
    cur = cn.cursor()

    # Core master / doc tables Ali cares about
    interest = [
        "STOCK",
        "DETDESCR",
        "DETSTOCK",
        "ITEMS",
        "INVOICE",
        "ALLITEM",
        "SACCOUNT",
        "JOURNAL",
        "SUB",
        "CURR",
        "JOB",
        "MGROUP",
        "CONTACTLIST",
        "DUES",
        "WAREHOUSEQTY2",
        "WSTOCK",
        "OBLSTOCK",
        "STOCK2",
        "TRANSACTIONTYPE",
        "USER_",
        "SITES",
        "SITE",
        "WAREHOUSE",
        "SERIALNO",
        "SERIAL",
        "PRICEGROUP",
        "PRICELIST",
        "PRICE",
        "PAYM",
        "CHEQUE",
        "CHECKS",
        "BANK",
    ]

    def table_counts():
        out = {}
        for t in interest:
            try:
                cur.execute(f"SELECT COUNT(*) FROM {t}")
                out[t] = int(cur.fetchone()[0])
            except Exception as e:
                out[t] = f"ERR:{str(e)[:120]}"
        return out

    safe(report, "fb_table_counts", table_counts)

    # Discover site-ish / price-ish / serial-ish relation names
    safe(
        report,
        "fb_relations_keyword",
        lambda: [
            str(r[0]).strip()
            for r in rows(
                cur,
                """
                SELECT RDB$RELATION_NAME FROM RDB$RELATIONS
                WHERE RDB$SYSTEM_FLAG = 0
                  AND (
                    RDB$RELATION_NAME CONTAINING 'SITE'
                    OR RDB$RELATION_NAME CONTAINING 'WARE'
                    OR RDB$RELATION_NAME CONTAINING 'PRICE'
                    OR RDB$RELATION_NAME CONTAINING 'SERIAL'
                    OR RDB$RELATION_NAME CONTAINING 'DUES'
                    OR RDB$RELATION_NAME CONTAINING 'CHEQ'
                    OR RDB$RELATION_NAME CONTAINING 'CHECK'
                    OR RDB$RELATION_NAME CONTAINING 'JOB'
                    OR RDB$RELATION_NAME CONTAINING 'GROUP'
                    OR RDB$RELATION_NAME CONTAINING 'CONTACT'
                    OR RDB$RELATION_NAME CONTAINING 'PAYM'
                    OR RDB$RELATION_NAME CONTAINING 'USER'
                    OR RDB$RELATION_NAME CONTAINING 'REPORT'
                    OR RDB$RELATION_NAME CONTAINING 'PALM'
                    OR RDB$RELATION_NAME CONTAINING 'INV'
                  )
                ORDER BY 1
                """,
            )
        ],
    )

    safe(
        report,
        "fb_invoice_ftype",
        lambda: rows(
            cur,
            """
            SELECT FTYPE, COUNT(*) AS CNT
            FROM INVOICE
            GROUP BY FTYPE
            ORDER BY FTYPE
            """,
        ),
    )

    safe(
        report,
        "fb_saccount_atype",
        lambda: rows(
            cur,
            """
            SELECT ATYPE, COUNT(*) AS CNT
            FROM SACCOUNT
            GROUP BY ATYPE
            ORDER BY ATYPE
            """,
        ),
    )

    safe(
        report,
        "fb_stock_sample_cols",
        lambda: (
            cur.execute("SELECT FIRST 1 * FROM STOCK"),
            [c[0] for c in cur.description],
        )[1],
    )

    safe(
        report,
        "fb_stock_negative_free",
        lambda: rows(
            cur,
            """
            SELECT FIRST 5 ITEM, QTY, PROFORMAQTY, OFRE,
                   (QTY - PROFORMAQTY) AS DERIVED_FREE
            FROM STOCK
            WHERE PROFORMAQTY IS NOT NULL AND QTY IS NOT NULL
              AND PROFORMAQTY > QTY
            ORDER BY (PROFORMAQTY - QTY) DESC
            """,
        ),
    )

    safe(
        report,
        "fb_detstock",
        lambda: {
            "count": rows(cur, "SELECT COUNT(*) AS C FROM DETSTOCK")[0]["C"],
            "qty_null": rows(
                cur, "SELECT COUNT(*) AS C FROM DETSTOCK WHERE QTY IS NULL"
            )[0]["C"],
            "sample": rows(cur, "SELECT FIRST 5 ITEM, SITE, QTY FROM DETSTOCK"),
        },
    )

    # JOB / MGROUP / CONTACT
    for t, key in (
        ("JOB", "fb_job"),
        ("MGROUP", "fb_mgroup"),
        ("CONTACTLIST", "fb_contact"),
        ("CURR", "fb_curr"),
        ("DUES", "fb_dues"),
    ):
        safe(
            report,
            key,
            lambda t=t: {
                "count": rows(cur, f"SELECT COUNT(*) AS C FROM {t}")[0]["C"],
                "cols": (
                    cur.execute(f"SELECT FIRST 1 * FROM {t}"),
                    [c[0] for c in cur.description],
                )[1],
                "sample": rows(cur, f"SELECT FIRST 5 * FROM {t}"),
            },
        )

    # YESNO scopes on SACCOUNT
    safe(
        report,
        "fb_yesno",
        lambda: rows(
            cur,
            """
            SELECT YESNO, COUNT(*) AS CNT
            FROM SACCOUNT
            GROUP BY YESNO
            ORDER BY 2 DESC
            """,
        ),
    )

    # Serial / price tables if present
    for t in ("SERIALNO", "SERIAL", "PRICEGROUP", "PRICELIST", "SITES", "SITE", "WAREHOUSE"):
        safe(
            report,
            f"fb_try_{t}",
            lambda t=t: {
                "count": rows(cur, f"SELECT COUNT(*) AS C FROM {t}")[0]["C"],
                "cols": (
                    cur.execute(f"SELECT FIRST 1 * FROM {t}"),
                    [c[0] for c in cur.description],
                )[1],
            },
        )

    # PAYM / cheque-ish
    for t in ("PAYM", "CHEQUE", "CHECKS"):
        safe(
            report,
            f"fb_try_{t}",
            lambda t=t: {
                "count": rows(cur, f"SELECT COUNT(*) AS C FROM {t}")[0]["C"],
                "cols": (
                    cur.execute(f"SELECT FIRST 1 * FROM {t}"),
                    [c[0] for c in cur.description],
                )[1],
            },
        )

    cn.close()


def probe_atlas(report):
    env = load_env()
    cn = pymysql.connect(
        host=env["DB_HOST"],
        user=env["DB_USER"],
        password=env["DB_PASSWORD"],
        database=env["DB_NAME"],
        port=int(env.get("DB_PORT", 3306)),
        cursorclass=pymysql.cursors.DictCursor,
    )
    cur = cn.cursor()

    cur.execute("SHOW TABLES")
    tables = sorted(r[list(r.keys())[0]] for r in cur.fetchall())
    report["atlas_tables"] = tables

    counts = {}
    for t in tables:
        try:
            cur.execute(f"SELECT COUNT(*) AS c FROM `{t}`")
            counts[t] = int(cur.fetchone()["c"])
        except Exception as e:
            counts[t] = f"ERR:{e}"
    report["atlas_counts"] = counts

    # Schema highlights
    interesting = [
        "stock_items",
        "stock_movements",
        "stock_documents",
        "stock_document_lines",
        "stock_item_sites",
        "sales_orders",
        "sales_order_lines",
        "purchase_orders",
        "purchase_order_lines",
        "vouchers",
        "voucher_lines",
        "journals",
        "journal_lines",
        "account_movements",
        "accounts",
        "currencies",
        "jobs",
        "departments",
        "contacts",
        "transaction_scopes",
        "dues",
        "cheques",
        "price_groups",
        "serial_numbers",
        "sites",
        "warehouses",
        "reports",
    ]
    present = {t: (t in tables) for t in interesting}
    report["atlas_feature_tables"] = present

    # Column presence checks
    def cols(table):
        cur.execute(f"SHOW COLUMNS FROM `{table}`")
        return [r["Field"] for r in cur.fetchall()]

    colmap = {}
    for t in [
        "stock_items",
        "vouchers",
        "sales_orders",
        "purchase_orders",
        "account_movements",
        "jobs",
        "contacts",
        "departments",
    ]:
        if t in tables:
            try:
                colmap[t] = cols(t)
            except Exception as e:
                colmap[t] = [f"ERR:{e}"]
    report["atlas_columns"] = colmap

    # Doc type censuses
    for table, col in (
        ("sales_orders", "doc_type"),
        ("purchase_orders", "doc_type"),
        ("vouchers", "doc_type"),
        ("journals", "doc_type"),
        ("stock_documents", "doc_type"),
    ):
        if table in tables:
            safe(
                report,
                f"atlas_{table}_types",
                lambda table=table, col=col: (
                    cur.execute(
                        f"SELECT `{col}` AS t, COUNT(*) AS c FROM `{table}` GROUP BY `{col}` ORDER BY c DESC"
                    ),
                    cur.fetchall(),
                )[1],
            )

    cn.close()


def main():
    report = {"mode": "read_only"}
    probe_firebird(report)
    probe_atlas(report)
    OUT.write_text(json.dumps(ser(report), indent=2, default=str), encoding="utf-8")
    print("WROTE", OUT)


if __name__ == "__main__":
    main()
