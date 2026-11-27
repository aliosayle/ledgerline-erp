"""
Delta import: Minerva SACCOUNT → ATLAS account_movements since last watermark.

- Source: ETL csv_latest/SACCOUNT.csv on 192.168.10.85 (SFTP, read-only)
- Watermark: MAX(account_movements.id) in ledgerline_erp (override with --since-id=)
- Idempotent UPSERT by primary key id; does not wipe existing rows
- Creates missing CoA accounts for new SIDs, then relinks
- Minerva is never written
"""
from __future__ import annotations

import csv
import sys
import time
import uuid
from decimal import Decimal, InvalidOperation
from pathlib import Path

import mysql.connector
import paramiko

HOST = "192.168.10.85"
USER = "it-glpi"
PASS = "ASTRA@2026"
REMOTE_CSV = "/home/it-glpi/projects/ETL_minerva/csv_latest/SACCOUNT.csv"
LOCAL_CACHE = Path(__file__).resolve().parent / "_cache_SACCOUNT.csv"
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

BATCH = 2000


def dec(v, default="0") -> Decimal:
    if v is None or v == "":
        return Decimal(default)
    try:
        return Decimal(str(v).strip())
    except (InvalidOperation, ValueError):
        return Decimal(default)


def parse_date(v: str | None) -> str | None:
    if not v:
        return None
    s = str(v).strip()
    return s[:10] if s else None


def parse_dt(date_v: str | None, time_v: str | None) -> str | None:
    d = parse_date(date_v)
    if not d:
        return None
    t = (time_v or "").strip()
    if t and " " in t:
        return t[:19]
    if t and len(t) >= 8 and t[2] == ":":
        return f"{d} {t[:8]}"
    if t and len(t) >= 19:
        return t[:19]
    return f"{d} 00:00:00"


def row_get(row: dict, *keys: str) -> str:
    for k in keys:
        if k in row and row[k] is not None:
            return str(row[k])
        for rk, rv in row.items():
            if rk.lstrip("\ufeff") == k and rv is not None:
                return str(rv)
    return ""


def load_maps(cur):
    cur.execute("SELECT id, code FROM accounts")
    accounts = {str(code): i for i, code in cur.fetchall()}
    cur.execute("SELECT id, code, source_code FROM currencies")
    by_code = {}
    by_source = {}
    for i, code, source in cur.fetchall():
        by_code[str(code).upper()] = (i, str(code).upper())
        if source:
            by_source[str(source).upper()] = (i, str(code).upper())
    curr_by_id: dict[str, tuple[str, str]] = {}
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
    print(f"accounts={len(accounts)} curr_map={len(curr_by_id)}")
    return accounts, curr_by_id


def transform(row: dict, accounts: dict, curr_by_id: dict):
    sid = row_get(row, "SID").strip()
    if not sid:
        return None
    raw_id = row_get(row, "ID").strip()
    jid = row_get(row, "JID").strip()
    if not raw_id or not jid:
        return None
    try:
        line_id = int(float(raw_id))
        journal_id = int(float(jid))
    except ValueError:
        return None

    entry = parse_date(row_get(row, "ADATE"))
    if not entry:
        return None

    atype_s = row_get(row, "ATYPE").strip()
    try:
        atype = int(float(atype_s)) if atype_s else None
    except ValueError:
        atype = None

    curr = curr_by_id.get(row_get(row, "CURRID").strip())
    currency_id = curr[0] if curr else None
    currency_code = curr[1] if curr else None

    note = (row_get(row, "NOTE") or "")[:500] or None
    note2 = (row_get(row, "NOTE2") or "")[:500] or None
    closing = row_get(row, "CLOSING").strip().lower() in ("1", "true", "yes", "y")

    return (
        line_id,
        journal_id,
        accounts.get(sid),
        sid,
        entry,
        parse_date(row_get(row, "AIDATE")),
        atype,
        DOC_TYPE_LABELS.get(atype or -1, f"Type {atype}" if atype is not None else None),
        (row_get(row, "TRANSNO") or "")[:64] or None,
        (row_get(row, "REF") or "")[:64] or None,
        note,
        note2,
        currency_id,
        currency_code,
        dec(row_get(row, "CURRVAL"), "1"),
        dec(row_get(row, "SDEBIT")),
        dec(row_get(row, "SCREDIT")),
        dec(row_get(row, "SDEBITLC")),
        dec(row_get(row, "SCREDITLC")),
        dec(row_get(row, "QTY")) if row_get(row, "QTY") else None,
        (row_get(row, "USER_") or "")[:100] or None,
        (row_get(row, "JOBID") or "")[:32] or None,
        (row_get(row, "CONTACTID") or "")[:32] or None,
        (row_get(row, "SALESMANID") or "")[:32] or None,
        (row_get(row, "MGROUPID") or "")[:32] or None,
        1 if closing else 0,
        (row_get(row, "EDITED") or "")[:20] or None,
        parse_dt(row_get(row, "SERVERDATE"), row_get(row, "SERVERTIME")),
        (row_get(row, "AUTONO") or "")[:32] or None,
    )


