"""Read-only Devart ODBC probe: Minerva STOCK movement model for ATLAS plan."""
from __future__ import annotations

import json
from pathlib import Path

import pyodbc

CLIENT = r"C:\Windows\System32\ibclient64.dll"
DRIVER = "{Devart ODBC Driver for InterBase}"
OUT = Path(__file__).with_name("_probe_stock_odbc_plan.json")

# Prefer ALIOSS (read-only). Passwords from env / python/.env.minerva.
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from minerva_ib_ro import RO_USER, RO_PASSWORD

USERS = [(RO_USER, RO_PASSWORD)]
HOST = "100.200.10.1"
DB = r"D:\dolly2008\COFU2026.DOL"


def connect(user: str, password: str):
    cs = (
        f"DRIVER={DRIVER};Data Source={HOST};Database={DB};"
        f"User ID={user};Password={password};Client Library={CLIENT};"
    )
    return pyodbc.connect(cs, timeout=25)


def fetch(cur, sql: str, params=None):
    cur.execute(sql, params or [])
    cols = [c[0] for c in cur.description] if cur.description else []
    rows = []
    for r in cur.fetchall():
        rec = {}
        for i, c in enumerate(cols):
            v = r[i]
            if isinstance(v, str):
                v = v.strip()
            rec[c] = v
        rows.append(rec)
    return cols, rows


