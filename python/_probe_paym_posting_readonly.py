"""READ-ONLY: Inspect Minerva PAYM → JOURNAL/SACCOUNT posting rules.

No INSERT/UPDATE/DELETE. Uses ALIOSS (SELECT-only).
"""
from __future__ import annotations

import json
import re
from pathlib import Path

import pyodbc

import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from minerva_ib_ro import HOST, DB, RO_USER, connect_readonly

USER = RO_USER
OUT = Path(__file__).with_name("_probe_paym_posting_readonly.json")


def connect():
    return connect_readonly(timeout=30)


def q(cur, sql, params=None):
    cur.execute(sql, params or [])
    cols = [c[0] for c in (cur.description or [])]
    rows = []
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
        rows.append(rec)
    return cols, rows


def blob_text(v):
    if v is None:
        return None
    if isinstance(v, (bytes, bytearray)):
        return bytes(v).decode("latin-1", "replace")
    return str(v)


def main():
    out = {"source": f"ODBC {HOST}:{DB} user={USER}", "read_only": True}
    cn = connect()
    cur = cn.cursor()

    # --- PAYM structure ---
    try:
        # InterBase dialect: ROWS n (not FIRST n)
        cols, sample = q(cur, "SELECT * FROM PAYM ROWS 1")
        out["paym_cols"] = cols
        out["paym_sample0"] = sample[0] if sample else None
        cur.execute("SELECT COUNT(*) FROM PAYM")
        out["paym_count"] = int(cur.fetchone()[0])
    except Exception as e:
        out["paym_error"] = str(e)[:500]
        OUT.write_text(json.dumps(out, indent=2, default=str), encoding="utf-8")
        print(json.dumps(out, indent=2)[:4000])
        return

    # Column types from system tables
    try:
        _, types = q(
            cur,
            """
            SELECT rf.RDB$FIELD_NAME AS FNAME, f.RDB$FIELD_TYPE AS FTYPE,
                   f.RDB$FIELD_LENGTH AS FLEN, f.RDB$FIELD_SCALE AS FSCALE
            FROM RDB$RELATION_FIELDS rf
            JOIN RDB$FIELDS f ON rf.RDB$FIELD_SOURCE = f.RDB$FIELD_NAME
            WHERE rf.RDB$RELATION_NAME = 'PAYM'
            ORDER BY rf.RDB$FIELD_POSITION
            """,
        )
        out["paym_field_meta"] = [
            {
                "name": (r["FNAME"] or "").strip(),
                "type": r["FTYPE"],
                "len": r["FLEN"],
                "scale": r["FSCALE"],
            }
            for r in types
        ]
    except Exception as e:
        out["paym_field_meta_error"] = str(e)[:300]

    # Distinct ATYPE / PTYPE / YESNO-like columns if present
    interest = [
        c
        for c in out["paym_cols"]
        if re.search(r"TYPE|YESNO|ATYPE|PTYPE|FTYPE|KIND|CHEQUE|CHECK|STATUS|CURR|JOB|GROUP|CONTACT", c, re.I)
    ]
    out["paym_interest_cols"] = interest
    dist = {}
    for c in interest:
        try:
            _, rows = q(
                cur,
                f"SELECT {c} AS V, COUNT(*) AS N FROM PAYM GROUP BY {c} ORDER BY 2 DESC",
            )
            dist[c] = rows[:40]
        except Exception as e:
            dist[c] = {"error": str(e)[:200]}
    out["paym_distincts"] = dist

    # Triggers on PAYM
    try:
        _, trigs = q(
            cur,
            """
            SELECT t.RDB$TRIGGER_NAME AS TNAME, t.RDB$TRIGGER_TYPE AS TTYPE,
                   t.RDB$TRIGGER_INACTIVE AS INACTIVE
            FROM RDB$TRIGGERS t
            WHERE t.RDB$RELATION_NAME = 'PAYM'
            ORDER BY 1
            """,
        )
        out["paym_triggers"] = []
        for t in trigs:
            name = (t["TNAME"] or "").strip()
            rec = {
                "name": name,
                "type": t["TTYPE"],
                "inactive": t["INACTIVE"],
            }
            try:
                cur.execute(
                    "SELECT RDB$TRIGGER_SOURCE FROM RDB$TRIGGERS WHERE RDB$TRIGGER_NAME = ?",
                    [name],
                )
                src = cur.fetchone()
                text = blob_text(src[0]) if src else None
                rec["source_len"] = len(text or "")
                # Keep business-relevant snippets only (not full schema dump for report)
                if text:
                    # Extract inserts into JOURNAL/SACCOUNT and key IF branches
                    snippets = []
                    for m in re.finditer(
                        r"(?is)(INSERT\s+INTO\s+\w+|UPDATE\s+\w+|SACCOUNT|JOURNAL|SDEBIT|SCREDIT|ATYPE|YESNO|CURRVAL).",
                        text,
                    ):
                        start = max(0, m.start() - 40)
                        end = min(len(text), m.start() + 120)
                        snippets.append(text[start:end].replace("\r", " ").replace("\n", " "))
                    rec["snippets"] = snippets[:30]
                    # Also store compressed source for analysis (truncated)
                    rec["source_preview"] = text[:8000]
            except Exception as e:
                rec["source_error"] = str(e)[:200]
            out["paym_triggers"].append(rec)
    except Exception as e:
        out["paym_triggers_error"] = str(e)[:300]

    # Procedures mentioning PAYM / SACCOUNT posting for payments
    try:
        cur.execute("SELECT RDB$PROCEDURE_NAME, RDB$PROCEDURE_SOURCE FROM RDB$PROCEDURES")
        procs = []
        for r in cur.fetchall():
            name = str(r[0]).strip()
            src = blob_text(r[1]) or ""
            if re.search(r"\bPAYM\b", src, re.I) or (
                re.search(r"SACCOUNT", src, re.I)
                and re.search(r"ATYPE\s*=\s*[5689]|ATYPE\s+IN\s*\(", src, re.I)
            ):
                procs.append(
                    {
                        "name": name,
                        "mentions_paym": bool(re.search(r"\bPAYM\b", src, re.I)),
                        "preview": src[:6000],
                    }
                )
        out["related_procedures"] = procs[:40]
        out["related_procedures_count"] = len(procs)
    except Exception as e:
        out["related_procedures_error"] = str(e)[:300]

    # Views mentioning PAYM
    try:
        cur.execute(
            """
            SELECT RDB$RELATION_NAME, RDB$VIEW_SOURCE FROM RDB$RELATIONS
            WHERE RDB$VIEW_BLR IS NOT NULL AND RDB$SYSTEM_FLAG = 0
            """
        )
        views = []
        for r in cur.fetchall():
            name = str(r[0]).strip()
            src = blob_text(r[1]) or ""
            if re.search(r"\bPAYM\b", src, re.I):
                views.append({"name": name, "preview": src[:3000]})
        out["paym_views"] = views
    except Exception as e:
        out["paym_views_error"] = str(e)[:300]

    # Sample PAYM rows linked to SACCOUNT via common keys (ID / JID / TRANSNO / MID)
    link_candidates = [
        c
        for c in out["paym_cols"]
        if c.upper() in ("ID", "JID", "MID", "TRANSNO", "PID", "PAYID", "REFNO", "AUTO", "AUTONO", "NO")
    ]
    out["paym_link_candidates"] = link_candidates

    # Grab recent PAYM samples
    try:
        order_col = None
        for c in ("SDATE", "PDATE", "FDATE", "DDATE", "SERVERTIME", "ID"):
            if c in out["paym_cols"]:
                order_col = c
                break
        sql = "SELECT * FROM PAYM"
        if order_col:
            sql += f" ORDER BY {order_col} DESC"
        sql += " ROWS 20"
        _, samples = q(cur, sql)
        out["paym_samples"] = samples
    except Exception as e:
        out["paym_samples_error"] = str(e)[:300]

    # Try match SACCOUNT for sample PAYM
    matches = []
    for row in out.get("paym_samples") or []:
        match = {"paym": {k: row.get(k) for k in list(row)[:25]}, "saccount": []}
        # Try JID
        for key in ("JID", "MID", "ID"):
            val = row.get(key)
            if val is None:
                continue
            try:
                _, lines = q(
                    cur,
                    """
                    SELECT JID, ATYPE, SID, TRANSNO, SDEBIT, SCREDIT,
                           SDEBITLC, SCREDITLC, CURRVAL, CURRVALLC, CURRID, YESNO,
                           JOBID, MGROUPID, CONTACTID, SDATE, NOTE, RECORDNO
                    FROM SACCOUNT WHERE JID = ?
                    ROWS 10
                    """,
                    [val],
                )
                if lines:
                    match["link"] = f"JID={val} via PAYM.{key}"
                    match["saccount"] = lines
                    break
            except Exception:
                pass
        if not match["saccount"]:
            # try TRANSNO
            for key in ("TRANSNO", "REFNO", "NO", "ID"):
                val = row.get(key)
                if not val:
                    continue
                try:
                    _, lines = q(
                        cur,
                        """
                        SELECT JID, ATYPE, SID, TRANSNO, SDEBIT, SCREDIT,
                               SDEBITLC, SCREDITLC, CURRVAL, CURRVALLC, CURRID, YESNO,
                               JOBID, MGROUPID, CONTACTID, SDATE, NOTE, RECORDNO
                        FROM SACCOUNT WHERE TRANSNO = ?
                        ROWS 10
                        """,
                        [str(val)],
                    )
                    if lines:
                        match["link"] = f"TRANSNO={val} via PAYM.{key}"
                        match["saccount"] = lines
                        break
                except Exception:
                    pass
        matches.append(match)
    out["paym_to_saccount_samples"] = matches

    # Also sample SACCOUNT ATYPE 5,6,8,9 directly (receipt/payment/cheque)
    atype_samples = {}
    for at in (5, 6, 7, 8, 9, 10):
        try:
            _, jids = q(
                cur,
                """
                SELECT JID, COUNT(*) AS N
                FROM SACCOUNT WHERE ATYPE = ?
                GROUP BY JID
                HAVING COUNT(*) BETWEEN 2 AND 6
                ORDER BY JID DESC
                ROWS 5
                """,
                [at],
            )
            detailed = []
            for j in jids[:3]:
                _, lines = q(
                    cur,
                    """
                    SELECT JID, ATYPE, SID, TRANSNO, SDEBIT, SCREDIT, SDEBITLC, SCREDITLC,
                           CURRVAL, CURRVALLC, CURRID, YESNO, JOBID, MGROUPID, CONTACTID,
                           SDATE, NOTE, RECORDNO
                    FROM SACCOUNT WHERE JID = ?
                    """,
                    [j["JID"]],
                )
                # optional JOURNAL header
                journal = None
                try:
                    _, jh = q(cur, "SELECT * FROM JOURNAL WHERE JID = ? ROWS 1", [j["JID"]])
                    journal = jh[0] if jh else None
                except Exception:
                    journal = None
                # optional PAYM by JID
                paym = None
                for col in ("JID", "MID", "ID"):
                    if col not in out["paym_cols"]:
                        continue
                    try:
                        _, pr = q(cur, f"SELECT * FROM PAYM WHERE {col} = ? ROWS 1", [j["JID"]])
                        if pr:
                            paym = {"via": col, "row": pr[0]}
                            break
                    except Exception:
                        pass
                detailed.append({"jid": j["JID"], "n": j["N"], "lines": lines, "journal": journal, "paym": paym})
            atype_samples[str(at)] = {"jid_groups": jids, "detailed": detailed}
        except Exception as e:
            atype_samples[str(at)] = {"error": str(e)[:300]}
    out["saccount_atype_samples"] = atype_samples

    # JOURNAL triggers mentioning SACCOUNT
    try:
        _, jtrigs = q(
            cur,
            """
            SELECT t.RDB$TRIGGER_NAME AS TNAME, t.RDB$TRIGGER_TYPE AS TTYPE
            FROM RDB$TRIGGERS t
            WHERE t.RDB$RELATION_NAME IN ('JOURNAL', 'SACCOUNT', 'PAYM')
            ORDER BY t.RDB$RELATION_NAME, 1
            """,
        )
        out["posting_trigger_names"] = [
            {"rel": None, "name": (t["TNAME"] or "").strip(), "type": t["TTYPE"]} for t in jtrigs
        ]
        # get relation names properly
        _, jtrigs2 = q(
            cur,
            """
            SELECT t.RDB$RELATION_NAME AS REL, t.RDB$TRIGGER_NAME AS TNAME,
                   t.RDB$TRIGGER_TYPE AS TTYPE, t.RDB$TRIGGER_INACTIVE AS INACTIVE
            FROM RDB$TRIGGERS t
            WHERE TRIM(t.RDB$RELATION_NAME) IN ('JOURNAL', 'SACCOUNT', 'PAYM')
            ORDER BY 1, 2
            """,
        )
        out["posting_trigger_names"] = [
            {
                "rel": (t["REL"] or "").strip(),
                "name": (t["TNAME"] or "").strip(),
                "type": t["TTYPE"],
                "inactive": t["INACTIVE"],
            }
            for t in jtrigs2
        ]
    except Exception as e:
        out["posting_trigger_names_error"] = str(e)[:300]

    cn.close()
    OUT.write_text(json.dumps(out, indent=2, default=str), encoding="utf-8")
    # Print compact summary
    summary = {
        "paym_count": out.get("paym_count"),
        "paym_cols": out.get("paym_cols"),
        "triggers": [t["name"] for t in out.get("paym_triggers") or []],
        "procs": [p["name"] for p in out.get("related_procedures") or []],
        "views": [v["name"] for v in out.get("paym_views") or []],
        "atype_keys": list((out.get("saccount_atype_samples") or {}).keys()),
        "matched": sum(
            1 for m in out.get("paym_to_saccount_samples") or [] if m.get("saccount")
        ),
    }
    print(json.dumps(summary, indent=2))
    print("WROTE", OUT)


if __name__ == "__main__":
    main()
