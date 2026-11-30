"""Probe DEBITQTY/CREDITQTY by FTYPE + residual PROFORMA without FO headers."""
from __future__ import annotations

import json
from pathlib import Path

import pyodbc

import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from minerva_ib_ro import connect_readonly

OUT = Path(__file__).with_name("_probe_stock_odbc_plan3.json")


def connect():
    return connect_readonly(timeout=25)


def rows(cur, sql, params=None):
    cur.execute(sql, params or [])
    cols = [c[0] for c in cur.description]
    return [
        {
            cols[i]: (r[i].strip() if isinstance(r[i], str) else r[i])
            for i in range(len(cols))
        }
        for r in cur.fetchall()
    ]


def main() -> None:
    cn = connect()
    cur = cn.cursor()
    report = {}

    report["items_ftype_signs"] = rows(
        cur,
        """
        SELECT FTYPE,
               COUNT(*) AS CNT,
               SUM(QTY) AS QTY_SUM,
               SUM(DEBITQTY) AS DEBIT_SUM,
               SUM(CREDITQTY) AS CREDIT_SUM
        FROM ITEMS
        WHERE ITEM='F001'
        GROUP BY FTYPE
        ORDER BY FTYPE
        """,
    )
    print(report["items_ftype_signs"])

    report["ftype12_any"] = rows(
        cur, "SELECT COUNT(*) AS CNT, SUM(QTY) AS QTY_SUM FROM ITEMS WHERE FTYPE=12"
    )
    report["ftype13_any"] = rows(
        cur, "SELECT COUNT(*) AS CNT, SUM(QTY) AS QTY_SUM FROM ITEMS WHERE FTYPE=13"
    )
    report["ftype12_f001"] = rows(
        cur, "SELECT COUNT(*) AS CNT, SUM(QTY*PACK+FRAC) AS RES FROM ITEMS WHERE ITEM='F001' AND FTYPE=12"
    )
    print("ftype12/13", report["ftype12_any"], report["ftype13_any"], report["ftype12_f001"])

    # Recent SI line debit/credit pattern
    report["si_line_signs"] = rows(
        cur,
        """
        SELECT ID, MID, QTY, DEBITQTY, CREDITQTY, PACK, FRAC, FTYPE, SITE
        FROM ITEMS WHERE ITEM='F001' AND FTYPE=1
        ORDER BY FDATE DESC
        ROWS 8
        """,
    )
    print("si lines", report["si_line_signs"])

    report["pi_line_signs"] = rows(
        cur,
        """
        SELECT ID, MID, QTY, DEBITQTY, CREDITQTY, PACK, FRAC, FTYPE, SITE
        FROM ITEMS WHERE FTYPE=3
        ORDER BY FDATE DESC
        ROWS 8
        """,
    )
    print("pi lines", report["pi_line_signs"])

    report["ao_ai_at_signs"] = rows(
        cur,
        """
        SELECT FTYPE, ID, MID, QTY, DEBITQTY, CREDITQTY, SITE, TSITE
        FROM ITEMS WHERE ITEM='F001' AND FTYPE IN (14,15,22)
        ORDER BY FDATE DESC
        ROWS 12
        """,
    )
    print("ao/ai/at", report["ao_ai_at_signs"])

    # ALLITEM role
    try:
        cur.execute(
            """
            SELECT rf.RDB$FIELD_NAME FROM RDB$RELATION_FIELDS rf
            WHERE rf.RDB$RELATION_NAME CONTAINING 'ALLITEM'
            ORDER BY rf.RDB$FIELD_POSITION
            """
        )
        report["allitem_cols"] = [str(r[0]).strip() for r in cur.fetchall()]
        report["allitem_f001"] = rows(
            cur,
            """
            SELECT FTYPE, COUNT(*) AS CNT, SUM(DEBITQTY) AS D, SUM(CREDITQTY) AS C
            FROM ALLITEM WHERE ITEM='F001'
            GROUP BY FTYPE ORDER BY FTYPE
            """,
        )
        print("ALLITEM", report["allitem_f001"])
    except Exception as e:
        report["allitem"] = {"error": str(e)[:300]}

    # How many stock items + compare formula QTY vs components
    report["qty_formula_sample"] = rows(
        cur,
        """
        SELECT ITEM, QTY, BQTY, BUY, RBUY, PAY, RPAY, ADJUSTIN, ADJUSTOUT, PRODIN, PRODOUT, JQTY,
               (BQTY+BUY-RBUY-PAY+RPAY+ADJUSTIN-ADJUSTOUT+PRODIN-PRODOUT+JQTY) AS FORMULA_QTY
        FROM STOCK WHERE ITEM IN ('F001','F003','F008','F527')
        """,
    )
    print("formula", report["qty_formula_sample"])

    cn.close()
    OUT.write_text(json.dumps(report, default=str, indent=2), encoding="utf-8")
    print("WROTE", OUT)


if __name__ == "__main__":
    main()
