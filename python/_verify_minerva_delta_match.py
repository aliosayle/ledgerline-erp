"""
Verify ATLAS account_movements delta vs Minerva (ETL CSV + live ODBC sample).
Read-only on Minerva; read ATLAS only for compare (no writes).
"""
from __future__ import annotations

import csv
import json
from collections import defaultdict
from decimal import Decimal
from pathlib import Path

import mysql.connector
import pyodbc

CLIENT = r"C:\Windows\System32\ibclient64.dll"
DRIVER = "{Devart ODBC Driver for InterBase}"
IB_HOST = "100.200.10.1"
IB_DB = r"D:\dolly2008\COFU2026.DOL"
DB = dict(host="localhost", user="root", password="goldfish", database="ledgerline_erp")
CACHE = Path(__file__).resolve().parent / "_cache_SACCOUNT.csv"
OUT = Path(__file__).resolve().parent / "_verify_minerva_delta_match.json"

# Prior documented watermark before this delta run (ATLAS max id at start)
PRIOR_WATERMARK_ID = 777819196


def D(v) -> Decimal:
    try:
        return Decimal(str(v or 0))
    except Exception:
        return Decimal(0)


def connect_ib():
    for user, pw in [("ALIOSS", "Ali@123"), ("DOLLYSOFT", "!@#$!$")]:
        try:
            return pyodbc.connect(
                f"DRIVER={DRIVER};Data Source={IB_HOST};Database={IB_DB};"
                f"User ID={user};Password={pw};Client Library={CLIENT};",
                timeout=30,
            )
        except Exception:
            continue
    raise RuntimeError("IB connect failed")


