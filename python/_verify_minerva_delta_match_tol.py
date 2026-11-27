"""Re-verify delta match with DECIMAL(18,4) tolerance; write summary JSON."""
from __future__ import annotations

import json
import random
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path

import mysql.connector
import pyodbc

PRIOR = 777819196
Q = Decimal("0.0001")
OUT = Path(__file__).with_name("_verify_minerva_delta_match_tol.json")
CLIENT = r"C:\Windows\System32\ibclient64.dll"
DRIVER = "{Devart ODBC Driver for InterBase}"


def q(v) -> Decimal:
    return Decimal(str(v or 0)).quantize(Q, rounding=ROUND_HALF_UP)


def main():
    con = pyodbc.connect(
        f"DRIVER={DRIVER};Data Source=100.200.10.1;Database=D:\\dolly2008\\COFU2026.DOL;"
        f"User ID=ALIOSS;Password=Ali@123;Client Library={CLIENT};",
        timeout=30,
    )
    ib = con.cursor()
    cn = mysql.connector.connect(
        host="localhost", user="root", password="goldfish", database="ledgerline_erp"
    )
    cur = cn.cursor(dictionary=True)

    cur.execute(
        """
        SELECT id, journal_id, account_code, entry_date, trans_no,
               debit, credit, debit_lc, credit_lc
        FROM account_movements WHERE id > %s
        ORDER BY id DESC LIMIT 800
        """,
        (PRIOR,),
    )
    rows = cur.fetchall()
    ids = [int(r["id"]) for r in rows]
    atlas = {int(r["id"]): r for r in rows}

    matched = mismatched = 0
    mism = []
    for i in range(0, len(ids), 100):
        chunk = ids[i : i + 100]
        ph = ",".join("?" * len(chunk))
        ib.execute(
            f"SELECT ID,JID,SID,ADATE,TRANSNO,SDEBIT,SCREDIT,SDEBITLC,SCREDITLC "
            f"FROM SACCOUNT WHERE ID IN ({ph})",
            chunk,
        )
        cols = [d[0].upper() for d in ib.description]
        for r in ib.fetchall():
            d = dict(zip(cols, r))
            a = atlas[int(d["ID"])]
            ad = (
                d["ADATE"].strftime("%Y-%m-%d")
                if hasattr(d["ADATE"], "strftime")
                else str(d["ADATE"])[:10]
            )
            diffs = []
            if str(a["account_code"]).strip() != str(d["SID"]).strip():
                diffs.append("account_code")
            if int(a["journal_id"]) != int(d["JID"]):
                diffs.append("journal_id")
            if (a["trans_no"] or None) != (str(d["TRANSNO"] or "").strip() or None):
                diffs.append("trans_no")
            if str(a["entry_date"]) != ad:
                diffs.append("entry_date")
            if q(a["debit"]) != q(d["SDEBIT"]):
                diffs.append(("debit", str(a["debit"]), str(d["SDEBIT"])))
            if q(a["credit"]) != q(d["SCREDIT"]):
                diffs.append(("credit", str(a["credit"]), str(d["SCREDIT"])))
            if q(a["debit_lc"]) != q(d["SDEBITLC"]):
                diffs.append(("debit_lc", str(a["debit_lc"]), str(d["SDEBITLC"])))
            if q(a["credit_lc"]) != q(d["SCREDITLC"]):
                diffs.append(("credit_lc", str(a["credit_lc"]), str(d["SCREDITLC"])))
            if diffs:
                mismatched += 1
                if len(mism) < 20:
                    mism.append({"id": int(d["ID"]), "diffs": diffs})
            else:
                matched += 1

    line = {
        "checked": matched + mismatched,
        "matched": matched,
        "mismatched": mismatched,
        "match_pct": round(100 * matched / (matched + mismatched), 3)
        if (matched + mismatched)
        else None,
        "sample_mismatches": mism,
    }

    cur.execute(
        """
        SELECT account_code, SUM(debit) d, SUM(credit) c, SUM(debit_lc) dl, SUM(credit_lc) cl, COUNT(*) n
        FROM account_movements WHERE id>%s
        GROUP BY account_code ORDER BY n DESC LIMIT 25
        """,
        (PRIOR,),
    )
    ok = fail = 0
    fails = []
    for ab in cur.fetchall():
        ib.execute(
            "SELECT SUM(SDEBIT),SUM(SCREDIT),SUM(SDEBITLC),SUM(SCREDITLC),COUNT(*) "
            "FROM SACCOUNT WHERE SID=? AND ID>?",
            (ab["account_code"], PRIOR),
        )
        sd, sc, sdl, scl, sn = ib.fetchone()
        amt_ok = (
            abs(q(ab["d"]) - q(sd)) <= Decimal("0.01")
            and abs(q(ab["c"]) - q(sc)) <= Decimal("0.01")
            and abs(q(ab["dl"]) - q(sdl)) <= Decimal("0.5")
            and abs(q(ab["cl"]) - q(scl)) <= Decimal("0.5")
        )
        cnt_ok = int(ab["n"]) == int(sn or 0)
        if amt_ok and cnt_ok:
            ok += 1
        else:
            fail += 1
            if len(fails) < 15:
                fails.append(
                    {
                        "code": ab["account_code"],
                        "atlas_n": int(ab["n"]),
                        "ib_n": int(sn or 0),
                        "amt_ok": amt_ok,
                        "cnt_ok": cnt_ok,
                        "dd": str(q(ab["d"]) - q(sd)),
                        "dc": str(q(ab["c"]) - q(sc)),
                        "ddl": str(q(ab["dl"]) - q(sdl)),
                        "dcl": str(q(ab["cl"]) - q(scl)),
                    }
                )

    bal = {
        "accounts_checked": 25,
        "matched": ok,
        "mismatched": fail,
        "match_pct": round(100 * ok / 25, 2),
        "fails": fails,
    }

    cur.execute("SELECT id FROM account_movements WHERE id>%s", (PRIOR,))
    all_ids = [int(r["id"]) for r in cur.fetchall()]
    sample = random.sample(all_ids, min(2000, len(all_ids)))
    missing = 0
    for i in range(0, len(sample), 200):
        chunk = sample[i : i + 200]
        ph = ",".join("?" * len(chunk))
        ib.execute(f"SELECT ID FROM SACCOUNT WHERE ID IN ({ph})", chunk)
        found = {int(r[0]) for r in ib.fetchall()}
        missing += sum(1 for x in chunk if x not in found)

    ib.execute("SELECT COUNT(*) FROM SACCOUNT WHERE ID > ?", (PRIOR,))
    ib_delta = int(ib.fetchone()[0])
    cur.execute("SELECT COUNT(*) c FROM account_movements WHERE id>%s", (PRIOR,))
    atlas_delta = int(cur.fetchone()["c"])
    cur.execute(
        "SELECT COUNT(*) c, MAX(id) max_id, MAX(journal_id) max_jid FROM account_movements"
    )
    full = cur.fetchone()
    ib.execute("SELECT COUNT(*), MAX(ID), MAX(JID) FROM SACCOUNT")
    ib_full = ib.fetchone()

    # Extra ATLAS ids in delta not in IB (count via anti-join sample already done)
    # Check count gap explanation: ids in ATLAS not in IB for whole table? Too heavy.
    # Instead compare delta sets size.
    report = {
        "prior_watermark_id": PRIOR,
        "line_match_tol4": line,
        "balance_match_tol": bal,
        "id_presence_sample": {
            "checked": len(sample),
            "missing_in_ib": missing,
            "pct_present": round(100 * (len(sample) - missing) / len(sample), 3),
        },
        "delta_counts": {"atlas": atlas_delta, "ib": ib_delta, "atlas_minus_ib": atlas_delta - ib_delta},
        "full_counts": {
            "atlas": {"cnt": full["c"], "max_id": full["max_id"], "max_jid": full["max_jid"]},
            "ib": {"cnt": int(ib_full[0]), "max_id": int(ib_full[1]), "max_jid": int(ib_full[2])},
        },
    }
    OUT.write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
    print(json.dumps(report, indent=2, default=str))
    ib.close()
    cur.close()
    cn.close()


if __name__ == "__main__":
    main()