def main() -> None:
    report: dict = {"db": "cofu2026", "host": HOST}
    cn = None
    for user, pwd in USERS:
        try:
            cn = connect(user, pwd)
            report["user"] = user
            print("CONNECTED", user)
            break
        except Exception as e:
            print("CONNECT_FAIL", user, e)
    if not cn:
        raise SystemExit(2)

    cur = cn.cursor()

    # Table list (no TRIM — older InterBase)
    cur.execute(
        """
        SELECT RDB$RELATION_NAME
        FROM RDB$RELATIONS
        WHERE RDB$SYSTEM_FLAG=0 AND RDB$VIEW_BLR IS NULL
        ORDER BY 1
        """
    )
    names = [str(r[0]).strip() for r in cur.fetchall()]
    keys = (
        "STOCK",
        "ITEM",
        "STTRANS",
        "MOV",
        "WARE",
        "TRANSFER",
        "ADJUST",
        "ALLSTOCK",
        "DETSTOCK",
        "SERIAL",
        "PROFORMA",
        "INVENT",
        "PALM",
        "HIST",
        "SITE",
    )
    interesting = [n for n in names if any(k in n.upper() for k in keys)]
    report["table_count"] = len(names)
    report["interesting"] = interesting
    print("interesting", interesting)

    _, f001 = fetch(
        cur,
        """
        SELECT ITEM, DESCR1, QTY, OFRE, PROFORMAQTY, ORDERQTY, BQTY,
               ADJUSTIN, ADJUSTOUT, BUY, PAY, RBUY, RPAY, PRODIN, PRODOUT,
               WHEREIS, STYPE, CATEGORY, SUBCAT1
        FROM STOCK WHERE ITEM='F001'
        """,
    )
    report["stock_f001"] = f001
    print("STOCK_F001", f001)

    _, by_ft = fetch(
        cur,
        """
        SELECT FTYPE, COUNT(*) AS CNT, SUM(QTY) AS QTY_SUM
        FROM ITEMS WHERE ITEM='F001'
        GROUP BY FTYPE
        ORDER BY FTYPE
        """,
    )
    report["items_f001_by_ftype"] = by_ft
    print("ITEMS_BY_FTYPE", by_ft)

    queries = {
        "all_fo_f001": """
            SELECT COUNT(*) AS CNT, COALESCE(SUM(it.QTY),0) AS QTY_SUM
            FROM ITEMS it JOIN INVOICE i ON i.ID=it.MID
            WHERE it.ITEM='F001' AND i.FTYPE=12
        """,
        "open_fo_f001": """
            SELECT COUNT(*) AS CNT, COALESCE(SUM(it.QTY),0) AS QTY_SUM
            FROM ITEMS it JOIN INVOICE i ON i.ID=it.MID
            WHERE it.ITEM='F001' AND i.FTYPE=12
              AND (i.CLOSED IS NULL OR i.CLOSED=0)
        """,
        "open_or_f001": """
            SELECT COUNT(*) AS CNT, COALESCE(SUM(it.QTY),0) AS QTY_SUM
            FROM ITEMS it JOIN INVOICE i ON i.ID=it.MID
            WHERE it.ITEM='F001' AND i.FTYPE=13
              AND (i.CLOSED IS NULL OR i.CLOSED=0)
        """,
        "si_f001": """
            SELECT COUNT(*) AS CNT, COALESCE(SUM(it.QTY),0) AS QTY_SUM
            FROM ITEMS it JOIN INVOICE i ON i.ID=it.MID
            WHERE it.ITEM='F001' AND i.FTYPE=1
        """,
        "rs_f001": """
            SELECT COUNT(*) AS CNT, COALESCE(SUM(it.QTY),0) AS QTY_SUM
            FROM ITEMS it JOIN INVOICE i ON i.ID=it.MID
            WHERE it.ITEM='F001' AND i.FTYPE=2
        """,
        "pi_f001": """
            SELECT COUNT(*) AS CNT, COALESCE(SUM(it.QTY),0) AS QTY_SUM
            FROM ITEMS it JOIN INVOICE i ON i.ID=it.MID
            WHERE it.ITEM='F001' AND i.FTYPE=3
        """,
        "rp_f001": """
            SELECT COUNT(*) AS CNT, COALESCE(SUM(it.QTY),0) AS QTY_SUM
            FROM ITEMS it JOIN INVOICE i ON i.ID=it.MID
            WHERE it.ITEM='F001' AND i.FTYPE=4
        """,
        "ao_f001": """
            SELECT COUNT(*) AS CNT, COALESCE(SUM(it.QTY),0) AS QTY_SUM
            FROM ITEMS it JOIN INVOICE i ON i.ID=it.MID
            WHERE it.ITEM='F001' AND i.FTYPE=14
        """,
        "ai_f001": """
            SELECT COUNT(*) AS CNT, COALESCE(SUM(it.QTY),0) AS QTY_SUM
            FROM ITEMS it JOIN INVOICE i ON i.ID=it.MID
            WHERE it.ITEM='F001' AND i.FTYPE=15
        """,
        "at_f001": """
            SELECT COUNT(*) AS CNT, COALESCE(SUM(it.QTY),0) AS QTY_SUM
            FROM ITEMS it JOIN INVOICE i ON i.ID=it.MID
            WHERE it.ITEM='F001' AND i.FTYPE=22
        """,
    }
    for name, sql in queries.items():
        try:
            _, rows = fetch(cur, sql)
            report[name] = rows
            print(name, rows)
        except Exception as e:
            report[name] = {"error": str(e)[:400]}
            print(name, "ERR", e)

    try:
        _, fo = fetch(
            cur,
            """
            SELECT i.ID, i.FTYPE, i.ADATE, i.CLOSED, it.QTY, it.PACK, it.PRICE
            FROM ITEMS it
            JOIN INVOICE i ON i.ID=it.MID
            WHERE it.ITEM='F001' AND i.FTYPE=12
            ORDER BY i.ADATE DESC
            ROWS 15
            """,
        )
        report["fo_f001_recent"] = fo
        print("FO recent count", len(fo), fo[:5])
    except Exception as e:
        report["fo_f001_recent"] = {"error": str(e)[:400]}
        print("FO ERR", e)

    try:
        _, adj = fetch(
            cur,
            """
            SELECT i.ID, i.FTYPE, i.ADATE, it.QTY, it.DEBITQTY, it.CREDITQTY, it.SITE, it.TSITE
            FROM ITEMS it
            JOIN INVOICE i ON i.ID=it.MID
            WHERE it.ITEM='F001' AND i.FTYPE IN (14,15,22,23)
            ORDER BY i.ADATE DESC
            ROWS 20
            """,
        )
        report["adj_transfer_f001"] = adj
        print("adj/transfer", adj[:8])
    except Exception as e:
        report["adj_transfer_f001"] = {"error": str(e)[:400]}

    # Movement-ish table columns
    report["movement_table_cols"] = {}
    for tname in interesting:
        up = tname.upper()
        if any(
            x in up
            for x in (
                "TRANS",
                "MOV",
                "LOG",
                "HIST",
                "ADJUST",
                "WARE",
                "TRANSFER",
                "INVENT",
                "ALLSTOCK",
                "DETSTOCK",
            )
        ):
            try:
                cur.execute(
                    """
                    SELECT rf.RDB$FIELD_NAME
                    FROM RDB$RELATION_FIELDS rf
                    WHERE rf.RDB$RELATION_NAME = ?
                    ORDER BY rf.RDB$FIELD_POSITION
                    """,
                    [tname.ljust(31)],
                )
                cols = [str(r[0]).strip() for r in cur.fetchall()]
                if not cols:
                    cur.execute(
                        """
                        SELECT rf.RDB$FIELD_NAME
                        FROM RDB$RELATION_FIELDS rf
                        WHERE rf.RDB$RELATION_NAME CONTAINING ?
                        ORDER BY rf.RDB$FIELD_POSITION
                        """,
                        [tname],
                    )
                    cols = [str(r[0]).strip() for r in cur.fetchall()]
                report["movement_table_cols"][tname] = cols
                print("COLS", tname, cols[:40])
            except Exception as e:
                report["movement_table_cols"][tname] = {"error": str(e)[:200]}

    _, samples = fetch(
        cur,
        """
        SELECT ITEM, QTY, OFRE, PROFORMAQTY, ORDERQTY, BQTY,
               BUY, PAY, RBUY, RPAY, ADJUSTIN, ADJUSTOUT
        FROM STOCK
        WHERE ITEM STARTING WITH 'F00'
        ORDER BY ITEM
        ROWS 8
        """,
    )
    report["stock_f00x"] = samples

    _, ft_census = fetch(
        cur,
        """
        SELECT FTYPE, COUNT(*) AS CNT
        FROM INVOICE
        WHERE FTYPE IN (1,2,3,4,12,13,14,15,22,23)
        GROUP BY FTYPE
        ORDER BY FTYPE
        """,
    )
    report["invoice_ftype_census"] = ft_census
    print("INVOICE ftypes", ft_census)

    # Trigger names on ITEMS/STOCK/INVOICE
    try:
        cur.execute(
            """
            SELECT t.RDB$TRIGGER_NAME, t.RDB$RELATION_NAME, t.RDB$TRIGGER_TYPE
            FROM RDB$TRIGGERS t
            WHERE t.RDB$SYSTEM_FLAG=0
              AND (
                t.RDB$RELATION_NAME CONTAINING 'ITEMS'
                OR t.RDB$RELATION_NAME CONTAINING 'STOCK'
                OR t.RDB$RELATION_NAME CONTAINING 'INVOICE'
              )
            ORDER BY 2,1
            """
        )
        report["triggers"] = [
            {
                "name": str(r[0]).strip(),
                "rel": str(r[1]).strip(),
                "type": r[2],
            }
            for r in cur.fetchall()
        ]
        print("triggers", len(report["triggers"]))
    except Exception as e:
        report["triggers"] = {"error": str(e)[:400]}

    # Trigger sources mentioning balance fields
    try:
        cur.execute(
            """
            SELECT t.RDB$TRIGGER_NAME, t.RDB$RELATION_NAME, t.RDB$TRIGGER_SOURCE
            FROM RDB$TRIGGERS t
            WHERE t.RDB$SYSTEM_FLAG=0
              AND (
                UPPER(t.RDB$TRIGGER_SOURCE) CONTAINING 'PROFORMAQTY'
                OR UPPER(t.RDB$TRIGGER_SOURCE) CONTAINING 'ORDERQTY'
                OR UPPER(t.RDB$TRIGGER_SOURCE) CONTAINING 'UPDATE STOCK'
              )
            """
        )
        snippets = []
        for r in cur.fetchall():
            snippets.append(
                {
                    "name": str(r[0]).strip(),
                    "rel": str(r[1]).strip(),
                    "src": (r[2] or "")[:4000],
                }
            )
        report["trigger_snippets"] = snippets
        print("snippets", [(s["name"], s["rel"], len(s["src"])) for s in snippets])
    except Exception as e:
        report["trigger_snippets"] = {"error": str(e)[:400]}

    # BQTY meaning: compare to cumulative PAY or SI qty signs
    _, bqty_check = fetch(
        cur,
        """
        SELECT ITEM, QTY, BQTY, PAY, BUY, RBUY, RPAY, ADJUSTIN, ADJUSTOUT, PROFORMAQTY, ORDERQTY
        FROM STOCK WHERE ITEM IN ('F001','F003','F008','F026')
        ORDER BY ITEM
        """,
    )
    report["bqty_check"] = bqty_check

    cn.close()
    OUT.write_text(json.dumps(report, default=str, indent=2), encoding="utf-8")
    print("WROTE", OUT)


if __name__ == "__main__":
    main()