def main():
    report: dict = {
        "prior_watermark_id": PRIOR_WATERMARK_ID,
        "line_match": {},
        "balance_match": {},
        "coverage": {},
        "mismatches": [],
    }

    cn = mysql.connector.connect(**DB)
    cur = cn.cursor(dictionary=True)

    cur.execute(
        """
        SELECT COUNT(*) cnt, MIN(id) min_id, MAX(id) max_id,
               MIN(entry_date) min_d, MAX(entry_date) max_d,
               COUNT(DISTINCT account_code) accts,
               COUNT(DISTINCT journal_id) journals
        FROM account_movements WHERE id > %s
        """,
        (PRIOR_WATERMARK_ID,),
    )
    delta = cur.fetchone()
    report["atlas_delta"] = {k: (str(v) if hasattr(v, "isoformat") else v) for k, v in delta.items()}

    cur.execute(
        "SELECT COUNT(*) cnt, MAX(id) max_id, MAX(journal_id) max_jid, MAX(entry_date) max_d "
        "FROM account_movements"
    )
    full = cur.fetchone()
    report["atlas_full"] = {
        "cnt": full["cnt"],
        "max_id": full["max_id"],
        "max_jid": full["max_jid"],
        "max_d": str(full["max_d"]),
    }

    # Sample up to 400 delta lines for field match vs CSV
    cur.execute(
        """
        SELECT id, journal_id, account_code, entry_date, trans_no,
               debit, credit, debit_lc, credit_lc, doc_type, currency_code
        FROM account_movements
        WHERE id > %s
        ORDER BY id
        LIMIT 400
        """,
        (PRIOR_WATERMARK_ID,),
    )
    atlas_sample = {int(r["id"]): r for r in cur.fetchall()}
    # Also sample newest 200
    cur.execute(
        """
        SELECT id, journal_id, account_code, entry_date, trans_no,
               debit, credit, debit_lc, credit_lc, doc_type, currency_code
        FROM account_movements
        WHERE id > %s
        ORDER BY id DESC
        LIMIT 200
        """,
        (PRIOR_WATERMARK_ID,),
    )
    for r in cur.fetchall():
        atlas_sample[int(r["id"])] = r

    sample_ids = set(atlas_sample)
    print(f"sample_ids={len(sample_ids)}")

    # Build CSV index for sample ids (scan once)
    csv_hits = {}
    if CACHE.exists():
        with CACHE.open(encoding="utf-8-sig", newline="") as f:
            reader = csv.DictReader(f)
            if reader.fieldnames:
                reader.fieldnames = [n.lstrip("\ufeff") if n else n for n in reader.fieldnames]
            for row in reader:
                try:
                    i = int(float(row.get("ID") or 0))
                except ValueError:
                    continue
                if i in sample_ids:
                    csv_hits[i] = row
    report["csv_hits"] = len(csv_hits)

    # Live IB for sample + coverage max
    ib = connect_ib()
    ibc = ib.cursor()
    ibc.execute("SELECT COUNT(*), MAX(ID), MAX(JID) FROM SACCOUNT")
    ib_cnt, ib_max, ib_jid = ibc.fetchone()
    report["live_ib"] = {"cnt": int(ib_cnt), "max_id": int(ib_max), "max_jid": int(ib_jid)}
    report["coverage"]["atlas_max_equals_live"] = int(full["max_id"]) == int(ib_max)
    report["coverage"]["atlas_jid_equals_live"] = int(full["max_jid"]) == int(ib_jid)
    report["coverage"]["row_gap_live_minus_atlas"] = int(ib_cnt) - int(full["cnt"])

    ib_hits = {}
    # Fetch in chunks of ids
    ids = sorted(sample_ids)
    for i in range(0, len(ids), 80):
        chunk = ids[i : i + 80]
        placeholders = ",".join("?" * len(chunk))
        ibc.execute(
            f"SELECT ID, JID, SID, ADATE, TRANSNO, ATYPE, SDEBIT, SCREDIT, SDEBITLC, SCREDITLC "
            f"FROM SACCOUNT WHERE ID IN ({placeholders})",
            chunk,
        )
        cols = [d[0].upper() for d in ibc.description]
        for r in ibc.fetchall():
            d = dict(zip(cols, r))
            ib_hits[int(d["ID"])] = d

    report["ib_hits"] = len(ib_hits)

    matched = 0
    mismatched = 0
    missing_src = 0
    for iid, a in atlas_sample.items():
        src = ib_hits.get(iid) or csv_hits.get(iid)
        if not src:
            missing_src += 1
            report["mismatches"].append({"id": iid, "reason": "missing_in_source_sample"})
            continue
        # normalize source fields
        if "SID" in src:  # IB or CSV
            sid = str(src.get("SID") or "").strip()
            jid = int(float(src.get("JID") or 0))
            debit = D(src.get("SDEBIT"))
            credit = D(src.get("SCREDIT"))
            debit_lc = D(src.get("SDEBITLC"))
            credit_lc = D(src.get("SCREDITLC"))
            trans = (str(src.get("TRANSNO") or "").strip() or None)
            adate = src.get("ADATE")
            if hasattr(adate, "strftime"):
                adate = adate.strftime("%Y-%m-%d")
            else:
                adate = str(adate or "")[:10]
        else:
            missing_src += 1
            continue

        diffs = []
        if str(a["account_code"]).strip() != sid:
            diffs.append(("account_code", a["account_code"], sid))
        if int(a["journal_id"]) != jid:
            diffs.append(("journal_id", a["journal_id"], jid))
        if D(a["debit"]) != debit:
            diffs.append(("debit", str(a["debit"]), str(debit)))
        if D(a["credit"]) != credit:
            diffs.append(("credit", str(a["credit"]), str(credit)))
        if D(a["debit_lc"]) != debit_lc:
            diffs.append(("debit_lc", str(a["debit_lc"]), str(debit_lc)))
        if D(a["credit_lc"]) != credit_lc:
            diffs.append(("credit_lc", str(a["credit_lc"]), str(credit_lc)))
        a_trans = a["trans_no"]
        if (a_trans or None) != trans:
            diffs.append(("trans_no", a_trans, trans))
        if str(a["entry_date"]) != adate:
            diffs.append(("entry_date", str(a["entry_date"]), adate))

        if diffs:
            mismatched += 1
            if len(report["mismatches"]) < 40:
                report["mismatches"].append({"id": iid, "diffs": diffs})
        else:
            matched += 1

    total_checked = matched + mismatched + missing_src
    report["line_match"] = {
        "checked": total_checked,
        "matched": matched,
        "mismatched": mismatched,
        "missing_source": missing_src,
        "match_pct": round(100.0 * matched / total_checked, 3) if total_checked else None,
    }

    # Balance compare for top delta accounts (sum debit-credit)
    cur.execute(
        """
        SELECT account_code,
               SUM(debit) d, SUM(credit) c, SUM(debit_lc) dl, SUM(credit_lc) cl, COUNT(*) n
        FROM account_movements
        WHERE id > %s
        GROUP BY account_code
        ORDER BY n DESC
        LIMIT 25
        """,
        (PRIOR_WATERMARK_ID,),
    )
    atlas_bals = cur.fetchall()
    bal_ok = 0
    bal_fail = 0
    bal_details = []
    for ab in atlas_bals:
        code = ab["account_code"]
        ibc.execute(
            "SELECT SUM(SDEBIT), SUM(SCREDIT), SUM(SDEBITLC), SUM(SCREDITLC), COUNT(*) "
            "FROM SACCOUNT WHERE SID = ? AND ID > ?",
            (code, PRIOR_WATERMARK_ID),
        )
        sd, sc, sdl, scl, sn = ibc.fetchone()
        ok = (
            D(ab["d"]) == D(sd)
            and D(ab["c"]) == D(sc)
            and D(ab["dl"]) == D(sdl)
            and D(ab["cl"]) == D(scl)
            and int(ab["n"]) == int(sn or 0)
        )
        if ok:
            bal_ok += 1
        else:
            bal_fail += 1
        bal_details.append(
            {
                "account_code": code,
                "ok": ok,
                "atlas": {
                    "n": int(ab["n"]),
                    "d": str(ab["d"]),
                    "c": str(ab["c"]),
                    "dl": str(ab["dl"]),
                    "cl": str(ab["cl"]),
                },
                "minerva": {
                    "n": int(sn or 0),
                    "d": str(D(sd)),
                    "c": str(D(sc)),
                    "dl": str(D(sdl)),
                    "cl": str(D(scl)),
                },
            }
        )
    report["balance_match"] = {
        "accounts_checked": len(atlas_bals),
        "matched": bal_ok,
        "mismatched": bal_fail,
        "match_pct": round(100.0 * bal_ok / len(atlas_bals), 2) if atlas_bals else None,
        "details": bal_details,
    }

    # Account code presence: all delta SIDs exist in accounts
    cur.execute(
        """
        SELECT COUNT(*) FROM account_movements m
        LEFT JOIN accounts a ON a.id = m.account_id
        WHERE m.id > %s AND (m.account_id IS NULL OR a.id IS NULL)
        """,
        (PRIOR_WATERMARK_ID,),
    )
    report["orphan_delta_rows"] = cur.fetchone()["COUNT(*)"] if False else list(cur.fetchone().values())[0]

    # Journal balance check on sample journals in delta
    cur.execute(
        """
        SELECT journal_id,
               SUM(debit_lc) dl, SUM(credit_lc) cl, COUNT(*) n
        FROM account_movements
        WHERE id > %s
        GROUP BY journal_id
        HAVING ABS(SUM(debit_lc) - SUM(credit_lc)) > 0.05
        LIMIT 20
        """,
        (PRIOR_WATERMARK_ID,),
    )
    unbalanced = cur.fetchall()
    report["unbalanced_journals_sample"] = [
        {"journal_id": r["journal_id"], "dl": str(r["dl"]), "cl": str(r["cl"]), "n": r["n"]}
        for r in unbalanced
    ]
    cur.execute(
        "SELECT COUNT(DISTINCT journal_id) FROM account_movements WHERE id > %s",
        (PRIOR_WATERMARK_ID,),
    )
    jcount = list(cur.fetchone().values())[0]
    report["unbalanced_journal_count_cap20"] = len(unbalanced)
    report["delta_journal_count"] = jcount

    OUT.write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
    print(json.dumps({k: report[k] for k in ("atlas_delta", "atlas_full", "live_ib", "coverage", "line_match", "balance_match", "orphan_delta_rows")}, indent=2))
    print("wrote", OUT)
    ib.close()
    cur.close()
    cn.close()


if __name__ == "__main__":
    main()
