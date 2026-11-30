"""READ-ONLY: Minerva PAYM rows with SID2/STOTAL2 populated."""
from __future__ import annotations

import json
from pathlib import Path

import pyodbc

import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from minerva_ib_ro import HOST, DB, RO_USER, connect_readonly

USER = RO_USER
OUT = Path(__file__).with_name("_probe_paym_sid2_readonly.json")


def connect():
    return connect_readonly(timeout=30)


def main():
    out = {"source": f"ODBC {HOST} user={USER}", "read_only": True}
    cn = connect()
    cur = cn.cursor()
    cur.execute(
        """
        SELECT ID, PTYPE, SID, SID1, SID2, AMOUNT, STOTAL1, STOTAL2,
               CURRID, CURRVAL, CURRVALLC, SALESMAN, YESNO, DEBIT, DEBIT1, DEBIT2,
               CREDIT, CREDIT1, CREDIT2
        FROM PAYM
        WHERE SID2 IS NOT NULL AND SID2 <> '' AND STOTAL2 <> 0
        ROWS 8
        """
    )
    cols = [c[0] for c in cur.description]
    rows = []
    for r in cur.fetchall():
        rec = {}
        for i, c in enumerate(cols):
            v = r[i]
            if hasattr(v, "isoformat"):
                v = v.isoformat()
            rec[c] = v
        cur.execute(
            """
            SELECT SID, SDEBIT, SCREDIT, SDEBITLC, SCREDITLC, CURRVAL, CURRVALLC,
                   MGROUPID, YESNO, ATYPE
            FROM SACCOUNT WHERE TRANSNO = ? ORDER BY ID
            """,
            [rec["ID"]],
        )
        scols = [c[0] for c in cur.description]
        rec["saccount"] = [dict(zip(scols, s)) for s in cur.fetchall()]
        rows.append(rec)
    out["sid2_samples"] = rows
    cur.execute(
        """
        SELECT COUNT(*) FROM PAYM
        WHERE SID2 IS NOT NULL AND SID2 <> '' AND STOTAL2 <> 0
        """
    )
    out["sid2_nonzero_count"] = int(cur.fetchone()[0])
    # dual-currency sanity: CDF doc + USD party
    cur.execute(
        """
        SELECT P.ID, P.PTYPE, P.AMOUNT, P.STOTAL1, P.CURRID, P.CURRVAL, P.CURRVALLC,
               P.SID, P.SID1, S.SCURRID AS PARTY_SCURRID
        FROM PAYM P
        JOIN SUB S ON S.SID = P.SID
        WHERE P.CURRID <> S.SCURRID AND P.PTYPE IN (5,6,7,8,9,10)
        ROWS 3
        """
    )
    dcols = [c[0] for c in cur.description]
    dual = []
    for r in cur.fetchall():
        rec = dict(zip(dcols, r))
        for k, v in list(rec.items()):
            if hasattr(v, "isoformat"):
                rec[k] = v.isoformat()
        dual.append(rec)
    out["dual_currency_header"] = dual
    cn.close()
    OUT.write_text(json.dumps(out, indent=2, default=str), encoding="utf-8")
    print(json.dumps({"sid2_nonzero_count": out["sid2_nonzero_count"], "n": len(rows)}, indent=2))
    if rows:
        print(json.dumps(rows[0], indent=2, default=str)[:2500])


if __name__ == "__main__":
    main()
