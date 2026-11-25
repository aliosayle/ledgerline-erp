"""
Backfill ATLAS accounts Minerva-like fields from WEB AUDIT SUB.csv.

Matches on accounts.code = SUB.SID. Only updates the extended columns
(contact/commercial/bank/auto-bill/obligatory) — does not rewrite code/name/parent.
"""
from __future__ import annotations

import csv
import re
from datetime import datetime
from pathlib import Path

import mysql.connector

SUB_CSV = Path(r"C:\Users\User\Desktop\WEB AUDIT\data\csv\SUB.csv")

DATE_RE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})")


def db():
    return mysql.connector.connect(
        host="localhost",
        user="root",
        password="goldfish",
        database="ledgerline_erp",
        charset="utf8mb4",
    )


def parse_bool(v) -> int:
    s = str(v or "").strip().lower()
    return 1 if s in ("1", "true", "yes", "y", "t") else 0


def parse_num(v):
    s = str(v or "").strip().replace(",", "")
    if not s:
        return None
    try:
        return float(s)
    except ValueError:
        return None


def parse_int(v):
    n = parse_num(v)
    if n is None:
        return None
    return int(n)


def parse_date(v):
    s = str(v or "").strip()
    if not s:
        return None
    m = DATE_RE.match(s)
    if m:
        return f"{m.group(1)}-{m.group(2)}-{m.group(3)}"
    for fmt in ("%d/%m/%Y", "%m/%d/%Y", "%Y/%m/%d", "%d-%m-%Y", "%d.%m.%Y"):
        try:
            return datetime.strptime(s[:10], fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    # ISO with time
    if "T" in s:
        return s.split("T", 1)[0][:10] if DATE_RE.match(s.split("T", 1)[0]) else None
    return None


def nz(v, maxlen=None):
    s = str(v or "").strip()
    if not s:
        return None
    if maxlen and len(s) > maxlen:
        return s[:maxlen]
    return s


def main():
    if not SUB_CSV.exists():
        raise SystemExit(f"Missing SUB.csv: {SUB_CSV}")

    conn = db()
    cur = conn.cursor(dictionary=True)
    cur.execute("SELECT id, code FROM accounts")
    by_code = {str(r["code"]).strip(): r["id"] for r in cur.fetchall()}
    print(f"ATLAS accounts: {len(by_code)}")

    with SUB_CSV.open(encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    print(f"SUB rows: {len(rows)}")

    sql = """
      UPDATE accounts SET
        contact = %s,
        phone = %s,
        email = %s,
        address = %s,
        category = %s,
        price_category = %s,
        payment_days = %s,
        credit_limit = %s,
        discount_pct = %s,
        special_discount_pct = %s,
        start_date = %s,
        end_date = %s,
        default_job = %s,
        default_department = %s,
        ref_no = %s,
        link = %s,
        reg_no = %s,
        attention = %s,
        fax = %s,
        transaction_type = %s,
        bank_info = %s,
        default_bank = %s,
        auto_billing_active = %s,
        auto_billing_job = %s,
        auto_billing_lines = %s,
        auto_billing_contact = %s,
        auto_billing_box = %s,
        auto_billing_item = %s,
        auto_billing_start_date = %s,
        auto_billing_beg_counter = %s,
        job_obligatory = %s,
        depart_obligatory = %s,
        contact_obligatory = %s
      WHERE id = %s
    """

    matched = updated = skipped = 0
    batch = []
    for r in rows:
        sid = nz(r.get("SID"), 32)
        if not sid:
            skipped += 1
            continue
        aid = by_code.get(sid)
        if not aid:
            skipped += 1
            continue
        matched += 1

        bank_name = nz(r.get("BANKNAME"), 255)
        bank_acc = nz(r.get("BANKACC"), 100)
        bank_note = nz(r.get("BANKNOTE"), 255)
        default_bank = bank_name or bank_acc
        bank_info = bank_note or (f"{bank_name} / {bank_acc}" if bank_name and bank_acc else bank_acc)

        # PRICEGROUP preferred over PRICETYPE when present
        price_cat = nz(r.get("PRICEGROUP"), 64) or nz(r.get("PRICETYPE"), 64)

        auto_active = parse_bool(r.get("SUBAUTO"))
        params = (
            nz(r.get("CONTACT"), 255),
            nz(r.get("TEL1"), 50),
            nz(r.get("EMAIL"), 255),
            nz(r.get("ADDRESS1"), 500),
            nz(r.get("CATEGORY"), 100),
            price_cat,
            parse_int(r.get("DAYS")),
            parse_num(r.get("CREDITLIMIT")),
            parse_num(r.get("DISCOUNT")),
            parse_num(r.get("SPDISC")),
            parse_date(r.get("STARTDATE")),
            parse_date(r.get("ENDDATE")),
            nz(r.get("JOB"), 100),
            nz(r.get("DEPARTMENT1"), 100),
            nz(r.get("REF"), 100),
            nz(r.get("ADDRESS2"), 500),  # Link ← ADDRESS2 when present
            nz(r.get("DOCNO"), 100),
            nz(r.get("ATTENTION"), 255),
            nz(r.get("FAX"), 50),
            nz(r.get("ENTYPE"), 64),
            bank_info,
            default_bank,
            auto_active,
            nz(r.get("JOB"), 100) if auto_active else None,
            nz(r.get("LINESID"), 100),
            nz(r.get("CONTACT"), 255) if auto_active else None,
            nz(r.get("YESNO"), 100),
            nz(r.get("ITEM"), 100),
            parse_date(r.get("STARTDATE")) if auto_active else None,
            parse_num(r.get("AUTONO")),
            parse_bool(r.get("OBLJOB")),
            parse_bool(r.get("OBLDEPART")),
            parse_bool(r.get("OBLCONTACT")),
            aid,
        )
        batch.append(params)
        if len(batch) >= 500:
            cur.executemany(sql, batch)
            conn.commit()
            updated += len(batch)
            print(f"  updated {updated}…")
            batch = []

    if batch:
        cur.executemany(sql, batch)
        conn.commit()
        updated += len(batch)

    # Spot-check fill
    cur.execute(
        """
        SELECT
          SUM(contact IS NOT NULL) AS contacts,
          SUM(phone IS NOT NULL) AS phones,
          SUM(email IS NOT NULL) AS emails,
          SUM(credit_limit IS NOT NULL) AS limits,
          SUM(start_date IS NOT NULL) AS starts,
          SUM(default_bank IS NOT NULL) AS banks,
          SUM(auto_billing_active = 1) AS autobill,
          SUM(job_obligatory = 1) AS job_obl
        FROM accounts
        """
    )
    stats = cur.fetchone()
    cur.close()
    conn.close()

    print(
        f"DONE matched={matched} updated={updated} skipped={skipped}\n"
        f"fill: {stats}"
    )


if __name__ == "__main__":
    main()
