"""
Backfill Journals List columns on account_movements from Minerva SACCOUNT CSV (READ ONLY).

Fills: debit2, credit2, account2_code (SSID), other_currency_code (MYSCURRID→ISO),
       to_site_id (MYMGROUPID), transaction_type (YESNO) when missing.

Does NOT write to Minerva. Site / Vat / Paid / Closing Date stay NULL (not on SACCOUNT).
"""
from __future__ import annotations

import csv
import time
from decimal import Decimal, InvalidOperation
from pathlib import Path

import mysql.connector

LOCAL_CACHE = Path(r"c:\Users\User\projects\ledgerline-erp\python\_cache_SACCOUNT.csv")
ETL_CSV = Path(r"c:\Users\User\projects\ETL_minerva\csv_latest\SACCOUNT.csv")
CURR_CSV = Path(r"c:\Users\User\projects\ETL_minerva\csv_latest\CURR.csv")

DB = dict(host="localhost", user="root", password="goldfish", database="ledgerline_erp")
CURR_SOURCE_TO_ISO = {"FC": "CDF", "US": "USD", "EURO": "EUR", "OMR": "OMR", "AED": "AED"}
BATCH = 2000


def dec(v) -> Decimal | None:
    if v is None or v == "":
        return None
    try:
        return Decimal(str(v).strip())
    except (InvalidOperation, ValueError):
        return None


def ensure_cols(cur) -> None:
    specs = [
        ("debit2", "DECIMAL(18,4) NULL"),
        ("credit2", "DECIMAL(18,4) NULL"),
        ("account2_code", "VARCHAR(32) NULL"),
        ("other_currency_code", "VARCHAR(10) NULL"),
        ("to_site_id", "VARCHAR(32) NULL"),
        ("site_code", "VARCHAR(32) NULL"),
        ("vat_amt", "DECIMAL(18,4) NULL"),
        ("is_paid", "TINYINT(1) NULL"),
        ("closing_date", "DATE NULL"),
        ("transaction_type", "VARCHAR(64) NULL"),
    ]
    cur.execute(
        """
        SELECT COLUMN_NAME FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'account_movements'
        """
    )
    have = {r[0] for r in cur.fetchall()}
    for name, ddl in specs:
        if name not in have:
            print("ADD", name)
            cur.execute(f"ALTER TABLE account_movements ADD COLUMN {name} {ddl}")


def load_curr_map() -> dict[str, str]:
    out: dict[str, str] = {}
    if not CURR_CSV.exists():
        return {"1": "CDF", "2": "USD", "3": "EUR", "4": "OMR", "5": "AED"}
    with CURR_CSV.open(encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            cid = (row.get("CURRID") or "").strip()
            name = (row.get("CURRNAME") or "").strip().upper()
            if cid:
                out[cid] = CURR_SOURCE_TO_ISO.get(name, name or None)  # type: ignore
    return {k: v for k, v in out.items() if v}


def open_csv():
    for p in (LOCAL_CACHE, ETL_CSV):
        if p.exists():
            print("Using", p, f"({p.stat().st_size/1e6:.1f} MB)")
            return p.open("r", encoding="utf-8-sig", newline="")
    raise SystemExit("No SACCOUNT.csv found (cache or ETL)")


SQL = """
UPDATE account_movements SET
  debit2 = %s,
  credit2 = %s,
  account2_code = COALESCE(NULLIF(%s, ''), account2_code),
  other_currency_code = COALESCE(NULLIF(%s, ''), other_currency_code),
  to_site_id = COALESCE(NULLIF(%s, ''), to_site_id),
  transaction_type = COALESCE(NULLIF(%s, ''), transaction_type)
WHERE id = %s
"""


def main() -> None:
    curr = load_curr_map()
    print("curr map", curr)
    cn = mysql.connector.connect(**DB)
    cur = cn.cursor()
    ensure_cols(cur)
    cn.commit()

    batch = []
    updated = 0
    scanned = 0
    t0 = time.time()
    with open_csv() as f:
        for row in csv.DictReader(f):
            scanned += 1
            raw_id = (row.get("ID") or "").strip()
            if not raw_id:
                continue
            try:
                line_id = int(float(raw_id))
            except ValueError:
                continue
            d2 = dec(row.get("DEBIT2"))
            c2 = dec(row.get("CREDIT2"))
            ssid = (row.get("SSID") or "").strip()[:32] or None
            myc = (row.get("MYSCURRID") or "").strip()
            other_ccy = curr.get(myc) if myc else None
            myg = (row.get("MYMGROUPID") or "").strip()
            to_site = myg[:32] if myg and myg not in ("0",) else None
            yesno = (row.get("YESNO") or "").strip()[:64] or None
            # Skip rows with nothing useful
            if d2 is None and c2 is None and not ssid and not other_ccy and not to_site and not yesno:
                continue
            batch.append(
                (
                    float(d2) if d2 is not None else None,
                    float(c2) if c2 is not None else None,
                    ssid,
                    other_ccy,
                    to_site,
                    yesno,
                    line_id,
                )
            )
            if len(batch) >= BATCH:
                cur.executemany(SQL, batch)
                cn.commit()
                updated += len(batch)
                batch.clear()
                if updated % 20000 == 0:
                    print(f"… updated {updated} scanned {scanned} ({time.time()-t0:.1f}s)")

    if batch:
        cur.executemany(SQL, batch)
        cn.commit()
        updated += len(batch)

    cur.execute(
        """
        SELECT
          SUM(debit2 IS NOT NULL OR credit2 IS NOT NULL) AS other_n,
          SUM(account2_code IS NOT NULL AND account2_code <> '') AS ssid_n,
          SUM(to_site_id IS NOT NULL AND to_site_id <> '') AS to_site_n,
          SUM(other_currency_code IS NOT NULL) AS other_ccy_n,
          SUM(transaction_type IS NOT NULL AND transaction_type <> '') AS yesno_n
        FROM account_movements
        """
    )
    print("done", {"updated_attempts": updated, "scanned": scanned, "stats": cur.fetchone()})
    print(f"elapsed {time.time()-t0:.1f}s")
    cur.close()
    cn.close()


if __name__ == "__main__":
    main()
