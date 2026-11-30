"""Follow-up ODBC probe: DETSTOCK, PROFORMA/BQTY, FTYPE samples (crash-safe chunks)."""
from __future__ import annotations

import json
from pathlib import Path

import pyodbc

import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from minerva_ib_ro import connect_readonly

OUT = Path(__file__).with_name("_probe_stock_odbc_plan2.json")


def connect():
    return connect_readonly(timeout=25)


def rows(cur, sql, params=None):
    cur.execute(sql, params or [])
    cols = [c[0] for c in cur.description]
    out = []
    for r in cur.fetchall():
        out.append(
            {
                cols[i]: (r[i].strip() if isinstance(r[i], str) else r[i])
                for i in range(len(cols))
            }
        )
    return out


def safe(report, key, fn):
    try:
        report[key] = fn()
        print(key, report[key] if not isinstance(report[key], list) else report[key][:5])
    except Exception as e:
        report[key] = {"error": str(e)[:400]}
        print(key, "ERR", e)


def main() -> None:
    cn = connect()
    cur = cn.cursor()
    report: dict = {}

    safe(
        report,
        "stock_f001",
        lambda: rows(
            cur,
            """
            SELECT ITEM, QTY, OFRE, PROFORMAQTY, ORDERQTY, BQTY,
                   BUY, PAY, RBUY, RPAY, ADJUSTIN, ADJUSTOUT
            FROM STOCK WHERE ITEM='F001'
            """,
        ),
    )

    safe(
        report,
        "free_formula_check",
        lambda: rows(
            cur,
            """
            SELECT ITEM, QTY, OFRE, PROFORMAQTY, ORDERQTY,
                   (QTY - PROFORMAQTY) AS QTY_MINUS_RES
            FROM STOCK WHERE ITEM IN ('F001','F003','F008','F026')
            """,
        ),
    )

    for ft in (1, 2, 3, 4, 12, 13, 14, 15, 22, 23):
        safe(
            report,
            f"inv_ftype_{ft}",
            lambda ft=ft: rows(
                cur,
                f"""
                SELECT ID, FTYPE, SID, FDATE, YESNO, CLOSING, NET, SITE, TSITE
                FROM INVOICE
                WHERE FTYPE={ft}
                ORDER BY FDATE DESC
                ROWS 5
                """,
            ),
        )

    safe(
        report,
        "invoice_all_ftypes",
        lambda: rows(
            cur, "SELECT FTYPE, COUNT(*) AS CNT FROM INVOICE GROUP BY FTYPE ORDER BY FTYPE"
        ),
    )

    safe(
        report,
        "detstock_f001",
        lambda: rows(cur, "SELECT * FROM DETSTOCK WHERE ITEM='F001' ORDER BY SITE"),
    )
    safe(
        report,
        "detstock_sum_f001",
        lambda: rows(
            cur, "SELECT SUM(QTY) AS SITE_QTY_SUM, COUNT(*) AS SITES FROM DETSTOCK WHERE ITEM='F001'"
        ),
    )

    for t in ("WSTOCK", "WAREHOUSEQTY2", "OBLSTOCK"):
        safe(
            report,
            f"{t}_f001",
            lambda t=t: rows(cur, f"SELECT * FROM {t} WHERE ITEM='F001' ROWS 30"),
        )

    safe(
        report,
        "proforma_top",
        lambda: rows(
            cur,
            """
            SELECT ITEM, DESCR1, QTY, PROFORMAQTY, ORDERQTY, BQTY
            FROM STOCK WHERE PROFORMAQTY > 0
            ORDER BY PROFORMAQTY DESC
            ROWS 20
            """,
        ),
    )
    safe(
        report,
        "orderqty_top",
        lambda: rows(
            cur,
            """
            SELECT ITEM, DESCR1, QTY, ORDERQTY, PROFORMAQTY, BQTY
            FROM STOCK WHERE ORDERQTY > 0
            ORDER BY ORDERQTY DESC
            ROWS 15
            """,
        ),
    )

    for pref in ("FO", "OR", "RS", "RP", "SI", "PI", "AO", "AI", "AT"):
        safe(
            report,
            f"items_mid_{pref}",
            lambda pref=pref: rows(
                cur,
                f"""
                SELECT FTYPE, COUNT(*) AS CNT, SUM(QTY) AS QTY_SUM
                FROM ITEMS WHERE MID STARTING WITH '{pref}'
                GROUP BY FTYPE
                """,
            ),
        )
        safe(
            report,
            f"invoice_id_{pref}",
            lambda pref=pref: rows(
                cur,
                f"""
                SELECT ID, FTYPE, FDATE, YESNO, CLOSING, NET, SID
                FROM INVOICE WHERE ID STARTING WITH '{pref}'
                ORDER BY FDATE DESC
                ROWS 5
                """,
            ),
        )

    for name, ft in [
        ("si", 1),
        ("rs", 2),
        ("pi", 3),
        ("rp", 4),
        ("fo", 12),
        ("por", 13),
        ("ao", 14),
        ("ai", 15),
        ("at", 22),
        ("f23", 23),
    ]:
        safe(
            report,
            f"join_{name}_f001",
            lambda ft=ft: rows(
                cur,
                f"""
                SELECT COUNT(*) AS CNT, SUM(it.QTY) AS QTY_SUM
                FROM ITEMS it, INVOICE i
                WHERE it.MID=i.ID AND it.ITEM='F001' AND i.FTYPE={ft}
                """,
            ),
        )

    safe(
        report,
        "ftype23_f001",
        lambda: rows(
            cur,
            """
            SELECT ID, MID, QTY, DEBITQTY, CREDITQTY, PRICE, FDATE, YESNO, SITE
            FROM ITEMS WHERE ITEM='F001' AND FTYPE=23
            ORDER BY FDATE DESC
            ROWS 20
            """,
        ),
    )

    safe(
        report,
        "fo_lines_f001_by_mid",
        lambda: rows(
            cur,
            """
            SELECT it.ID, it.MID, it.FTYPE, it.QTY, it.FDATE, i.CLOSING, i.YESNO, i.FTYPE AS INV_FTYPE
            FROM ITEMS it, INVOICE i
            WHERE it.MID=i.ID AND it.ITEM='F001' AND it.MID STARTING WITH 'FO'
            ORDER BY it.FDATE DESC
            ROWS 20
            """,
        ),
    )

    # Triggers — fetch names first, then source one-by-one to avoid driver crash
    try:
        cur.execute(
            """
            SELECT t.RDB$TRIGGER_NAME, t.RDB$RELATION_NAME
            FROM RDB$TRIGGERS t
            WHERE t.RDB$SYSTEM_FLAG=0
              AND (
                t.RDB$RELATION_NAME CONTAINING 'ITEMS'
                OR t.RDB$RELATION_NAME CONTAINING 'INVOICE'
                OR t.RDB$RELATION_NAME CONTAINING 'STOCK'
              )
            ORDER BY 2,1
            """
        )
        trig_names = [(str(r[0]).strip(), str(r[1]).strip()) for r in cur.fetchall()]
        report["trigger_names"] = [{"name": n, "rel": r} for n, r in trig_names]
        print("trigger_names", len(trig_names))
    except Exception as e:
        report["trigger_names"] = {"error": str(e)[:300]}
        trig_names = []

    snippets = []
    for name, rel in trig_names:
        try:
            cur.execute(
                """
                SELECT t.RDB$TRIGGER_SOURCE
                FROM RDB$TRIGGERS t
                WHERE t.RDB$TRIGGER_NAME = ?
                """,
                [name.ljust(31)],
            )
            row = cur.fetchone()
            src = (row[0] or "") if row else ""
            up = src.upper()
            if any(
                k in up
                for k in ("PROFORMA", "ORDERQTY", "UPDATE STOCK", "OFRE", "BQTY", "BUY", "PAY")
            ):
                snippets.append({"name": name, "rel": rel, "src": src[:7000]})
                print("SNIP", name, rel, len(src))
        except Exception as e:
            print("trigfail", name, e)
    report["trigger_snippets"] = snippets

    cn.close()
    OUT.write_text(json.dumps(report, default=str, indent=2), encoding="utf-8")
    print("WROTE", OUT)


if __name__ == "__main__":
    main()
