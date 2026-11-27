"""
Top-up delta from live COFU2026 SACCOUNT via ODBC (read-only source).

Imports rows with ID > ATLAS MAX(id) into ledgerline_erp.account_movements.
"""
from __future__ import annotations

import csv
import time
import uuid
from decimal import Decimal, InvalidOperation
from pathlib import Path

import mysql.connector
import pyodbc

CLIENT = r"C:\Windows\System32\ibclient64.dll"
DRIVER = "{Devart ODBC Driver for InterBase}"
IB_HOST = "100.200.10.1"
IB_DB = r"D:\dolly2008\COFU2026.DOL"
DB = dict(host="localhost", user="root", password="goldfish", database="ledgerline_erp")
CURR_SOURCE_TO_ISO = {"FC": "CDF", "US": "USD", "EURO": "EUR", "OMR": "OMR", "AED": "AED"}
DOC_TYPE_LABELS = {
    1: "Sales invoice",
    3: "Purchase invoice",
    5: "Receipt",
    6: "Receipt (RH)",
    7: "Return",
    8: "Payment",
    9: "Payment (PH)",
    11: "Journal",
    14: "Adjustment",
    15: "AI voucher",
    25: "Type 25",
}
BATCH = 500


def dec(v, default="0") -> Decimal:
    if v is None or v == "":
        return Decimal(default)
    try:
        return Decimal(str(v).strip())
    except (InvalidOperation, ValueError):
        return Decimal(default)


def parse_date(v) -> str | None:
    if v is None:
        return None
    if hasattr(v, "strftime"):
        return v.strftime("%Y-%m-%d")
    s = str(v).strip()
    return s[:10] if s else None


def parse_dt(date_v, time_v) -> str | None:
    d = parse_date(date_v)
    if not d:
        return None
    if time_v is None:
        return f"{d} 00:00:00"
    if hasattr(time_v, "strftime"):
        return time_v.strftime("%Y-%m-%d %H:%M:%S")
    t = str(time_v).strip()
    if " " in t:
        return t[:19]
    if len(t) >= 8 and t[2] == ":":
        return f"{d} {t[:8]}"
    return f"{d} 00:00:00"


def s(v) -> str:
    if v is None:
        return ""
    return str(v).strip()


def longest_parent(code: str, codes: set[str]) -> str | None:
    for i in range(len(code) - 1, 0, -1):
        p = code[:i]
        if p in codes:
            return p
    return None


SQL = """
INSERT INTO account_movements (
  id, journal_id, account_id, account_code, account2_code, entry_date, value_date,
  doc_type, doc_type_label, trans_no, ref_no, note, note2,
  currency_id, currency_code, other_currency_code, exchange_rate,
  debit, credit, debit_lc, credit_lc, debit2, credit2, qty,
  posted_by, job_id, contact_id, salesman_id, mgroup_id, to_site_id, transaction_type,
  is_closing, edited, server_at, auto_no
) VALUES (
  %s,%s,%s,%s,%s,%s,%s,
  %s,%s,%s,%s,%s,%s,
  %s,%s,%s,%s,
  %s,%s,%s,%s,%s,%s,%s,
  %s,%s,%s,%s,%s,%s,%s,
  %s,%s,%s,%s
)
ON DUPLICATE KEY UPDATE
  journal_id=VALUES(journal_id),
  account_id=VALUES(account_id),
  account_code=VALUES(account_code),
  account2_code=VALUES(account2_code),
  entry_date=VALUES(entry_date),
  value_date=VALUES(value_date),
  doc_type=VALUES(doc_type),
  doc_type_label=VALUES(doc_type_label),
  trans_no=VALUES(trans_no),
  ref_no=VALUES(ref_no),
  note=VALUES(note),
  note2=VALUES(note2),
  currency_id=VALUES(currency_id),
  currency_code=VALUES(currency_code),
  other_currency_code=VALUES(other_currency_code),
  exchange_rate=VALUES(exchange_rate),
  debit=VALUES(debit),
  credit=VALUES(credit),
  debit_lc=VALUES(debit_lc),
  credit_lc=VALUES(credit_lc),
  debit2=VALUES(debit2),
  credit2=VALUES(credit2),
  qty=VALUES(qty),
  posted_by=VALUES(posted_by),
  job_id=VALUES(job_id),
  contact_id=VALUES(contact_id),
  salesman_id=VALUES(salesman_id),
  mgroup_id=VALUES(mgroup_id),
  to_site_id=VALUES(to_site_id),
  transaction_type=VALUES(transaction_type),
  is_closing=VALUES(is_closing),
  edited=VALUES(edited),
  server_at=VALUES(server_at),
  auto_no=VALUES(auto_no)
"""


