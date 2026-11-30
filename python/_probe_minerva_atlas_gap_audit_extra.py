"""READ-ONLY Firebird follow-up for gap audit (ROWS dialect, safer queries)."""
from __future__ import annotations

import json
from pathlib import Path

import pyodbc

import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from minerva_ib_ro import connect_readonly

OUT = Path(__file__).with_name("_probe_minerva_atlas_gap_audit_extra.json")


def q(cur, sql):
    cur.execute(sql)
    cols = [c[0] for c in cur.description]
    return [{cols[i]: r[i] for i in range(len(cols))} for r in cur.fetchall()]


def main():
    cn = connect_readonly(timeout=60)
    cur = cn.cursor()
    out = {}

    cur.execute("SELECT * FROM STOCK ROWS 1")
    out["stock_cols"] = [c[0] for c in cur.description]
    print("OK stock_cols", len(out["stock_cols"]))

    # Neg free without ORDER BY ROWS combo
    out["neg_free"] = q(
        cur,
        """
        SELECT ITEM, QTY, PROFORMAQTY, OFRE
        FROM STOCK
        WHERE PROFORMAQTY IS NOT NULL AND QTY IS NOT NULL AND PROFORMAQTY > QTY
        ROWS 5
        """,
    )
    print("OK neg_free", len(out["neg_free"]))

    out["detstock"] = {
        "count": q(cur, "SELECT COUNT(*) AS C FROM DETSTOCK")[0]["C"],
        "qty_null": q(cur, "SELECT COUNT(*) AS C FROM DETSTOCK WHERE QTY IS NULL")[0]["C"],
        "sample": q(cur, "SELECT ITEM, SITE, QTY FROM DETSTOCK ROWS 5"),
    }
    print("OK detstock")

    for t in [
        "JOB",
        "MGROUP",
        "CONTACTLIST",
        "CURR",
        "DUES",
        "PRICEGROUP",
        "SITES",
        "PAYM",
        "TRANSACTIONTYPE",
        "USER_",
    ]:
        try:
            cur.execute(f"SELECT * FROM {t} ROWS 1")
            cols = [c[0] for c in cur.description]
            cnt = q(cur, f"SELECT COUNT(*) AS C FROM {t}")[0]["C"]
            sample = q(cur, f"SELECT * FROM {t} ROWS 3")
            out[t] = {"count": cnt, "cols": cols, "sample": sample}
            print("OK", t, cnt)
        except Exception as e:
            out[t] = {"error": str(e)[:240]}
            print("ERR", t, str(e)[:120])

    # Targeted extra table probes (avoid full relation dump — can crash driver)
    candidates = [
        "SERIALS",
        "SERIALNO",
        "ITEMSERIAL",
        "STOCKSERIAL",
        "PRICES",
        "PRICELIST",
        "PRICECHANGE",
        "CHGPRICE",
        "WAREHOUSEQTY",
        "WAREHOUSEQTY2",
        "WSTOCK",
        "SITEMASTER",
        "SITEM",
        "SITELIST",
        "PALM",
        "PALMDATA",
        "REPORTS",
        "REP",
        "CHEQUE",
        "CHECKS",
        "CHECKINFO",
        "BANKCHEQ",
        "ATYPE25",
        "INVENTORY",
        "INVCOUNT",
        "STOCKCOUNT",
    ]
    extra = {}
    for name in candidates:
        try:
            c = q(cur, f"SELECT COUNT(*) AS C FROM {name}")[0]["C"]
            extra[name] = c
            print("CNT", name, c)
        except Exception as e:
            msg = str(e)
            if "Table unknown" in msg or "-204" in msg:
                continue
            extra[name] = "ERR:" + msg[:100]
            print("ERR", name, msg[:80])
    out["extra_counts"] = extra

    try:
        out["atype25_sample"] = q(
            cur,
            """
            SELECT ATYPE, TRANSNO, SID, SDEBIT, SCREDIT, ADATE
            FROM SACCOUNT
            WHERE ATYPE = 25
            ROWS 5
            """,
        )
        print("OK atype25")
    except Exception as e:
        out["atype25_sample"] = {"error": str(e)[:200]}

    # DUES cols / meaning
    try:
        cur.execute("SELECT * FROM DUES ROWS 1")
        out["DUES_cols"] = [c[0] for c in cur.description]
    except Exception as e:
        out["DUES_cols"] = {"error": str(e)[:200]}

    # PAYM cols
    try:
        cur.execute("SELECT * FROM PAYM ROWS 1")
        out["PAYM_cols"] = [c[0] for c in cur.description]
    except Exception as e:
        out["PAYM_cols"] = {"error": str(e)[:200]}

    # SITES meaning
    try:
        cur.execute("SELECT * FROM SITES ROWS 1")
        out["SITES_cols"] = [c[0] for c in cur.description]
        out["SITES_sample"] = q(cur, "SELECT * FROM SITES ROWS 5")
    except Exception as e:
        out["SITES_detail"] = {"error": str(e)[:200]}

    # Invoice ftypes missing in COFU (2,4,12,13)
    out["invoice_ftype_empty"] = q(
        cur,
        """
        SELECT FTYPE, COUNT(*) AS CNT FROM INVOICE
        WHERE FTYPE IN (2,4,12,13)
        GROUP BY FTYPE
        """,
    )

    # yesno SC count
    out["yesno_sc"] = q(
        cur,
        "SELECT COUNT(*) AS C FROM SACCOUNT WHERE YESNO = 'SC'",
    )

    OUT.write_text(json.dumps(out, indent=2, default=str), encoding="utf-8")
    print("WROTE", OUT)
    cn.close()


if __name__ == "__main__":
    main()