SQL = """
INSERT INTO account_movements (
  id, journal_id, account_id, account_code, entry_date, value_date,
  doc_type, doc_type_label, trans_no, ref_no, note, note2,
  currency_id, currency_code, exchange_rate,
  debit, credit, debit_lc, credit_lc, qty,
  posted_by, job_id, contact_id, salesman_id, mgroup_id,
  is_closing, edited, server_at, auto_no
) VALUES (
  %s,%s,%s,%s,%s,%s,
  %s,%s,%s,%s,%s,%s,
  %s,%s,%s,
  %s,%s,%s,%s,%s,
  %s,%s,%s,%s,%s,
  %s,%s,%s,%s
)
ON DUPLICATE KEY UPDATE
  journal_id=VALUES(journal_id),
  account_id=VALUES(account_id),
  account_code=VALUES(account_code),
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
  exchange_rate=VALUES(exchange_rate),
  debit=VALUES(debit),
  credit=VALUES(credit),
  debit_lc=VALUES(debit_lc),
  credit_lc=VALUES(credit_lc),
  qty=VALUES(qty),
  posted_by=VALUES(posted_by),
  job_id=VALUES(job_id),
  contact_id=VALUES(contact_id),
  salesman_id=VALUES(salesman_id),
  mgroup_id=VALUES(mgroup_id),
  is_closing=VALUES(is_closing),
  edited=VALUES(edited),
  server_at=VALUES(server_at),
  auto_no=VALUES(auto_no)
"""


def open_csv_stream():
    print("Connecting SFTP…", HOST)
    c = paramiko.SSHClient()
    c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    c.connect(HOST, username=USER, password=PASS, look_for_keys=False, allow_agent=False, timeout=30)
    sftp = c.open_sftp()
    stat = sftp.stat(REMOTE_CSV)
    print(f"Remote SACCOUNT size={stat.st_size / 1e6:.1f} MB")
    LOCAL_CACHE.parent.mkdir(parents=True, exist_ok=True)
    if LOCAL_CACHE.exists() and LOCAL_CACHE.stat().st_size == stat.st_size:
        print("Using local cache (same size)")
        sftp.close()
        c.close()
        return LOCAL_CACHE.open("r", encoding="utf-8-sig", newline="")

    print(f"Downloading to {LOCAL_CACHE} …")
    t0 = time.time()
    sftp.get(REMOTE_CSV, str(LOCAL_CACHE))
    print(f"Download done in {time.time() - t0:.1f}s")
    sftp.close()
    c.close()
    return LOCAL_CACHE.open("r", encoding="utf-8-sig", newline="")


def longest_parent(code: str, codes: set[str]) -> str | None:
    for i in range(len(code) - 1, 0, -1):
        p = code[:i]
        if p in codes:
            return p
    return None


