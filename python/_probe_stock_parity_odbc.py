"""READ-ONLY Minerva COFU probe: stock op signs, FTYPE, SID vs ATLAS rules."""
from __future__ import annotations

import json

import pyodbc

CLIENT = r"C:\Windows\System32\ibclient64.dll"
DRIVER = "{Devart ODBC Driver for InterBase}"
OUT = "python/_probe_stock_parity_odbc.json"


def connect():
    return pyodbc.connect(
        f"DRIVER={DRIVER};Data Source=100.200.10.1;Database=D:\\dolly2008\\COFU2026.DOL;"
        f"User ID=DOLLYSOFT;Password=!@#$!$;Client Library={CLIENT};",
        timeout=60,
    )


def rows(cur, sql):
    cur.execute(sql)
    cols = [c[0] for c in cur.description]
    return [{cols[i]: r[i] for i in range(len(cols))} for r in cur.fetchall()]


def ser(o):
    if hasattr(o, "isoformat"):
        return o.isoformat()
    if isinstance(o, dict):
        return {k: ser(v) for k, v in o.items()}
    if isinstance(o, list):
        return [ser(x) for x in o]
    if isinstance(o, bytes):
        return o.decode("utf-8", "replace")
    return o


def safe(report, key, fn):
    try:
        report[key] = fn()
        print("OK", key)
    except Exception as e:
        report[key] = {"error": str(e)}
        print("ERR", key, e)


def main():
    report = {}
    cn = connect()
    cur = cn.cursor()

    safe(
        report,
        "ftype_qty_signs",
        lambda: rows(
            cur,
            """
            SELECT FTYPE,
                   COUNT(*) AS CNT,
                   SUM(DEBITQTY) AS SUM_DEBIT,
                   SUM(CREDITQTY) AS SUM_CREDIT,
                   SUM(DEBITQTY - CREDITQTY) AS SUM_DELTA
            FROM ITEMS
            WHERE FTYPE IN (1,2,3,4,12,13,14,15,22,23)
            GROUP BY FTYPE
            ORDER BY FTYPE
            """,
        ),
    )

    safe(
        report,
        "f001_by_ftype",
        lambda: rows(
            cur,
            """
            SELECT FTYPE, COUNT(*) AS CNT,
                   SUM(DEBITQTY) AS SUM_DEBIT, SUM(CREDITQTY) AS SUM_CREDIT,
                   SUM(DEBITQTY-CREDITQTY) AS SUM_DELTA
            FROM ITEMS WHERE ITEM='F001' AND FTYPE IN (1,3,14,15,22,23)
            GROUP BY FTYPE ORDER BY FTYPE
            """,
        ),
    )

    safe(
        report,
        "stock_f001",
        lambda: rows(
            cur,
            "SELECT ITEM, QTY, PROFORMAQTY, ORDERQTY, BQTY, OFRE FROM STOCK WHERE ITEM='F001'",
        ),
    )

    safe(
        report,
        "transfer_samples",
        lambda: rows(
            cur,
            """
            SELECT ID, ITEM, FTYPE, DEBITQTY, CREDITQTY, SITE, TSITE, MID
            FROM ITEMS WHERE FTYPE=22 AND ITEM='F001'
            ORDER BY FDATE DESC
            ROWS 8
            """,
        ),
    )

    safe(
        report,
        "ai_samples",
        lambda: rows(
            cur,
            """
            SELECT ID, ITEM, DEBITQTY, CREDITQTY, SITE, MID, FDATE
            FROM ITEMS WHERE FTYPE=15 AND ITEM='F001' ORDER BY FDATE DESC ROWS 5
            """,
        ),
    )
    safe(
        report,
        "ao_samples",
        lambda: rows(
            cur,
            """
            SELECT ID, ITEM, DEBITQTY, CREDITQTY, SITE, MID, FDATE
            FROM ITEMS WHERE FTYPE=14 AND ITEM='F001' ORDER BY FDATE DESC ROWS 5
            """,
        ),
    )
    safe(
        report,
        "opening_samples",
        lambda: rows(
            cur,
            """
            SELECT ID, ITEM, DEBITQTY, CREDITQTY, SITE, MID, FDATE
            FROM ITEMS WHERE FTYPE=23 AND ITEM='F001' ORDER BY FDATE DESC ROWS 5
            """,
        ),
    )

    for ft, key in ((14, "ao_sid_dist"), (15, "ai_sid_dist"), (23, "oq_sid_dist"), (22, "at_sid_dist")):
        safe(
            report,
            key,
            lambda ft=ft: rows(
                cur,
                f"""
                SELECT SID, COUNT(*) AS CNT FROM INVOICE WHERE FTYPE={ft}
                GROUP BY SID ORDER BY 2 DESC
                ROWS 10
                """,
            ),
        )

    safe(
        report,
        "ai_invoice_samples",
        lambda: rows(
            cur,
            """
            SELECT ID, FTYPE, SID, SID2, TOTAL, STOTAL, FDATE
            FROM INVOICE WHERE FTYPE=15 ORDER BY FDATE DESC ROWS 8
            """,
        ),
    )
    safe(
        report,
        "ao_invoice_samples",
        lambda: rows(
            cur,
            """
            SELECT ID, FTYPE, SID, SID2, TOTAL, STOTAL, FDATE
            FROM INVOICE WHERE FTYPE=14 ORDER BY FDATE DESC ROWS 8
            """,
        ),
    )
    safe(
        report,
        "oq_invoice_samples",
        lambda: rows(
            cur,
            """
            SELECT ID, FTYPE, SID, SID2, TOTAL, STOTAL, FDATE
            FROM INVOICE WHERE FTYPE=23 ORDER BY FDATE DESC ROWS 8
            """,
        ),
    )

    # Free identity check
    safe(
        report,
        "free_identity_top",
        lambda: rows(
            cur,
            """
            SELECT ITEM, QTY, PROFORMAQTY, OFRE,
                   (QTY - PROFORMAQTY) AS QTY_MINUS_RES
            FROM STOCK WHERE PROFORMAQTY > 0
            ORDER BY PROFORMAQTY DESC
            ROWS 10
            """,
        ),
    )

    cn.close()
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(ser(report), f, indent=2, default=str)
    print("wrote", OUT)
    for r in report.get("ftype_qty_signs") or []:
        if isinstance(r, dict) and "FTYPE" in r:
            print(
                "FTYPE",
                r["FTYPE"],
                "n=",
                r["CNT"],
                "D=",
                r["SUM_DEBIT"],
                "C=",
                r["SUM_CREDIT"],
                "Δ=",
                r["SUM_DELTA"],
            )


if __name__ == "__main__":
    main()
