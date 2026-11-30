"""READ-ONLY follow-up: PAYM triggers/procs + link PAYM.ID → SACCOUNT.TRANSNO."""
from __future__ import annotations

import json
from pathlib import Path

import pyodbc

import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from minerva_ib_ro import HOST, DB, RO_USER, connect_readonly

USER = RO_USER
OUT = Path(__file__).with_name("_probe_paym_posting_readonly2.json")


def connect():
    return connect_readonly(timeout=30)


def blob_text(v):
    if v is None:
        return None
    if isinstance(v, (bytes, bytearray)):
        return bytes(v).decode("latin-1", "replace")
    return str(v)


def rows(cur):
    cols = [c[0] for c in (cur.description or [])]
    out = []
    for r in cur.fetchall():
        rec = {}
        for i, c in enumerate(cols):
            v = r[i]
            if isinstance(v, (bytes, bytearray)):
                v = bytes(v).decode("latin-1", "replace")
            elif isinstance(v, str):
                v = v.strip()
            elif hasattr(v, "isoformat"):
                v = v.isoformat()
            rec[c] = v
        out.append(rec)
    return cols, out


def main():
    out = {"source": f"ODBC {HOST} user={USER}", "read_only": True}
    cn = connect()
    cur = cn.cursor()

    # SACCOUNT columns
    cur.execute("SELECT * FROM SACCOUNT ROWS 1")
    scols = [c[0] for c in cur.description]
    out["saccount_cols"] = scols

    # PAYMTRIGGER sources
    triggers = {}
    for name in [
        "PAYMTRIGGER1",
        "PAYMTRIGGER2",
        "PAYMTRIGGER3",
        "PAYMTRIGGER4",
        "PAYMTRIGGER5",
        "JOURNALTRIGGER1",
        "JOURNALTRIGGER2",
        "JOURNALTRIGGER3",
        "SACCOUNTTRIGGER1",
        "SACCOUNTTRIGGER4",
        "SACCOUNTTRIGGER5",
        "SACCOUNTTRIGGER7",
    ]:
        try:
            cur.execute(
                "SELECT RDB$TRIGGER_SOURCE, RDB$TRIGGER_TYPE, RDB$RELATION_NAME, RDB$TRIGGER_INACTIVE "
                "FROM RDB$TRIGGERS WHERE RDB$TRIGGER_NAME = ?",
                [name],
            )
            r = cur.fetchone()
            if not r:
                triggers[name] = None
                continue
            src = blob_text(r[0]) or ""
            triggers[name] = {
                "type": r[1],
                "rel": (r[2] or "").strip() if r[2] else None,
                "inactive": r[3],
                "source": src[:12000],
            }
        except Exception as e:
            triggers[name] = {"error": str(e)[:300]}
    out["triggers"] = triggers

    # Key procedures
    procs = {}
    for name in ["DOFINISH", "UPDHISTORY", "GETMYID", "GETMYJID", "SALESFC", "COFUUS", "COFUFC"]:
        try:
            cur.execute(
                "SELECT RDB$PROCEDURE_SOURCE FROM RDB$PROCEDURES WHERE RDB$PROCEDURE_NAME = ?",
                [name],
            )
            r = cur.fetchone()
            procs[name] = blob_text(r[0]) if r else None
        except Exception as e:
            procs[name] = f"ERR {e}"[:300]
    out["procedures"] = procs

    # Pick one PAYM per PTYPE and match SACCOUNT by TRANSNO = PAYM.ID
    samples = []
    for ptype in (5, 6, 7, 8, 9, 10):
        cur.execute(
            """
            SELECT * FROM PAYM WHERE PTYPE = ? AND YESNO <> 'NOM'
            ORDER BY SERVERTIME DESC
            ROWS 3
            """,
            [ptype],
        )
        _, payms = rows(cur)
        for p in payms:
            pid = p.get("ID")
            entry = {"ptype": ptype, "paym": p, "link": None, "saccount": [], "journal": None}
            # Try TRANSNO = ID
            for sql, args, label in [
                ("SELECT * FROM SACCOUNT WHERE TRANSNO = ? ROWS 20", [pid], "TRANSNO=ID"),
                (
                    "SELECT * FROM SACCOUNT WHERE TRANSNO = ? ROWS 20",
                    [str(p.get("REF") or "")],
                    "TRANSNO=REF",
                ),
                (
                    "SELECT * FROM SACCOUNT WHERE AUTONO = ? ROWS 20",
                    [p.get("AUTONO")],
                    "AUTONO",
                )
                if "AUTONO" in scols
                else (None, None, None),
            ]:
                if not sql:
                    continue
                try:
                    cur.execute(sql, args)
                    _, lines = rows(cur)
                except Exception as e:
                    entry.setdefault("link_errors", []).append(f"{label}: {e}")
                    continue
                if lines:
                    # slim lines
                    keep = [
                        c
                        for c in scols
                        if c.upper()
                        in {
                            "ID",
                            "JID",
                            "ATYPE",
                            "SID",
                            "TRANSNO",
                            "SDEBIT",
                            "SCREDIT",
                            "SDEBITLC",
                            "SCREDITLC",
                            "CURRVAL",
                            "CURRVALLC",
                            "CURRID",
                            "YESNO",
                            "JOBID",
                            "JOB",
                            "MGROUPID",
                            "MGROUP",
                            "CONTACTID",
                            "CONTACT",
                            "FDATE",
                            "DDATE",
                            "PDATE",
                            "NOTE",
                            "RECORDNO",
                            "AUTONO",
                            "REFNO",
                            "REF",
                        }
                    ]
                    entry["link"] = label
                    entry["saccount"] = [{k: L.get(k) for k in keep} for L in lines]
                    jid = lines[0].get("JID")
                    if jid is not None:
                        try:
                            cur.execute("SELECT * FROM JOURNAL WHERE JID = ? ROWS 1", [jid])
                            _, jh = rows(cur)
                            entry["journal"] = jh[0] if jh else None
                        except Exception as e:
                            entry["journal_error"] = str(e)[:200]
                    break
            samples.append(entry)
    out["matched_samples"] = samples

    # Pattern analysis helper from matched
    patterns = []
    for s in samples:
        lines = s.get("saccount") or []
        if len(lines) < 2:
            continue
        p = s["paym"]
        dr = [L for L in lines if float(L.get("SDEBIT") or 0) > 0]
        cr = [L for L in lines if float(L.get("SCREDIT") or 0) > 0]
        patterns.append(
            {
                "ptype": s["ptype"],
                "paym_id": p.get("ID"),
                "link": s.get("link"),
                "paym_sid": p.get("SID"),
                "paym_sid1": p.get("SID1"),
                "paym_sid2": p.get("SID2"),
                "paym_checksid": p.get("CHECKSID"),
                "paym_amount": p.get("AMOUNT"),
                "paym_currval": p.get("CURRVAL"),
                "paym_currvallc": p.get("CURRVALLC"),
                "paym_stotallc": p.get("STOTALLC"),
                "paym_debit": p.get("DEBIT"),
                "paym_credit": p.get("CREDIT"),
                "paym_debit1": p.get("DEBIT1"),
                "paym_credit1": p.get("CREDIT1"),
                "paym_yesno": p.get("YESNO"),
                "paym_job": p.get("JOB"),
                "paym_cotact": p.get("COTACT"),
                "n_lines": len(lines),
                "dr_sids": [L.get("SID") for L in dr],
                "cr_sids": [L.get("SID") for L in cr],
                "dr_amts": [L.get("SDEBIT") for L in dr],
                "cr_amts": [L.get("SCREDIT") for L in cr],
                "dr_lc": [L.get("SDEBITLC") for L in dr],
                "cr_lc": [L.get("SCREDITLC") for L in cr],
                "currval": [L.get("CURRVAL") for L in lines],
                "currvallc": [L.get("CURRVALLC") for L in lines],
                "yesno": [L.get("YESNO") for L in lines],
                "jobid": [L.get("JOBID") or L.get("JOB") for L in lines],
                "mgroup": [L.get("MGROUPID") or L.get("MGROUP") for L in lines],
                "transno": [L.get("TRANSNO") for L in lines],
                "atype": [L.get("ATYPE") for L in lines],
            }
        )
    out["patterns"] = patterns

    # Also: for receipt/payment, which SID is party vs financial from header fields
    # Inspect SID1/SID2 population
    for col in ("SID1", "SID2", "SSID1", "SSID2", "CHECKSID", "BANK"):
        try:
            cur.execute(
                f"SELECT {col} AS V, COUNT(*) AS N FROM PAYM "
                f"WHERE {col} IS NOT NULL GROUP BY {col} ORDER BY 2 DESC ROWS 8"
            )
            _, rr = rows(cur)
            out.setdefault("col_top", {})[col] = rr
        except Exception as e:
            out.setdefault("col_top", {})[col] = str(e)[:120]

    cn.close()
    OUT.write_text(json.dumps(out, indent=2, default=str), encoding="utf-8")
    # compact print
    print(
        json.dumps(
            {
                "saccount_cols": scols,
                "trigger_names": list(triggers.keys()),
                "trigger_lens": {k: len((v or {}).get("source") or "") for k, v in triggers.items()},
                "matched": sum(1 for s in samples if s.get("saccount")),
                "patterns": patterns[:12],
                "dofinish": (procs.get("DOFINISH") or "")[:800],
            },
            indent=2,
            default=str,
        )
    )
    print("WROTE", OUT)


if __name__ == "__main__":
    main()