def backfill_accounts(cur, cn, missing_codes: set[str], accounts: dict) -> int:
    if not missing_codes:
        return 0
    codes = set(accounts)
    inserted = 0
    for code in sorted(missing_codes):
        if code in accounts:
            continue
        parent_code = longest_parent(code, codes)
        parent_id = accounts.get(parent_code) if parent_code else None
        aid = str(uuid.uuid4())
        level = max(1, len(code) // 2)
        cur.execute(
            """
            INSERT INTO accounts (id, code, name, parent_id, level, is_header, is_active, sort_order)
            VALUES (%s,%s,%s,%s,%s,0,1,%s)
            """,
            (aid, code, f"Account {code}", parent_id, level, 0),
        )
        accounts[code] = aid
        codes.add(code)
        inserted += 1
    cn.commit()
    if inserted:
        cur.execute(
            """
            UPDATE account_movements m
            JOIN accounts a ON a.code = m.account_code
            SET m.account_id = a.id
            WHERE m.account_id IS NULL
            """
        )
        cn.commit()
        print(f"relinked orphan movements={cur.rowcount}")
    return inserted


def atlas_max_id(cur) -> int:
    cur.execute("SELECT COALESCE(MAX(id), 0) FROM account_movements")
    return int(cur.fetchone()[0] or 0)


def main():
    since_id = None
    force_full = False
    for a in sys.argv[1:]:
        if a.startswith("--since-id="):
            since_id = int(a.split("=", 1)[1])
        if a == "--full":
            force_full = True

    cn = mysql.connector.connect(**DB)
    cur = cn.cursor()
    accounts, curr_by_id = load_maps(cur)

    wm = atlas_max_id(cur) if since_id is None else since_id
    if force_full:
        wm = 0
    print(f"WATERMARK since_id={wm}")

    f = open_csv_stream()
    reader = csv.DictReader(f)
    if reader.fieldnames:
        reader.fieldnames = [n.lstrip("\ufeff") if n else n for n in reader.fieldnames]

    batch = []
    scanned = 0
    upserted = 0
    skipped = 0
    below_wm = 0
    missing_codes: set[str] = set()
    min_new_id = None
    max_new_id = None
    min_new_d = None
    max_new_d = None
    t0 = time.time()

    try:
        for row in reader:
            scanned += 1
            tup = transform(row, accounts, curr_by_id)
            if not tup:
                skipped += 1
                continue
            line_id = tup[0]
            if line_id <= wm:
                below_wm += 1
                continue
            if tup[2] is None:
                missing_codes.add(tup[3])
            batch.append(tup)
            min_new_id = line_id if min_new_id is None else min(min_new_id, line_id)
            max_new_id = line_id if max_new_id is None else max(max_new_id, line_id)
            d = tup[4]
            min_new_d = d if min_new_d is None else min(min_new_d, d)
            max_new_d = d if max_new_d is None else max(max_new_d, d)
            if len(batch) >= BATCH:
                cur.executemany(SQL, batch)
                cn.commit()
                upserted += len(batch)
                batch.clear()
                if upserted % 5000 == 0:
                    print(f"… upserted {upserted} / scanned {scanned} ({time.time() - t0:.0f}s)")
        if batch:
            cur.executemany(SQL, batch)
            cn.commit()
            upserted += len(batch)
    finally:
        f.close()

    print(f"missing_sid_codes={len(missing_codes)}")
    created = backfill_accounts(cur, cn, missing_codes, accounts)
    print(f"created_accounts={created}")

    # Second pass for orphan account_id on just-imported rows if accounts were created after transform
    if created:
        # Re-upsert only needs relink; already done. Recount orphans.
        pass

    cur.execute(
        "SELECT COUNT(*), MIN(entry_date), MAX(entry_date), "
        "MAX(id), MAX(journal_id), SUM(account_id IS NULL) FROM account_movements"
    )
    cnt, mind, maxd, max_id, max_jid, orphan = cur.fetchone()
    print(
        "DONE",
        f"scanned={scanned}",
        f"below_watermark={below_wm}",
        f"upserted={upserted}",
        f"skipped={skipped}",
        f"delta_id_range={min_new_id}..{max_new_id}",
        f"delta_date_range={min_new_d}..{max_new_d}",
        f"table_count={cnt}",
        f"orphans={orphan}",
        f"table_range={mind}..{maxd}",
        f"max_id={max_id}",
        f"max_jid={max_jid}",
        f"elapsed={time.time() - t0:.1f}s",
    )
    cur.close()
    cn.close()


if __name__ == "__main__":
    main()