def connect_ib():
    for user, pw in [("ALIOSS", "Ali@123"), ("DOLLYSOFT", "!@#$!$")]:
        try:
            con = pyodbc.connect(
                f"DRIVER={DRIVER};Data Source={IB_HOST};Database={IB_DB};"
                f"User ID={user};Password={pw};Client Library={CLIENT};",
                timeout=30,
            )
            print("ib_user", user)
            return con
        except Exception as e:
            print("ib_fail", user, str(e)[:120])
    raise RuntimeError("IB connect failed")


def main():
    cn = mysql.connector.connect(**DB)
    cur = cn.cursor()
    cur.execute("SELECT COALESCE(MAX(id),0) FROM account_movements")
    wm = int(cur.fetchone()[0])
    print("WATERMARK since_id=", wm)

    cur.execute("SELECT id, code FROM accounts")
    accounts = {str(code): i for i, code in cur.fetchall()}
    cur.execute("SELECT id, code, source_code FROM currencies")
    by_code = {}
    by_source = {}
    for i, code, source in cur.fetchall():
        by_code[str(code).upper()] = (i, str(code).upper())
        if source:
            by_source[str(source).upper()] = (i, str(code).upper())
    curr_by_id = {}
    curr_path = Path(r"c:\Users\User\projects\ETL_minerva\csv_latest\CURR.csv")
    if curr_path.exists():
        with curr_path.open(encoding="utf-8-sig", newline="") as f:
            for row in csv.DictReader(f):
                cid = (row.get("CURRID") or "").strip()
                name = (row.get("CURRNAME") or "").strip().upper()
                iso = CURR_SOURCE_TO_ISO.get(name, name)
                hit = by_code.get(iso) or by_source.get(name)
                if cid and hit:
                    curr_by_id[cid] = hit

    ib = connect_ib()
    ibc = ib.cursor()
    # InterBase: fetch by ID > watermark
    ibc.execute(
        """
        SELECT ID, JID, SID, SSID, ADATE, AIDATE, ATYPE, CURRID, CURRVAL, CURRVALLC,
               SDEBIT, SCREDIT, SDEBITLC, SCREDITLC, DEBIT2, CREDIT2, QTY,
               TRANSNO, REF, NOTE, NOTE2, USER_, JOBID, CONTACTID,
               SALESMANID, MGROUPID, MYMGROUPID, MYSCURRID, YESNO,
               CLOSING, EDITED, SERVERDATE, SERVERTIME, AUTONO
        FROM SACCOUNT
        WHERE ID > ?
        ORDER BY ID
        """,
        (wm,),
    )
    cols = [d[0].upper() for d in ibc.description]
    print("cols", cols)

    batch = []
    upserted = 0
    skipped = 0
    missing = set()
    t0 = time.time()
    while True:
        rows = ibc.fetchmany(BATCH)
        if not rows:
            break
        for r in rows:
            row = dict(zip(cols, r))
            sid = s(row.get("SID"))
            if not sid:
                skipped += 1
                continue
            try:
                line_id = int(row["ID"])
                journal_id = int(row["JID"])
            except Exception:
                skipped += 1
                continue
            entry = parse_date(row.get("ADATE"))
            if not entry:
                skipped += 1
                continue
            atype_raw = row.get("ATYPE")
            try:
                atype = int(atype_raw) if atype_raw is not None else None
            except Exception:
                atype = None
            curr = curr_by_id.get(s(row.get("CURRID")))
            aid = accounts.get(sid)
            if aid is None:
                missing.add(sid)
            closing = s(row.get("CLOSING")).lower() in ("1", "true", "yes", "y")
            ssid = s(row.get("SSID"))[:32] or None
            myc = s(row.get("MYSCURRID"))
            other_curr = curr_by_id.get(myc)
            myg = s(row.get("MYMGROUPID"))
            to_site = myg[:32] if myg and myg not in ("0",) else None
            yesno = s(row.get("YESNO"))[:64] or None
            d2 = row.get("DEBIT2")
            c2 = row.get("CREDIT2")
            tup = (
                line_id,
                journal_id,
                aid,
                sid,
                ssid,
                entry,
                parse_date(row.get("AIDATE")),
                atype,
                DOC_TYPE_LABELS.get(atype or -1, f"Type {atype}" if atype is not None else None),
                (s(row.get("TRANSNO")) or None),
                (s(row.get("REF")) or None)[:64] if row.get("REF") else None,
                (s(row.get("NOTE")) or None)[:500] if row.get("NOTE") else None,
                (s(row.get("NOTE2")) or None)[:500] if row.get("NOTE2") else None,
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
                (s(row.get("USER_")) or None)[:100] if row.get("USER_") else None,
                (s(row.get("JOBID")) or None)[:32] if row.get("JOBID") else None,
                (s(row.get("CONTACTID")) or None)[:32] if row.get("CONTACTID") else None,
                (s(row.get("SALESMANID")) or None)[:32] if row.get("SALESMANID") else None,
                (s(row.get("MGROUPID")) or None)[:32] if row.get("MGROUPID") else None,
                to_site,
                yesno,
                1 if closing else 0,
                (s(row.get("EDITED")) or None)[:20] if row.get("EDITED") else None,
                parse_dt(row.get("SERVERDATE"), row.get("SERVERTIME")),
                (s(row.get("AUTONO")) or None)[:32] if row.get("AUTONO") else None,
            )
            batch.append(tup)
        if batch:
            cur.executemany(SQL, batch)
            cn.commit()
            upserted += len(batch)
            print(f"… upserted {upserted}")
            batch.clear()

    created = 0
    if missing:
        codes = set(accounts)
        for code in sorted(missing):
            if code in accounts:
                continue
            parent = longest_parent(code, codes)
            aid = str(uuid.uuid4())
            cur.execute(
                """
                INSERT INTO accounts (id, code, name, parent_id, level, is_header, is_active, sort_order)
                VALUES (%s,%s,%s,%s,%s,0,1,0)
                """,
                (aid, code, f"Account {code}", accounts.get(parent) if parent else None, max(1, len(code) // 2)),
            )
            accounts[code] = aid
            codes.add(code)
            created += 1
        cn.commit()
        cur.execute(
            """
            UPDATE account_movements m
            JOIN accounts a ON a.code = m.account_code
            SET m.account_id = a.id
            WHERE m.account_id IS NULL
            """
        )
        cn.commit()
        print("relinked", cur.rowcount)

    cur.execute(
        "SELECT COUNT(*), MAX(id), MAX(journal_id), MAX(entry_date), SUM(account_id IS NULL) "
        "FROM account_movements"
    )
    cnt, max_id, max_jid, max_d, orphans = cur.fetchone()
    print(
        "DONE",
        f"upserted={upserted}",
        f"skipped={skipped}",
        f"created_accounts={created}",
        f"missing_sids={len(missing)}",
        f"table_count={cnt}",
        f"max_id={max_id}",
        f"max_jid={max_jid}",
        f"max_date={max_d}",
        f"orphans={orphans}",
        f"elapsed={time.time()-t0:.1f}s",
    )
    ib.close()
    cur.close()
    cn.close()


if __name__ == "__main__":
    main()
