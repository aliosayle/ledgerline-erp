"""Upsert specific live IB SACCOUNT IDs into ATLAS (fill gaps). ALIOSS RO."""
from __future__ import annotations

import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(Path(__file__).resolve().parent))
for env_path in (ROOT / "backend" / ".env", ROOT / ".env"):
    if not env_path.is_file():
        continue
    for line in env_path.read_text(encoding="utf-8", errors="replace").splitlines():
        s = line.strip()
        if not s or s.startswith("#") or "=" not in s:
            continue
        k, v = s.split("=", 1)
        k, v = k.strip(), v.strip().strip('"').strip("'")
        if k and k not in os.environ:
            os.environ[k] = v

from minerva_ib_ro import connect_readonly
from minerva_atlas_sync import (
    CURR_SOURCE_TO_ISO,
    DOC_TYPE_LABELS,
    MOVEMENT_UPSERT_SQL,
    atlas_connect,
    dec,
    nz,
    parse_date,
    parse_dt,
    s,
)


def main(ids: list[int]) -> None:
    cn = atlas_connect()
    cur = cn.cursor()
    cur.execute("SELECT id, code FROM accounts")
    accounts = {str(code): i for i, code in cur.fetchall()}
    cur.execute("SELECT id, code, source_code FROM currencies")
    by_code = {}
    by_source = {}
    for i, code, source in cur.fetchall():
        by_code[str(code).upper()] = (i, str(code).upper())
        if source:
            by_source[str(source).upper()] = (i, str(code).upper())

    ib = connect_readonly(timeout=120)
    ibc = ib.cursor()
    ibc.execute("SELECT CURRID, CURRNAME FROM CURR")
    curr_by_id = {}
    for cid, cname in ibc.fetchall():
        src = s(cname).upper()
        iso = CURR_SOURCE_TO_ISO.get(src, src)
        hit = by_code.get(iso) or by_source.get(src)
        if hit and s(cid):
            curr_by_id[s(cid)] = hit

    ph = ",".join("?" * len(ids))
    ibc.execute(
        f"""
        SELECT ID, JID, SID, SSID, ADATE, AIDATE, ATYPE, CURRID, CURRVAL, CURRVALLC,
               SDEBIT, SCREDIT, SDEBITLC, SCREDITLC, DEBIT2, CREDIT2, QTY,
               TRANSNO, REF, NOTE, NOTE2, USER_, JOBID, CONTACTID,
               SALESMANID, MGROUPID, MYMGROUPID, MYSCURRID, YESNO,
               CLOSING, EDITED, SERVERDATE, SERVERTIME, AUTONO
        FROM SACCOUNT WHERE ID IN ({ph})
        """,
        ids,
    )
    cols = [d[0].upper() for d in ibc.description]
    batch = []
    for r in ibc.fetchall():
        row = dict(zip(cols, r))
        sid = s(row.get("SID"))
        if not sid:
            print("skip null SID", row.get("ID"))
            continue
        entry = parse_date(row.get("ADATE"))
        if not entry:
            print("skip no date", row.get("ID"))
            continue
        line_id = int(row["ID"])
        journal_id = int(row["JID"]) if row.get("JID") is not None else 0
        try:
            atype = int(row.get("ATYPE")) if row.get("ATYPE") is not None else None
        except Exception:
            atype = None
        curr = curr_by_id.get(s(row.get("CURRID")))
        aid = accounts.get(sid)
        closing = s(row.get("CLOSING")).lower() in ("1", "true", "yes", "y")
        ssid = s(row.get("SSID"))[:32] or None
        other_curr = curr_by_id.get(s(row.get("MYSCURRID")))
        myg = s(row.get("MYMGROUPID"))
        to_site = myg[:32] if myg and myg not in ("0",) else None
        yesno = s(row.get("YESNO"))[:64] or None
        d2, c2 = row.get("DEBIT2"), row.get("CREDIT2")
        batch.append(
            (
                line_id,
                journal_id,
                aid,
                sid,
                ssid,
                entry,
                parse_date(row.get("AIDATE")),
                atype,
                DOC_TYPE_LABELS.get(atype or -1, f"Type {atype}" if atype is not None else None),
                nz(row.get("TRANSNO")),
                nz(row.get("REF"), 64),
                nz(row.get("NOTE"), 500),
                nz(row.get("NOTE2"), 500),
                curr[0] if curr else None,
                curr[1] if curr else None,
                other_curr[1] if other_curr else None,
                dec(row.get("CURRVAL"), "1"),
                dec(row.get("SDEBIT")),
                dec(row.get("SCREDIT")),
                dec(row.get("SDEBITLC")),
                dec(row.get("SCREDITLC")),
                dec(d2) if d2 not in (None, "") else None,
                dec(c2) if c2 not in (None, "") else None,
                dec(row.get("QTY")) if row.get("QTY") not in (None, "") else None,
                nz(row.get("USER_"), 100),
                nz(row.get("JOBID"), 32),
                nz(row.get("CONTACTID"), 32),
                nz(row.get("SALESMANID"), 32),
                nz(row.get("MGROUPID"), 32),
                to_site,
                yesno,
                1 if closing else 0,
                nz(row.get("EDITED"), 20),
                parse_dt(row.get("SERVERDATE"), row.get("SERVERTIME")),
                nz(row.get("AUTONO"), 32),
            )
        )
        print("queued", line_id, sid, atype)
    ib.close()
    if batch:
        cur.executemany(MOVEMENT_UPSERT_SQL, batch)
        cn.commit()
        print("upserted", len(batch))
    cur.close()
    cn.close()


if __name__ == "__main__":
    ids = [int(x) for x in sys.argv[1:]] or [776580880]
    main(ids)
