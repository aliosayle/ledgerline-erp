#!/usr/bin/env python3
"""
Minerva → ATLAS on-demand watermark sync (Approach A).

One-way ALIOSS read-only → ATLAS MariaDB. Never writes Minerva.
Idempotent upsert by Minerva keys; never overwrites ATLAS-authored rows
(no source_id / no source_item / movements insert-only for new IDs).

Usage (from ledgerline-erp root on DESKTOP-PDTR5PI):
  python python/minerva_atlas_sync.py                  # all slices
  python python/minerva_atlas_sync.py --slice movements
  python python/minerva_atlas_sync.py --slice masters,stock
  python python/minerva_atlas_sync.py --slice stock --sites   # STOCK + SITES qty
  python python/minerva_atlas_sync.py --slice depots          # ALLSTOCK + SI warehouse rematch
  python python/minerva_atlas_sync.py --slice stock_moves     # STMOVE history
  python python/minerva_atlas_sync.py --slice stock_moves --delta
  python python/minerva_atlas_sync.py --slice movements --since-id 777874011
  python python/minerva_atlas_sync.py --dry-run --slice movements
  python python/minerva_atlas_sync.py --status
"""
from __future__ import annotations

import argparse
import json
import sys
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

import mysql.connector

_HERE = Path(__file__).resolve().parent
if str(_HERE) not in sys.path:
    sys.path.insert(0, str(_HERE))

from minerva_ib_ro import RO_USER, connect_readonly  # noqa: E402

STATE_PATH = _HERE / ".minerva_atlas_sync_state.json"
BATCH = 500

CURR_MAP = {
    "FC": ("CDF", "Congolese Franc", "FC", 2, True),
    "US": ("USD", "US Dollar", "$", 2, False),
    "EURO": ("EUR", "Euro", "€", 2, False),
    "OMR": ("OMR", "Omani Rial", "ر.ع.", 3, False),
    "AED": ("AED", "UAE Dirham", "د.إ", 2, False),
}
CURR_SOURCE_TO_ISO = {k: v[0] for k, v in CURR_MAP.items()}

DOC_TYPE_LABELS = {
    1: "Sales invoice",
    2: "Sales return",
    3: "Purchase invoice",
    4: "Purchase return",
    5: "Receipt",
    6: "Receipt (RH)",
    7: "Return",
    8: "Payment",
    9: "Payment (PH)",
    10: "Debit note",
    11: "Journal",
    14: "Adjustment",
    15: "AI voucher",
    25: "Type 25",
}

ATYPE_TRADE = {
    1: ("sales_invoice", "sales"),
    2: ("sales_return", "sales"),
    3: ("purchase_invoice", "purchase"),
    4: ("purchase_return", "purchase"),
}
ATYPE_VOUCHER = {
    5: "receipt",
    6: "receipt_cheque",
    7: "credit_note",
    8: "payment",
    9: "payment_cheque",
    10: "debit_note",
}
ATYPE_JOURNAL = {11: "journal_entry", 14: "opening_entry", 15: "opening_entry"}

# Protect expression used in ODKU: leave ATLAS-authored movement rows untouched
_ATLAS_POSTED = (
    "account_movements.posted_by IS NOT NULL "
    "AND account_movements.posted_by <> '' "
    "AND LOWER(account_movements.posted_by) NOT IN ('minerva','minerva-import','')"
)


def _build_movement_sql() -> str:
    """ODKU that leaves ATLAS-authored rows (non-empty posted_by) untouched."""
    cols = [
        "journal_id",
        "account_id",
        "account_code",
        "account2_code",
        "entry_date",
        "value_date",
        "doc_type",
        "doc_type_label",
        "trans_no",
        "ref_no",
        "note",
        "note2",
        "currency_id",
        "currency_code",
        "other_currency_code",
        "exchange_rate",
        "debit",
        "credit",
        "debit_lc",
        "credit_lc",
        "debit2",
        "credit2",
        "qty",
        "posted_by",
        "job_id",
        "contact_id",
        "salesman_id",
        "mgroup_id",
        "to_site_id",
        "transaction_type",
        "is_closing",
        "edited",
        "server_at",
        "auto_no",
    ]
    updates = [
        f"{c}=IF({_ATLAS_POSTED}, account_movements.{c}, VALUES({c}))" for c in cols
    ]
    return f"""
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
  {", ".join(updates)}
"""


MOVEMENT_UPSERT_SQL = _build_movement_sql()


@dataclass
class SliceResult:
    name: str
    ok: bool = True
    stats: dict[str, Any] = field(default_factory=dict)
    error: str | None = None
    elapsed_s: float = 0.0


def log(msg: str) -> None:
    print(msg, flush=True)


def dec(v: Any, default: str = "0") -> Decimal:
    if v is None or v == "":
        return Decimal(default)
    try:
        return Decimal(str(v).strip())
    except (InvalidOperation, ValueError):
        return Decimal(default)


def parse_date(v: Any) -> str | None:
    if v is None:
        return None
    if hasattr(v, "strftime"):
        return v.strftime("%Y-%m-%d")
    s = str(v).strip()
    return s[:10] if s else None


def parse_dt(date_v: Any, time_v: Any) -> str | None:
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


def s(v: Any) -> str:
    if v is None:
        return ""
    return str(v).strip()


def nz(v: Any, maxlen: int | None = None) -> str | None:
    t = s(v)
    if not t:
        return None
    return t[:maxlen] if maxlen else t


def num(v: Any, default: float | None = None) -> float | None:
    if v is None or v == "":
        return default
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def longest_parent(code: str, codes: set[str]) -> str | None:
    for i in range(len(code) - 1, 0, -1):
        p = code[:i]
        if p in codes:
            return p
    return None


def atlas_connect():
    import os

    return mysql.connector.connect(
        host=os.environ.get("DB_HOST", "localhost"),
        port=int(os.environ.get("DB_PORT", "3306")),
        user=os.environ.get("DB_USER", "root"),
        password=os.environ.get("DB_PASSWORD", "goldfish"),
        database=os.environ.get("DB_NAME", "ledgerline_erp"),
        charset="utf8mb4",
    )


def load_state() -> dict[str, Any]:
    if not STATE_PATH.is_file():
        return {}
    try:
        return json.loads(STATE_PATH.read_text(encoding="utf-8"))
    except Exception as e:
        log(f"WARN state read failed: {e}")
        return {}


def save_state(state: dict[str, Any]) -> None:
    state = dict(state)
    state["updated_at"] = datetime.now(timezone.utc).isoformat()
    STATE_PATH.write_text(json.dumps(state, indent=2), encoding="utf-8")


def show_status() -> int:
    state = load_state()
    cn = atlas_connect()
    cur = cn.cursor()
    cur.execute(
        "SELECT COUNT(*), COALESCE(MAX(id),0), COALESCE(MAX(journal_id),0) FROM account_movements"
    )
    mv_cnt, mv_max, j_max = cur.fetchone()
    ib_max = ib_jid = None
    ib_err = None
    try:
        ib = connect_readonly(timeout=60)
        ibc = ib.cursor()
        ibc.execute("SELECT MAX(ID), MAX(JID) FROM SACCOUNT")
        ib_max, ib_jid = ibc.fetchone()
        ib.close()
    except Exception as e:
        ib_err = str(e)[:200]
    log("=== Minerva → ATLAS sync status ===")
    log(f"  IB user (RO):     {RO_USER}")
    log(f"  State file:       {STATE_PATH}")
    log(f"  State watermark:  {state.get('saccount_id')}")
    log(f"  ATLAS movements:  count={mv_cnt} max_id={mv_max} max_jid={j_max}")
    if ib_err:
        log(f"  Live IB:          ERROR {ib_err}")
    else:
        lag = int(ib_max or 0) - int(mv_max or 0)
        log(f"  Live IB SACCOUNT: max_id={ib_max} max_jid={ib_jid} lag_ids≈{lag}")
    for label, sql in [
        ("accounts", "SELECT COUNT(*) FROM accounts"),
        ("currencies", "SELECT COUNT(*) FROM currencies"),
        ("jobs(minerva)", "SELECT COUNT(*) FROM jobs WHERE source_system='minerva'"),
        ("departments(minerva)", "SELECT COUNT(*) FROM departments WHERE source_system='minerva'"),
        ("contacts(minerva)", "SELECT COUNT(*) FROM contacts WHERE source_system='minerva'"),
        ("stock_items", "SELECT COUNT(*) FROM stock_items"),
        ("stock (ATLAS-native)", "SELECT COUNT(*) FROM stock_items WHERE source_item IS NULL"),
        ("stock_sites", "SELECT COUNT(*) FROM stock_sites"),
        ("stock_item_sites", "SELECT COUNT(*) FROM stock_item_sites"),
        ("stock_movements", "SELECT COUNT(*) FROM stock_movements"),
        ("stock_movements sourced", "SELECT COUNT(*) FROM stock_movements WHERE source_item_id IS NOT NULL"),
        ("stock_documents sourced", "SELECT COUNT(*) FROM stock_documents WHERE source_id IS NOT NULL"),
        ("sales source_id", "SELECT COUNT(*) FROM sales_orders WHERE source_id IS NOT NULL"),
        ("purchase source_id", "SELECT COUNT(*) FROM purchase_orders WHERE source_id IS NOT NULL"),
        ("vouchers source_id", "SELECT COUNT(*) FROM vouchers WHERE source_id IS NOT NULL"),
        ("journals source_id", "SELECT COUNT(*) FROM gl_journals WHERE source_id IS NOT NULL"),
    ]:
        try:
            cur.execute(sql)
            log(f"  {label:22} {cur.fetchone()[0]}")
        except Exception as e:
            log(f"  {label:22} ERR {e}")
    cur.close()
    cn.close()
    return 0 if not ib_err else 1


# ─── masters ───────────────────────────────────────────────────────────────


def sync_currencies(ibc, cur, dry_run: bool) -> dict[str, int]:
    ibc.execute("SELECT CURRID, CURRNAME, CURRVAL, CURRVAL2 FROM CURR")
    rows = ibc.fetchall()
    upserted = 0
    for currid, currname, currval, currval2 in rows:
        src = s(currname).upper()
        meta = CURR_MAP.get(src)
        if meta:
            code, name, symbol, decimals, is_base = meta
        else:
            code, name, symbol, decimals, is_base = (src[:10] or s(currid), src.title() or s(currid), src[:4], 2, False)
        rate = float(currval) if currval not in (None, "") else 1.0
        sec = float(currval2) if currval2 not in (None, "") else None
        cur.execute("SELECT id FROM currencies WHERE code=%s OR source_code=%s LIMIT 1", (code, src))
        hit = cur.fetchone()
        if dry_run:
            upserted += 1
            continue
        if hit:
            cur.execute(
                """
                UPDATE currencies SET name=%s, symbol=%s, decimal_places=%s,
                  exchange_rate=%s, secondary_rate=%s, source_code=%s, is_active=1
                WHERE id=%s
                """,
                (name, symbol, decimals, rate, sec, src, hit[0]),
            )
        else:
            cur.execute(
                """
                INSERT INTO currencies
                  (id, code, name, symbol, decimal_places, is_base, is_active,
                   exchange_rate, secondary_rate, source_code, notes)
                VALUES (%s,%s,%s,%s,%s,%s,1,%s,%s,%s,%s)
                """,
                (
                    str(uuid.uuid4()),
                    code,
                    name,
                    symbol,
                    decimals,
                    1 if is_base else 0,
                    rate,
                    sec,
                    src,
                    f"Minerva CURR CURRID={currid}",
                ),
            )
        upserted += 1
    return {"currencies": upserted}


def sync_accounts(ibc, cur, dry_run: bool) -> dict[str, int]:
    ibc.execute(
        """
        SELECT SID, SNAME, SMAIN, SLEVEL, ACCACTIVE, SCURRID, ENTYPE,
               CONTACT, TEL1, EMAIL, ADDRESS1, ADDRESS2, CATEGORY
        FROM SUB
        """
    )
    cols = [d[0].upper() for d in ibc.description]
    raw = [dict(zip(cols, r)) for r in ibc.fetchall()]
    accounts = []
    for row in raw:
        sid = s(row.get("SID"))
        if not sid:
            continue
        smain = s(row.get("SMAIN")).lower()
        is_header = smain in ("1", "true", "yes", "y")
        try:
            level = int(float(s(row.get("SLEVEL")) or len(sid)))
        except ValueError:
            level = max(1, len(sid))
        active = s(row.get("ACCACTIVE")).lower()
        is_active = active in ("", "1", "true", "yes", "y")
        addr = " ".join(x for x in [s(row.get("ADDRESS1")), s(row.get("ADDRESS2"))] if x)[:500] or None
        accounts.append(
            {
                "code": sid,
                "name": (s(row.get("SNAME")) or f"Account {sid}")[:255],
                "level": level,
                "is_header": 1 if is_header else 0,
                "is_active": 1 if is_active else 0,
                "contact": nz(row.get("CONTACT"), 255),
                "phone": nz(row.get("TEL1"), 50),
                "email": nz(row.get("EMAIL"), 255),
                "address": addr,
                "category": nz(row.get("CATEGORY"), 100),
            }
        )
    sid_set = {a["code"] for a in accounts}
    for a in accounts:
        a["parent_code"] = longest_parent(a["code"], sid_set)
    accounts.sort(key=lambda a: (len(a["code"]), a["code"]))

    cur.execute("SELECT id, code FROM accounts")
    by_code = {str(code): i for i, code in cur.fetchall()}
    inserted = updated = 0
    if dry_run:
        return {"accounts_seen": len(accounts), "accounts_new": sum(1 for a in accounts if a["code"] not in by_code)}

    for a in accounts:
        parent_id = by_code.get(a["parent_code"]) if a["parent_code"] else None
        if a["code"] in by_code:
            cur.execute(
                """
                UPDATE accounts SET name=%s, parent_id=%s, level=%s, is_header=%s,
                  is_active=%s, contact=%s, phone=%s, email=%s, address=%s, category=%s
                WHERE id=%s
                """,
                (
                    a["name"],
                    parent_id,
                    a["level"],
                    a["is_header"],
                    a["is_active"],
                    a["contact"],
                    a["phone"],
                    a["email"],
                    a["address"],
                    a["category"],
                    by_code[a["code"]],
                ),
            )
            updated += 1
        else:
            aid = str(uuid.uuid4())
            cur.execute(
                """
                INSERT INTO accounts
                  (id, code, name, parent_id, level, is_header, is_active,
                   contact, phone, email, address, category, sort_order)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,0)
                """,
                (
                    aid,
                    a["code"][:32],
                    a["name"],
                    parent_id,
                    a["level"],
                    a["is_header"],
                    a["is_active"],
                    a["contact"],
                    a["phone"],
                    a["email"],
                    a["address"],
                    a["category"],
                ),
            )
            by_code[a["code"]] = aid
            inserted += 1
    return {"accounts_inserted": inserted, "accounts_updated": updated}


def _ensure_master_tables(cur) -> None:
    # Lightweight — full DDL lives in import_minerva_voucher_masters.py
    for table, extra in [
        (
            "jobs",
            "budget_income DECIMAL(18,4) NULL, budget_expense DECIMAL(18,4) NULL, "
            "start_date DATE NULL, end_date DATE NULL, perc DECIMAL(18,4) NULL, notes VARCHAR(500) NULL",
        ),
        (
            "departments",
            "budget_income DECIMAL(18,4) NULL, budget_expense DECIMAL(18,4) NULL, "
            "perc DECIMAL(18,4) NULL, cat1 VARCHAR(64) NULL, cat2 VARCHAR(64) NULL, cat3 VARCHAR(64) NULL",
        ),
        (
            "contacts",
            "company VARCHAR(255) NULL, job_descr VARCHAR(255) NULL, work_phone VARCHAR(64) NULL, "
            "home_phone VARCHAR(64) NULL, cell VARCHAR(64) NULL, email VARCHAR(255) NULL, "
            "address1 VARCHAR(255) NULL, address2 VARCHAR(255) NULL, fax VARCHAR(64) NULL, "
            "po_box VARCHAR(64) NULL, notes VARCHAR(500) NULL",
        ),
        ("transaction_scopes", ""),
    ]:
        cur.execute(
            f"""
            CREATE TABLE IF NOT EXISTS {table} (
              id CHAR(36) PRIMARY KEY,
              code VARCHAR(64) NULL,
              name VARCHAR(255) NOT NULL,
              {extra + "," if extra else ""}
              is_active TINYINT(1) NOT NULL DEFAULT 1,
              source_id VARCHAR(64) NULL,
              source_system VARCHAR(32) NULL,
              created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
              updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
              UNIQUE KEY uq_{table}_source (source_system, source_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
            """
        )


def upsert_named(
    cur,
    table: str,
    source_id: str,
    name: str,
    code: str | None = None,
    extra: dict[str, Any] | None = None,
    dry_run: bool = False,
) -> None:
    if dry_run:
        return
    cur.execute(
        f"SELECT id FROM {table} WHERE source_system=%s AND source_id=%s",
        ("minerva", str(source_id)),
    )
    row = cur.fetchone()
    extras = extra or {}
    if row:
        sets = ["name=%s", "code=%s", "is_active=1"]
        params: list[Any] = [name, code or str(source_id)]
        for k, v in extras.items():
            sets.append(f"{k}=%s")
            params.append(v)
        params.append(row[0])
        cur.execute(f"UPDATE {table} SET {', '.join(sets)} WHERE id=%s", params)
    else:
        nid = str(uuid.uuid4())
        cols = ["id", "code", "name", "source_id", "source_system", "is_active"]
        vals: list[Any] = [nid, code or str(source_id), name, str(source_id), "minerva", 1]
        for k, v in extras.items():
            cols.append(k)
            vals.append(v)
        ph = ",".join(["%s"] * len(cols))
        cur.execute(f"INSERT INTO {table} ({', '.join(cols)}) VALUES ({ph})", vals)


def sync_voucher_masters(ibc, cur, dry_run: bool) -> dict[str, int]:
    _ensure_master_tables(cur)
    stats = {"jobs": 0, "departments": 0, "contacts": 0, "scopes": 0}

    ibc.execute("SELECT YESNO, COUNT(*) FROM SACCOUNT WHERE YESNO IS NOT NULL GROUP BY YESNO")
    for code, _cnt in ibc.fetchall():
        c = s(code)
        if not c:
            continue
        if not dry_run:
            cur.execute("SELECT id FROM transaction_scopes WHERE code=%s", (c.upper(),))
            hit = cur.fetchone()
            if hit:
                cur.execute(
                    "UPDATE transaction_scopes SET name=%s, source_system=%s, is_active=1 WHERE id=%s",
                    (c, "minerva", hit[0]),
                )
            else:
                cur.execute(
                    """
                    INSERT INTO transaction_scopes (id, code, name, source_id, source_system, is_active)
                    VALUES (%s,%s,%s,%s,'minerva',1)
                    """,
                    (str(uuid.uuid4()), c.upper(), c, c.upper()),
                )
        stats["scopes"] += 1
    for seed in ("ALL", "NOM"):
        upsert_named(cur, "transaction_scopes", seed, seed, code=seed, dry_run=dry_run)

    ibc.execute("SELECT ID, JOB, BUGETINCOM, BUDGETEXP, STARTDATE, ENDDATE, PERC, NOTE FROM JOB")
    for r in ibc.fetchall():
        name = s(r[1])
        if not name:
            continue
        upsert_named(
            cur,
            "jobs",
            str(r[0]),
            name,
            code=str(r[0]),
            extra={
                "budget_income": r[2],
                "budget_expense": r[3],
                "start_date": parse_date(r[4]),
                "end_date": parse_date(r[5]),
                "perc": r[6],
                "notes": nz(r[7], 500),
            },
            dry_run=dry_run,
        )
        stats["jobs"] += 1

    ibc.execute("SELECT ID, MGROUP, BUDGETINCOM, BUDGETEXP, PERC, CAT1, CAT2, CAT3 FROM MGROUP")
    for r in ibc.fetchall():
        name = s(r[1])
        if not name:
            continue
        upsert_named(
            cur,
            "departments",
            str(r[0]),
            name,
            code=str(r[0]),
            extra={
                "budget_income": r[2],
                "budget_expense": r[3],
                "perc": r[4],
                "cat1": nz(r[5], 64),
                "cat2": nz(r[6], 64),
                "cat3": nz(r[7], 64),
            },
            dry_run=dry_run,
        )
        stats["departments"] += 1

    ibc.execute(
        """
        SELECT ID, NAME, COMPANY, JOBDESCR, WPHONE, HPHONE, CELL, EMAIL,
               ADDRESS1, ADDRESS2, FAX, POBOX, NOTE
        FROM CONTACTLIST
        """
    )
    for r in ibc.fetchall():
        name = s(r[1])
        if not name:
            continue
        upsert_named(
            cur,
            "contacts",
            str(r[0]),
            name,
            code=str(r[0]),
            extra={
                "company": nz(r[2], 255),
                "job_descr": nz(r[3], 255),
                "work_phone": nz(r[4], 64),
                "home_phone": nz(r[5], 64),
                "cell": nz(r[6], 64),
                "email": nz(r[7], 255),
                "address1": nz(r[8], 255),
                "address2": nz(r[9], 255),
                "fax": nz(r[10], 64),
                "po_box": nz(r[11], 64),
                "notes": nz(r[12], 500),
            },
            dry_run=dry_run,
        )
        stats["contacts"] += 1
    return stats


def run_masters(dry_run: bool) -> SliceResult:
    t0 = time.time()
    name = "masters"
    try:
        ib = connect_readonly(timeout=120)
        ibc = ib.cursor()
        cn = atlas_connect()
        cur = cn.cursor()
        log(f"[{name}] IB={RO_USER} currencies/SUB/JOB/MGROUP/CONTACTLIST/YESNO")
        stats: dict[str, Any] = {}
        stats.update(sync_currencies(ibc, cur, dry_run))
        log(f"[{name}] currencies done {stats}")
        stats.update(sync_accounts(ibc, cur, dry_run))
        log(f"[{name}] accounts done inserted={stats.get('accounts_inserted')} updated={stats.get('accounts_updated')}")
        stats.update(sync_voucher_masters(ibc, cur, dry_run))
        log(f"[{name}] voucher masters { {k: stats[k] for k in ('jobs','departments','contacts','scopes') if k in stats} }")
        if not dry_run:
            cn.commit()
        ib.close()
        cur.close()
        cn.close()
        return SliceResult(name=name, ok=True, stats=stats, elapsed_s=time.time() - t0)
    except Exception as e:
        return SliceResult(name=name, ok=False, error=str(e), elapsed_s=time.time() - t0)


# ─── stock ─────────────────────────────────────────────────────────────────


def run_stock(dry_run: bool, include_sites: bool) -> SliceResult:
    t0 = time.time()
    name = "stock"
    try:
        ib = connect_readonly(timeout=120)
        ibc = ib.cursor()
        ibc.execute(
            """
            SELECT ITEM, DESCR1, DESCR2, POSPRICE1, PRICEA, PROFIT, QTY, OFRE, PROFORMAQTY,
                   ORDERQTY, BQTY, VAT, SUNIT, CATEGORY, SUBCAT1, SUBCAT2, SUPPLIER,
                   MINSTOCK, MAXSTOCK, STYPE, MASDAR, PACK, BARCODE1, COSTUS, COSTLC, WHEREIS
            FROM STOCK
            ORDER BY ITEM
            """
        )
        cols = [d[0].upper() for d in ibc.description]
        stock_rows = [dict(zip(cols, r)) for r in ibc.fetchall()]

        site_rows = []
        warehouse_rows = []
        if include_sites:
            # Qty Detailed truth is SITES (not DETSTOCK skeleton)
            ibc.execute("SELECT ITEM, SITE, STTYPE, QTY FROM SITES")
            scols = [d[0].upper() for d in ibc.description]
            site_rows = [dict(zip(scols, r)) for r in ibc.fetchall()]
            # Prefer ALLSTOCK (Minerva Facture / SITE labels). Fall back to Dolphin.
            try:
                ibc.execute("SELECT ID, SITE, PLACE FROM ALLSTOCK")
                wcols = [d[0].upper() for d in ibc.description]
                allstock = [dict(zip(wcols, r)) for r in ibc.fetchall()]
                warehouse_rows = [
                    {
                        "MINERVA_CODE": r.get("ID"),
                        "WAREHOUSE_NAME": r.get("SITE"),
                        "WAREHOUSE_CODE": r.get("PLACE"),
                    }
                    for r in allstock
                ]
                log(f"[stock] warehouse master ALLSTOCK rows={len(warehouse_rows)}")
            except Exception as e:
                log(f"[stock] ALLSTOCK skip, trying Dolphin: {e}")
                try:
                    ibc.execute(
                        "SELECT WAREHOUSE_CODE, WAREHOUSE_NAME, MINERVA_CODE "
                        "FROM DOLPHIN_BISCOF_WAREHOUSES"
                    )
                    wcols = [d[0].upper() for d in ibc.description]
                    warehouse_rows = [dict(zip(wcols, r)) for r in ibc.fetchall()]
                except Exception as e2:
                    log(f"[stock] warehouse master skip: {e2}")
        ib.close()

        cn = atlas_connect()
        cur = cn.cursor()
        cur.execute("SELECT id, item_code, source_item FROM stock_items")
        by_code: dict[str, tuple[str, str | None]] = {}
        for i, code, src in cur.fetchall():
            by_code[str(code)] = (i, src)

        sql = """
          INSERT INTO stock_items (
            id, item_code, description, description2, price, price_a, profit_pct,
            free_qty, reserve_qty, qty, vat_pct, order_qty, b_qty, sales_unit,
            category_code, subcat1, subcat2, supplier_code, supplier_name,
            min_stock, max_stock, stock_type, masdar, pack, barcode,
            cost_us, cost_lc, warehouse, is_active, source_item
          ) VALUES (
            %s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s
          )
          ON DUPLICATE KEY UPDATE
            description=IF(stock_items.source_item IS NULL, stock_items.description, VALUES(description)),
            description2=IF(stock_items.source_item IS NULL, stock_items.description2, VALUES(description2)),
            price=IF(stock_items.source_item IS NULL, stock_items.price, VALUES(price)),
            price_a=IF(stock_items.source_item IS NULL, stock_items.price_a, VALUES(price_a)),
            profit_pct=IF(stock_items.source_item IS NULL, stock_items.profit_pct, VALUES(profit_pct)),
            free_qty=IF(stock_items.source_item IS NULL, stock_items.free_qty, VALUES(free_qty)),
            reserve_qty=IF(stock_items.source_item IS NULL, stock_items.reserve_qty, VALUES(reserve_qty)),
            qty=IF(stock_items.source_item IS NULL, stock_items.qty, VALUES(qty)),
            vat_pct=IF(stock_items.source_item IS NULL, stock_items.vat_pct, VALUES(vat_pct)),
            order_qty=IF(stock_items.source_item IS NULL, stock_items.order_qty, VALUES(order_qty)),
            b_qty=IF(stock_items.source_item IS NULL, stock_items.b_qty, VALUES(b_qty)),
            sales_unit=IF(stock_items.source_item IS NULL, stock_items.sales_unit, VALUES(sales_unit)),
            category_code=IF(stock_items.source_item IS NULL, stock_items.category_code, VALUES(category_code)),
            subcat1=IF(stock_items.source_item IS NULL, stock_items.subcat1, VALUES(subcat1)),
            subcat2=IF(stock_items.source_item IS NULL, stock_items.subcat2, VALUES(subcat2)),
            supplier_code=IF(stock_items.source_item IS NULL, stock_items.supplier_code, VALUES(supplier_code)),
            supplier_name=IF(stock_items.source_item IS NULL, stock_items.supplier_name, VALUES(supplier_name)),
            min_stock=IF(stock_items.source_item IS NULL, stock_items.min_stock, VALUES(min_stock)),
            max_stock=IF(stock_items.source_item IS NULL, stock_items.max_stock, VALUES(max_stock)),
            stock_type=IF(stock_items.source_item IS NULL, stock_items.stock_type, VALUES(stock_type)),
            masdar=IF(stock_items.source_item IS NULL, stock_items.masdar, VALUES(masdar)),
            pack=IF(stock_items.source_item IS NULL, stock_items.pack, VALUES(pack)),
            barcode=IF(stock_items.source_item IS NULL, stock_items.barcode, VALUES(barcode)),
            cost_us=IF(stock_items.source_item IS NULL, stock_items.cost_us, VALUES(cost_us)),
            cost_lc=IF(stock_items.source_item IS NULL, stock_items.cost_lc, VALUES(cost_lc)),
            warehouse=IF(stock_items.source_item IS NULL, stock_items.warehouse, VALUES(warehouse)),
            source_item=IF(stock_items.source_item IS NULL, stock_items.source_item, VALUES(source_item))
        """

        batch = []
        skipped = protected = 0
        for rec in stock_rows:
            code = nz(rec.get("ITEM"), 64)
            if not code or code.lower() in ("item", "code", "article"):
                skipped += 1
                continue
            if code.upper().startswith(("STRESS", "TEST-DUP", "SEED-STOCK")):
                skipped += 1
                continue
            existing = by_code.get(code)
            if existing and existing[1] is None:
                # ATLAS-authored row (no source_item) — never touch
                protected += 1
                continue
            qty = num(rec.get("QTY"), 0.0) or 0.0
            reserve = num(rec.get("PROFORMAQTY"), 0.0) or 0.0
            free = max(0.0, qty - reserve)
            prix = num(rec.get("POSPRICE1"), None)
            if prix is None:
                prix = num(rec.get("PRICEA"), None)
            batch.append(
                (
                    existing[0] if existing else str(uuid.uuid4()),
                    code,
                    nz(rec.get("DESCR1"), 500) or code,
                    nz(rec.get("DESCR2"), 500),
                    prix,
                    num(rec.get("PRICEA"), None),
                    num(rec.get("PROFIT"), None),
                    free,
                    reserve,
                    qty,
                    num(rec.get("VAT"), None),
                    num(rec.get("ORDERQTY"), 0.0) or 0.0,
                    num(rec.get("BQTY"), 0.0) or 0.0,
                    nz(rec.get("SUNIT"), 64),
                    nz(rec.get("CATEGORY"), 64),
                    nz(rec.get("SUBCAT1"), 64),
                    nz(rec.get("SUBCAT2"), 64),
                    nz(rec.get("SUPPLIER"), 64),
                    nz(rec.get("SUPPLIER"), 255),
                    num(rec.get("MINSTOCK"), None),
                    num(rec.get("MAXSTOCK"), None),
                    nz(str(rec.get("STYPE")) if rec.get("STYPE") is not None else None, 32),
                    nz(rec.get("MASDAR"), 64),
                    num(rec.get("PACK"), None),
                    nz(rec.get("BARCODE1"), 64),
                    num(rec.get("COSTUS"), None),
                    num(rec.get("COSTLC"), None),
                    nz(rec.get("WHEREIS"), 64),
                    True,
                    code,
                )
            )

        sites_upserted = 0
        if not dry_run and batch:
            for i in range(0, len(batch), BATCH):
                cur.executemany(sql, batch[i : i + BATCH])
                log(f"[stock] upserted items {min(i + BATCH, len(batch))}/{len(batch)}")
            cn.commit()

        sites_master = 0
        if include_sites and not dry_run:
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS stock_sites (
                  site_code VARCHAR(64) NOT NULL PRIMARY KEY,
                  site_name VARCHAR(120) NOT NULL,
                  warehouse_code VARCHAR(32) NULL,
                  source VARCHAR(32) NULL,
                  is_active BOOLEAN NOT NULL DEFAULT TRUE,
                  sort_order INT NOT NULL DEFAULT 0,
                  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                  UNIQUE KEY uq_stock_sites_name (site_name),
                  INDEX idx_stock_sites_active_sort (is_active, sort_order, site_name)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
                """
            )
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS stock_item_sites (
                  id VARCHAR(36) PRIMARY KEY,
                  item_code VARCHAR(64) NOT NULL,
                  site_code VARCHAR(64) NOT NULL,
                  sub_item VARCHAR(64) NOT NULL DEFAULT '-',
                  qty DECIMAL(18, 4) NOT NULL DEFAULT 0,
                  min_qty DECIMAL(18, 4) NULL,
                  max_qty DECIMAL(18, 4) NULL,
                  note VARCHAR(500) NULL,
                  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                  UNIQUE KEY uq_sis_item_site (item_code, site_code),
                  INDEX idx_sis_site (site_code),
                  INDEX idx_sis_item (item_code)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
                """
            )
            cur.execute(
                """
                SELECT COUNT(*) FROM information_schema.COLUMNS
                WHERE TABLE_SCHEMA = DATABASE()
                  AND TABLE_NAME = 'stock_item_sites'
                  AND COLUMN_NAME = 'sub_item'
                """
            )
            if cur.fetchone()[0] == 0:
                cur.execute(
                    "ALTER TABLE stock_item_sites "
                    "ADD COLUMN sub_item VARCHAR(64) NOT NULL DEFAULT '-' AFTER site_code"
                )

            for i, w in enumerate(warehouse_rows):
                scode = s(w.get("MINERVA_CODE"))
                sname = s(w.get("WAREHOUSE_NAME"))
                wcode = s(w.get("WAREHOUSE_CODE")) or None
                if not scode or not sname:
                    continue
                name = sname
                cur.execute(
                    "SELECT site_code FROM stock_sites WHERE site_name=%s AND site_code<>%s",
                    (name, scode),
                )
                if cur.fetchone():
                    name = f"{sname} ({scode})"
                # Live schema uses id PK (site_code UNIQUE). Prefer ALLSTOCK source label.
                cur.execute(
                    """
                    INSERT INTO stock_sites
                      (id, site_code, site_name, warehouse_code, source, is_active, sort_order)
                    VALUES (%s,%s,%s,%s,'minerva-allstock',1,%s)
                    ON DUPLICATE KEY UPDATE
                      site_name=VALUES(site_name),
                      warehouse_code=VALUES(warehouse_code),
                      source=VALUES(source),
                      sort_order=VALUES(sort_order)
                    """,
                    (str(uuid.uuid4()), scode, name, wcode, (i + 1) * 10),
                )
                sites_master += 1

            cur.execute("SELECT item_code FROM stock_items WHERE source_item IS NOT NULL")
            minerva_items = {r[0] for r in cur.fetchall()}
            imported_keys: set[tuple[str, str]] = set()
            for r in site_rows:
                item = s(r.get("ITEM"))
                site = s(r.get("SITE"))
                if not item or not site:
                    continue
                imported_keys.add((item, site))
                qty = float(r["QTY"]) if r.get("QTY") is not None else 0.0
                sub = s(r.get("STTYPE")) or "-"
                cur.execute(
                    "SELECT id FROM stock_item_sites WHERE item_code=%s AND site_code=%s LIMIT 1",
                    (item, site),
                )
                existing = cur.fetchone()
                if existing:
                    cur.execute(
                        """
                        UPDATE stock_item_sites
                        SET sub_item=%s, qty=%s, note='minerva SITES'
                        WHERE id=%s
                        """,
                        (sub, qty, existing[0]),
                    )
                else:
                    cur.execute(
                        """
                        INSERT INTO stock_item_sites
                          (id, item_code, site_code, sub_item, qty, note)
                        VALUES (%s,%s,%s,%s,%s,'minerva SITES')
                        """,
                        (str(uuid.uuid4()), item, site, sub, qty),
                    )
                sites_upserted += 1
                if sites_upserted % 2000 == 0:
                    cn.commit()
                    log(f"[stock] SITES …{sites_upserted}")
            # Drop ATLAS-only leftovers on Minerva items so Qty Detailed matches
            cur.execute("SELECT id, item_code, site_code FROM stock_item_sites")
            removed = 0
            for sid, item, site in cur.fetchall():
                if item not in minerva_items:
                    continue
                if (item, site) in imported_keys:
                    continue
                cur.execute("DELETE FROM stock_item_sites WHERE id=%s", (sid,))
                removed += 1
            cn.commit()
            log(f"[stock] removed leftover site rows={removed}")

        cur.close()
        cn.close()
        return SliceResult(
            name=name,
            ok=True,
            stats={
                "items_upserted": len(batch),
                "skipped": skipped,
                "protected_atlas_native": protected,
                "sites_upserted": sites_upserted,
                "sites_master": sites_master,
                "dry_run": dry_run,
            },
            elapsed_s=time.time() - t0,
        )
    except Exception as e:
        return SliceResult(name=name, ok=False, error=str(e), elapsed_s=time.time() - t0)


# ─── stock_moves (STMOVE history) ───────────────────────────────────────────


def run_stock_moves(
    dry_run: bool,
    since_id: int | None,
    delta: bool,
    limit: int | None,
) -> SliceResult:
    """Import Minerva STMOVE → stock_movements (+ stock INVOICE headers)."""
    t0 = time.time()
    name = "stock_moves"
    try:
        from _import_minerva_stmove import import_stmove

        if dry_run:
            ib = connect_readonly(timeout=60)
            ibc = ib.cursor()
            ibc.execute("SELECT MAX(ID2), COUNT(*) FROM STMOVE")
            mx, cnt = ibc.fetchone()
            ib.close()
            cn = atlas_connect()
            cur = cn.cursor()
            cur.execute(
                "SELECT COUNT(*), COALESCE(MAX(CAST(source_item_id AS UNSIGNED)),0) "
                "FROM stock_movements WHERE source_item_id REGEXP '^[0-9]+$'"
            )
            atlas_n, atlas_mx = cur.fetchone()
            cur.close()
            cn.close()
            return SliceResult(
                name=name,
                ok=True,
                stats={
                    "dry_run": True,
                    "ib_stmove": int(cnt or 0),
                    "ib_max_id2": int(mx or 0),
                    "atlas_sourced": int(atlas_n or 0),
                    "atlas_max_source": int(atlas_mx or 0),
                },
                elapsed_s=time.time() - t0,
            )

        # Prefer bulk path for full catch-up; delta/limit use row importer
        use_bulk = since_id is None and not delta and limit is None
        if use_bulk:
            from _import_minerva_stmove_bulk import main as bulk_main

            code = bulk_main([])
            if code != 0:
                return SliceResult(
                    name=name,
                    ok=False,
                    error=f"bulk exit {code}",
                    elapsed_s=time.time() - t0,
                )
            cn = atlas_connect()
            cur = cn.cursor()
            cur.execute("SELECT COUNT(*) FROM stock_movements")
            total = cur.fetchone()[0]
            cur.execute(
                "SELECT COUNT(*) FROM stock_movements WHERE source_item_id IS NOT NULL"
            )
            sourced = cur.fetchone()[0]
            cur.close()
            cn.close()
            return SliceResult(
                name=name,
                ok=True,
                stats={"mode": "bulk", "movements_total": total, "sourced": sourced},
                elapsed_s=time.time() - t0,
            )

        stats = import_stmove(
            dry_run=False,
            delta=delta,
            since_id=since_id,
            limit=limit,
            skip_docs=False,
        )
        return SliceResult(name=name, ok=True, stats=stats, elapsed_s=time.time() - t0)
    except Exception as e:
        return SliceResult(name=name, ok=False, error=str(e), elapsed_s=time.time() - t0)


# ─── movements ─────────────────────────────────────────────────────────────


def resolve_movements_watermark(cur, since_id: int | None, state: dict[str, Any]) -> int:
    if since_id is not None:
        return int(since_id)
    if state.get("saccount_id") is not None:
        return int(state["saccount_id"])
    cur.execute("SELECT COALESCE(MAX(id),0) FROM account_movements")
    return int(cur.fetchone()[0])


def run_movements(dry_run: bool, since_id: int | None, state: dict[str, Any], limit: int | None) -> SliceResult:
    t0 = time.time()
    name = "movements"
    try:
        cn = atlas_connect()
        cur = cn.cursor()
        wm = resolve_movements_watermark(cur, since_id, state)
        log(f"[{name}] watermark since_id={wm}")

        cur.execute("SELECT id, code FROM accounts")
        accounts = {str(code): i for i, code in cur.fetchall()}
        cur.execute("SELECT id, code, source_code FROM currencies")
        by_code: dict[str, tuple[Any, str]] = {}
        by_source: dict[str, tuple[Any, str]] = {}
        for i, code, source in cur.fetchall():
            by_code[str(code).upper()] = (i, str(code).upper())
            if source:
                by_source[str(source).upper()] = (i, str(code).upper())

        ib = connect_readonly(timeout=180)
        ibc = ib.cursor()
        # Map CURRID → ISO via live CURR
        ibc.execute("SELECT CURRID, CURRNAME FROM CURR")
        curr_by_id: dict[str, tuple[Any, str]] = {}
        for cid, cname in ibc.fetchall():
            src = s(cname).upper()
            iso = CURR_SOURCE_TO_ISO.get(src, src)
            hit = by_code.get(iso) or by_source.get(src)
            if hit and s(cid):
                curr_by_id[s(cid)] = hit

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

        batch: list[tuple] = []
        upserted = skipped = 0
        missing: set[str] = set()
        max_seen = wm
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
                max_seen = max(max_seen, line_id)
                entry = parse_date(row.get("ADATE"))
                if not entry:
                    skipped += 1
                    continue
                try:
                    atype = int(row.get("ATYPE")) if row.get("ATYPE") is not None else None
                except Exception:
                    atype = None
                curr = curr_by_id.get(s(row.get("CURRID")))
                aid = accounts.get(sid)
                if aid is None:
                    missing.add(sid)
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
                )
                if limit and upserted + len(batch) >= limit:
                    break
            if dry_run:
                upserted += len(batch)
                log(f"[{name}] dry-run would upsert {upserted}")
                batch.clear()
            elif batch:
                cur.executemany(MOVEMENT_UPSERT_SQL, batch)
                cn.commit()
                upserted += len(batch)
                log(f"[{name}] upserted {upserted} (max_id={max_seen})")
                batch.clear()
            if limit and upserted >= limit:
                break

        created = 0
        if missing and not dry_run:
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

        cur.execute(
            "SELECT COUNT(*), MAX(id), MAX(journal_id) FROM account_movements"
        )
        cnt, max_id, max_jid = cur.fetchone()
        ib.close()
        cur.close()
        cn.close()

        new_wm = int(max_seen)
        if not dry_run and upserted > 0:
            state["saccount_id"] = new_wm
            state["saccount_journal_id"] = int(max_jid or 0)
            save_state(state)

        return SliceResult(
            name=name,
            ok=True,
            stats={
                "watermark": wm,
                "upserted": upserted,
                "skipped": skipped,
                "created_accounts": created,
                "missing_sids": len(missing),
                "table_count": cnt,
                "max_id": max_id,
                "max_jid": max_jid,
                "new_watermark": new_wm,
                "dry_run": dry_run,
            },
            elapsed_s=time.time() - t0,
        )
    except Exception as e:
        return SliceResult(name=name, ok=False, error=str(e), elapsed_s=time.time() - t0)


# ─── docs (full INVOICE / ITEMS / voucher / journal upsert) ───────────────


def _chunked(items: list[str], size: int):
    for i in range(0, len(items), size):
        yield items[i : i + size]


def _ib_in(ids: list[str]) -> str:
    return ",".join("'" + x.replace("'", "''") + "'" for x in ids)


def load_currency_maps(ibc, cur) -> dict[str, tuple[Any, str]]:
    cur.execute("SELECT id, code, source_code FROM currencies")
    by_code: dict[str, tuple[Any, str]] = {}
    by_source: dict[str, tuple[Any, str]] = {}
    for i, code, source in cur.fetchall():
        by_code[str(code).upper()] = (i, str(code).upper())
        if source:
            by_source[str(source).upper()] = (i, str(code).upper())
    ibc.execute("SELECT CURRID, CURRNAME FROM CURR")
    curr_by_id: dict[str, tuple[Any, str]] = {}
    for cid, cname in ibc.fetchall():
        src = s(cname).upper()
        iso = CURR_SOURCE_TO_ISO.get(src, src)
        hit = by_code.get(iso) or by_source.get(src)
        if hit and s(cid):
            curr_by_id[s(cid)] = hit
    return curr_by_id


def load_invoice_name_maps(ibc) -> tuple[dict[str, str], dict[str, str], dict[str, str]]:
    jobs: dict[str, str] = {}
    contacts: dict[str, str] = {}
    prices: dict[str, str] = {}
    try:
        ibc.execute("SELECT ID, JOB FROM JOB")
        for i, name in ibc.fetchall():
            if s(i) and s(name):
                jobs[s(i)] = s(name)
    except Exception:
        pass
    try:
        ibc.execute("SELECT ID, NAME FROM CONTACTLIST")
        for i, name in ibc.fetchall():
            if s(i) and s(name):
                contacts[s(i)] = s(name)
    except Exception:
        pass
    try:
        ibc.execute("SELECT ID, ENNAME, FRNAME FROM PRICETYPE")
        for i, en, fr in ibc.fetchall():
            label = s(en) or s(fr)
            if s(i) and label:
                prices[s(i)] = label
    except Exception:
        pass
    return jobs, contacts, prices


def fetch_invoices_by_id(ibc, ids: list[str] | None = None) -> dict[str, dict[str, Any]]:
    """Load Minerva INVOICE rows. ids=None scans FTYPE 1–4."""
    out: dict[str, dict[str, Any]] = {}
    sql_cols = """
        SELECT ID, REF, AUTONO, FDATE, FIDATE, CURRID, CURRVAL, CURRVALLC,
               JOB, CONTACT, PRICETYPE, SID, SITE, SSID, VATSID, NOTE, EXTRANOTE,
               SUBTOTAL, DISCOUNT, VAT, OTHER, NET, ORDERNO, NAME, ADDRESS, TEL,
               YESNO, FTYPE
        FROM INVOICE
    """
    if ids is None:
        ibc.execute(sql_cols + " WHERE FTYPE IN (1,2,3,4)")
        cols = [d[0].upper() for d in ibc.description]
        while True:
            batch = ibc.fetchmany(BATCH)
            if not batch:
                break
            for r in batch:
                row = dict(zip(cols, r))
                mid = s(row.get("ID"))
                if mid:
                    out[mid] = row
        return out
    for part in _chunked(ids, 40):
        ibc.execute(sql_cols + f" WHERE ID IN ({_ib_in(part)})")
        cols = [d[0].upper() for d in ibc.description]
        for r in ibc.fetchall():
            row = dict(zip(cols, r))
            mid = s(row.get("ID"))
            if mid:
                out[mid] = row
    return out


def fetch_items_for_mids(ibc, mids: list[str]) -> dict[str, list[dict[str, Any]]]:
    out: dict[str, list[dict[str, Any]]] = {m: [] for m in mids}
    if not mids:
        return out
    sql = """
        SELECT ID, MID, ITEM, QTY, FRAC, PACK, ALLQTY, PRICE, DISCOUNT, VAT,
               TOTAL, EXTRANOTE, SITE
        FROM ITEMS
        WHERE MID IN ({ids})
    """
    for part in _chunked(mids, 40):
        ibc.execute(sql.format(ids=_ib_in(part)))
        cols = [d[0].upper() for d in ibc.description]
        for r in ibc.fetchall():
            row = dict(zip(cols, r))
            mid = s(row.get("MID"))
            if mid in out:
                out[mid].append(row)
    return out


def amounts_from_invoice_or_lines(inv: dict[str, Any] | None, lines: list[dict[str, Any]]) -> tuple[float, float, float, float, float]:
    if inv is not None:
        subtotal = float(dec(inv.get("SUBTOTAL")))
        vat_amt = float(dec(inv.get("VAT")))
        discount = float(dec(inv.get("DISCOUNT")))
        tax_amt = float(dec(inv.get("OTHER")))
        net = float(dec(inv.get("NET")))
        if net or subtotal or vat_amt:
            return subtotal, vat_amt, discount, tax_amt, net if net else (subtotal + vat_amt)
    subtotal = Decimal("0")
    vat_amt = Decimal("0")
    discount = Decimal("0")
    for ln in lines:
        line_total = dec(ln.get("TOTAL"))
        subtotal += line_total
        vat_amt += line_total * dec(ln.get("VAT")) / Decimal("100")
        discount += dec(ln.get("DISCOUNT"))
    net = subtotal + vat_amt
    return float(subtotal), float(vat_amt), float(discount), 0.0, float(net)


def pick_trade_accounts(
    family: str,
    inv: dict[str, Any] | None,
    journal_lines: list[tuple[str, float, float]],
    accounts: dict[str, Any],
) -> tuple[str | None, str | None, str | None]:
    """Return (party_sid, inv_sid, vat_sid). Prefer INVOICE.SID / SSID / VATSID."""
    party = inv_sid = vat_sid = None
    if inv:
        party = s(inv.get("SID")) or None
        inv_sid = s(inv.get("SSID")) or None
        vat_sid = s(inv.get("VATSID")) or None
    if not party or party not in accounts or (inv_sid and inv_sid == party):
        inv_guess = vat_guess = party_guess = None
        for sid, debit, credit in journal_lines:
            if not sid:
                continue
            if sid.startswith("442") and vat_guess is None:
                vat_guess = sid
            elif family == "sales" and sid.startswith("7") and inv_guess is None:
                inv_guess = sid
            elif family == "purchase" and sid.startswith("6") and inv_guess is None:
                inv_guess = sid
            elif sid.startswith("4") and party_guess is None:
                party_guess = sid
        party = party_guess or party
        inv_sid = inv_sid or inv_guess
        vat_sid = vat_sid or vat_guess
    if party and party not in accounts:
        party = None
    return party, inv_sid, vat_sid


def line_description(cur, item_code: str, cache: dict[str, str | None]) -> str | None:
    if item_code in cache:
        return cache[item_code]
    cur.execute("SELECT description FROM stock_items WHERE item_code=%s LIMIT 1", (item_code,))
    row = cur.fetchone()
    desc = nz(row[0], 500) if row else None
    cache[item_code] = desc
    return desc


def insert_trade_lines(cur, family: str, atlas_id: str, lines: list[dict[str, Any]], desc_cache: dict[str, str | None]) -> int:
    table = "sales_order_lines" if family == "sales" else "purchase_order_lines"
    fk = "sales_order_id" if family == "sales" else "purchase_order_id"
    cur.execute(f"DELETE FROM {table} WHERE {fk}=%s", (atlas_id,))
    n = 0
    for i, ln in enumerate(lines, start=1):
        item = s(ln.get("ITEM"))
        if not item or item.lower() in ("item", "code", "article"):
            continue
        qty = float(dec(ln.get("QTY")))
        frac = float(dec(ln.get("FRAC")))
        pack = float(dec(ln.get("PACK"), "1")) or 1.0
        price = float(dec(ln.get("PRICE")))
        disc = float(dec(ln.get("DISCOUNT")))
        vatpct = float(dec(ln.get("VAT")))
        total_qty = float(dec(ln.get("ALLQTY"))) if ln.get("ALLQTY") not in (None, "") else qty * pack + frac
        line_total = float(dec(ln.get("TOTAL"))) if ln.get("TOTAL") not in (None, "") else total_qty * price
        desc = nz(ln.get("EXTRANOTE"), 500) or line_description(cur, item, desc_cache)
        n += 1
        if family == "sales":
            cur.execute(
                """
                INSERT INTO sales_order_lines (
                  id, sales_order_id, line_no, item_code, description, qty, frac, pack, price,
                  discount_pct, discount2_pct, total_qty, vat_pct, line_total, warehouse,
                  sort_order, source_id
                ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,0,%s,%s,%s,%s,%s,%s)
                """,
                (
                    str(uuid.uuid4()),
                    atlas_id,
                    n,
                    item[:64],
                    desc,
                    qty,
                    frac,
                    pack,
                    price,
                    disc,
                    total_qty,
                    vatpct,
                    line_total,
                    nz(ln.get("SITE"), 64),
                    n,
                    nz(ln.get("ID"), 64),
                ),
            )
        else:
            cur.execute(
                """
                INSERT INTO purchase_order_lines (
                  id, purchase_order_id, line_no, item_code, description, qty, frac, pack, price,
                  discount_pct, total_qty, vat_pct, line_total, warehouse, sort_order, source_id
                ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                """,
                (
                    str(uuid.uuid4()),
                    atlas_id,
                    n,
                    item[:64],
                    desc,
                    qty,
                    frac,
                    pack,
                    price,
                    disc,
                    total_qty,
                    vatpct,
                    line_total,
                    nz(ln.get("SITE"), 64),
                    n,
                    nz(ln.get("ID"), 64),
                ),
            )
    return n


def pick_voucher_party_cash(
    journal_lines: list[tuple[str, float, float]],
) -> tuple[str | None, str | None, float]:
    party = cash = None
    amount = 0.0
    for sid, debit, credit in journal_lines:
        amt = debit if debit > 0 else credit
        if amt > amount:
            amount = amt
        if not sid:
            continue
        if sid.startswith("5") and cash is None:
            cash = sid
        elif party is None and not sid.startswith("5"):
            party = sid
    if party is None:
        for sid, _, _ in journal_lines:
            if sid:
                party = sid
                break
    if cash is None:
        for sid, _, _ in journal_lines:
            if sid and sid != party:
                cash = sid
                break
    return party, cash, amount


def enrich_voucher_from_movements(cur, accounts: dict[str, Any], atlas_id: str, trans_no: str, dry_run: bool) -> bool:
    cur.execute(
        """
        SELECT account_code, debit, credit, currency_id, exchange_rate, exchange_rate2
        FROM account_movements WHERE trans_no=%s ORDER BY id
        """,
        (trans_no,),
    )
    rows = cur.fetchall()
    if not rows:
        return False
    lines = [(s(code), float(debit or 0), float(credit or 0)) for code, debit, credit, *_ in rows]
    party, cash, amount = pick_voucher_party_cash(lines)
    if not party or party not in accounts:
        return False
    curr_id = rows[0][3]
    rate = rows[0][4]
    rate2 = rows[0][5]
    if dry_run:
        return True
    cur.execute(
        """
        UPDATE vouchers SET
          party_account_id=%s, party_code=%s,
          cash_account_id=COALESCE(%s, cash_account_id),
          amount=IF(amount=0, %s, amount),
          currency_id=COALESCE(currency_id, %s),
          curr_rate=COALESCE(curr_rate, %s),
          rate2=COALESCE(rate2, %s)
        WHERE id=%s AND source_id IS NOT NULL
        """,
        (
            accounts[party],
            party[:32],
            accounts.get(cash) if cash else None,
            amount,
            curr_id,
            rate,
            rate2,
            atlas_id,
        ),
    )
    return True


def enrich_journal_lines_from_movements(cur, accounts: dict[str, Any], atlas_id: str, journal_id: int, dry_run: bool) -> int:
    cur.execute(
        """
        SELECT account_id, account_code, debit, credit, note
        FROM account_movements WHERE journal_id=%s ORDER BY id
        """,
        (journal_id,),
    )
    rows = cur.fetchall()
    if not rows:
        return 0
    if dry_run:
        return len(rows)
    cur.execute("DELETE FROM gl_journal_lines WHERE journal_id=%s", (atlas_id,))
    n = 0
    for aid, acode, debit, credit, note in rows:
        code = s(acode)
        acc_id = aid or accounts.get(code)
        if not acc_id or not code:
            continue
        n += 1
        cur.execute(
            """
            INSERT INTO gl_journal_lines
              (id, journal_id, line_no, account_id, account_code, debit, credit, note)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s)
            """,
            (str(uuid.uuid4()), atlas_id, n, acc_id, code[:32], float(debit or 0), float(credit or 0), nz(note, 500)),
        )
    return n


def movement_lines_for_trans(cur, trans_no: str) -> list[tuple[str, float, float]]:
    cur.execute(
        "SELECT account_code, debit, credit FROM account_movements WHERE trans_no=%s ORDER BY id",
        (trans_no,),
    )
    return [(s(code), float(debit or 0), float(credit or 0)) for code, debit, credit in cur.fetchall()]


def named_or_id(maps: dict[str, str], raw: Any, maxlen: int) -> str | None:
    key = s(raw)
    if not key:
        return None
    return (maps.get(key) or key)[:maxlen]


def trade_header_fields(
    inv: dict[str, Any] | None,
    lines: list[dict[str, Any]],
    accounts: dict[str, Any],
    curr_by_id: dict[str, tuple[Any, str]],
    jobs: dict[str, str],
    contacts: dict[str, str],
    prices: dict[str, str],
    family: str,
    journal_lines: list[tuple[str, float, float]],
    fallback_date: str | None,
    fallback_note: str | None,
) -> dict[str, Any] | None:
    party, inv_sid, vat_sid = pick_trade_accounts(family, inv, journal_lines, accounts)
    if not party or party not in accounts:
        return None
    subtotal, vat_amt, discount, tax_amt, net = amounts_from_invoice_or_lines(inv, lines)
    curr_id = rate = rate2 = None
    if inv:
        hit = curr_by_id.get(s(inv.get("CURRID")))
        if hit:
            curr_id = hit[0]
        rate = float(dec(inv.get("CURRVAL"))) if inv.get("CURRVAL") not in (None, "") else None
        rate2 = float(dec(inv.get("CURRVALLC"))) if inv.get("CURRVALLC") not in (None, "") else None
    order_date = parse_date(inv.get("FDATE")) if inv else fallback_date
    due_date = parse_date(inv.get("FIDATE")) if inv else order_date
    site = None
    if inv:
        site = nz(inv.get("SITE"), 64)
    if not site and lines:
        site = nz(lines[0].get("SITE"), 64)
    return {
        "party": party,
        "party_id": accounts[party],
        "inv_id": accounts.get(inv_sid) if inv_sid else None,
        "vat_id": accounts.get(vat_sid) if vat_sid else None,
        "currency_id": curr_id,
        "rate": rate,
        "rate2": rate2,
        "job": named_or_id(jobs, inv.get("JOB"), 64) if inv else None,
        "contact": named_or_id(contacts, inv.get("CONTACT"), 255) if inv else None,
        "address": nz(inv.get("ADDRESS"), 500) if inv else None,
        "phone": nz(inv.get("TEL"), 50) if inv else None,
        "warehouse": site,
        "price_category": named_or_id(prices, inv.get("PRICETYPE"), 64) if inv else None,
        "ship_name": nz(inv.get("NAME"), 255) if inv else None,
        "transaction_type": nz(inv.get("YESNO"), 64) if inv else None,
        "order_no": nz(inv.get("ORDERNO"), 64) if inv else None,
        "ref_no": nz(inv.get("REF"), 64) if inv else None,
        "order_date": order_date or fallback_date,
        "due_date": due_date or order_date or fallback_date,
        "note": nz(inv.get("NOTE"), 2000) if inv else fallback_note,
        "extra_note": nz(inv.get("EXTRANOTE"), 2000) if inv else None,
        "subtotal": subtotal,
        "vat_amt": vat_amt,
        "discount_amt": discount,
        "tax_amt": tax_amt,
        "net_amt": net,
    }


def upsert_trade_doc(
    cur,
    *,
    family: str,
    doc_type: str,
    tn: str,
    atype: int,
    jid: int,
    user: str | None,
    fields: dict[str, Any],
    existing_id: str | None,
    dry_run: bool,
) -> str | None:
    if dry_run:
        return existing_id or "dry-run"
    if existing_id:
        if family == "sales":
            cur.execute(
                """
                UPDATE sales_orders SET
                  customer_account_id=%s, customer_code=%s,
                  currency_id=COALESCE(%s, currency_id),
                  curr_rate=COALESCE(%s, curr_rate),
                  rate2=COALESCE(%s, rate2),
                  job=COALESCE(%s, job), contact=COALESCE(%s, contact),
                  address=COALESCE(%s, address), phone=COALESCE(%s, phone),
                  warehouse=COALESCE(%s, warehouse),
                  price_category=COALESCE(%s, price_category),
                  ship_name=COALESCE(%s, ship_name),
                  inv_account_id=%s, vat_account_id=%s,
                  transaction_type=COALESCE(%s, transaction_type),
                  order_no=COALESCE(%s, order_no),
                  ref_no=COALESCE(%s, ref_no),
                  order_date=COALESCE(%s, order_date),
                  due_date=COALESCE(%s, due_date),
                  note=COALESCE(%s, note),
                  extra_note=COALESCE(%s, extra_note),
                  subtotal=%s, vat_amt=%s, discount_amt=%s, tax_amt=%s, net_amt=%s,
                  posted_journal_id=COALESCE(%s, posted_journal_id),
                  posted_by=COALESCE(%s, posted_by)
                WHERE id=%s AND source_id IS NOT NULL
                """,
                (
                    fields["party_id"],
                    fields["party"][:32],
                    fields["currency_id"],
                    fields["rate"],
                    fields["rate2"],
                    fields["job"],
                    fields["contact"],
                    fields["address"],
                    fields["phone"],
                    fields["warehouse"],
                    fields["price_category"],
                    fields["ship_name"],
                    fields["inv_id"],
                    fields["vat_id"],
                    fields["transaction_type"],
                    fields["order_no"],
                    fields["ref_no"],
                    fields["order_date"],
                    fields["due_date"],
                    fields["note"],
                    fields["extra_note"],
                    fields["subtotal"],
                    fields["vat_amt"],
                    fields["discount_amt"],
                    fields["tax_amt"],
                    fields["net_amt"],
                    jid or None,
                    user,
                    existing_id,
                ),
            )
        else:
            cur.execute(
                """
                UPDATE purchase_orders SET
                  supplier_account_id=%s, supplier_code=%s,
                  currency_id=COALESCE(%s, currency_id),
                  curr_rate=COALESCE(%s, curr_rate),
                  warehouse=COALESCE(%s, warehouse),
                  inv_account_id=%s, vat_account_id=%s,
                  ref_no=COALESCE(%s, ref_no),
                  order_date=COALESCE(%s, order_date),
                  due_date=COALESCE(%s, due_date),
                  note=COALESCE(%s, note),
                  subtotal=%s, vat_amt=%s, discount_amt=%s, tax_amt=%s, net_amt=%s,
                  posted_journal_id=COALESCE(%s, posted_journal_id),
                  posted_by=COALESCE(%s, posted_by)
                WHERE id=%s AND source_id IS NOT NULL
                """,
                (
                    fields["party_id"],
                    fields["party"][:32],
                    fields["currency_id"],
                    fields["rate"],
                    fields["warehouse"],
                    fields["inv_id"],
                    fields["vat_id"],
                    fields["ref_no"],
                    fields["order_date"],
                    fields["due_date"],
                    fields["note"],
                    fields["subtotal"],
                    fields["vat_amt"],
                    fields["discount_amt"],
                    fields["tax_amt"],
                    fields["net_amt"],
                    jid or None,
                    user,
                    existing_id,
                ),
            )
        return existing_id

    atlas_id = str(uuid.uuid4())
    if not fields["order_date"]:
        return None
    if family == "sales":
        cur.execute(
            """
            INSERT INTO sales_orders (
              id, doc_type, status, doc_no, ref_no, order_date, due_date,
              customer_account_id, customer_code, currency_id, curr_rate, rate2,
              job, contact, address, phone, warehouse, price_category, ship_name,
              inv_account_id, vat_account_id, transaction_type, order_no, note, extra_note,
              subtotal, vat_amt, discount_amt, tax_amt, net_amt,
              source_id, source_ftype, posted_journal_id, posted_by, created_by
            ) VALUES (%s,%s,'posted',%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'minerva-sync')
            """,
            (
                atlas_id,
                doc_type,
                tn[:32],
                fields["ref_no"],
                fields["order_date"],
                fields["due_date"],
                fields["party_id"],
                fields["party"][:32],
                fields["currency_id"],
                fields["rate"],
                fields["rate2"],
                fields["job"],
                fields["contact"],
                fields["address"],
                fields["phone"],
                fields["warehouse"],
                fields["price_category"],
                fields["ship_name"],
                fields["inv_id"],
                fields["vat_id"],
                fields["transaction_type"],
                fields["order_no"],
                fields["note"],
                fields["extra_note"],
                fields["subtotal"],
                fields["vat_amt"],
                fields["discount_amt"],
                fields["tax_amt"],
                fields["net_amt"],
                tn,
                atype,
                jid or None,
                user,
            ),
        )
    else:
        cur.execute(
            """
            INSERT INTO purchase_orders (
              id, doc_type, status, doc_no, ref_no, order_date, due_date,
              supplier_account_id, supplier_code, currency_id, curr_rate,
              inv_account_id, vat_account_id, warehouse, note,
              subtotal, vat_amt, discount_amt, tax_amt, net_amt,
              source_id, source_ftype, posted_journal_id, posted_by, created_by
            ) VALUES (%s,%s,'posted',%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'minerva-sync')
            """,
            (
                atlas_id,
                doc_type,
                tn[:32],
                fields["ref_no"],
                fields["order_date"],
                fields["due_date"],
                fields["party_id"],
                fields["party"][:32],
                fields["currency_id"],
                fields["rate"],
                fields["inv_id"],
                fields["vat_id"],
                fields["warehouse"],
                fields["note"],
                fields["subtotal"],
                fields["vat_amt"],
                fields["discount_amt"],
                fields["tax_amt"],
                fields["net_amt"],
                tn,
                atype,
                jid or None,
                user,
            ),
        )
    return atlas_id


def run_docs(dry_run: bool, since_id: int | None, state: dict[str, Any], limit: int | None) -> SliceResult:
    """Upsert full trade/voucher/journal docs for new TRANSNOs and enrich stubs.

    Trade docs take party from INVOICE.SID, Inv Account from INVOICE.SSID,
    Vat Acc from INVOICE.VATSID, plus currency/rate/warehouse/party fields and
    ITEMS lines. Existing imported rows are updated, not skipped. Never touches
    ATLAS docs with NULL source_id.
    """
    t0 = time.time()
    name = "docs"
    ib = None
    cn = None
    try:
        cn = atlas_connect()
        cur = cn.cursor()
        wm = resolve_movements_watermark(cur, since_id, state)
        log(f"[{name}] watermark since_id={wm} (full INVOICE + ITEMS; enrich stubs)")

        cur.execute("SELECT id, code FROM accounts")
        accounts = {str(code): i for i, code in cur.fetchall()}

        existing_trade: dict[str, dict[str, Any]] = {"sales": {}, "purchase": {}}
        cur.execute(
            """
            SELECT so.id, so.source_id, so.doc_type, so.customer_code, so.inv_account_id,
                   so.vat_account_id, so.net_amt, COUNT(l.id)
            FROM sales_orders so
            LEFT JOIN sales_order_lines l ON l.sales_order_id = so.id
            WHERE so.source_id IS NOT NULL
            GROUP BY so.id
            """
        )
        for atlas_id, src, doc_type, party, inv_id, vat_id, net, line_n in cur.fetchall():
            existing_trade["sales"][str(src)] = {
                "id": atlas_id,
                "doc_type": doc_type,
                "party": s(party),
                "inv_id": inv_id,
                "vat_id": vat_id,
                "net": float(net or 0),
                "lines": int(line_n or 0),
            }
        cur.execute(
            """
            SELECT po.id, po.source_id, po.doc_type, po.supplier_code, po.inv_account_id,
                   po.vat_account_id, po.net_amt, COUNT(l.id)
            FROM purchase_orders po
            LEFT JOIN purchase_order_lines l ON l.purchase_order_id = po.id
            WHERE po.source_id IS NOT NULL
            GROUP BY po.id
            """
        )
        for atlas_id, src, doc_type, party, inv_id, vat_id, net, line_n in cur.fetchall():
            existing_trade["purchase"][str(src)] = {
                "id": atlas_id,
                "doc_type": doc_type,
                "party": s(party),
                "inv_id": inv_id,
                "vat_id": vat_id,
                "net": float(net or 0),
                "lines": int(line_n or 0),
            }

        existing_vouchers: dict[str, dict[str, Any]] = {}
        cur.execute(
            """
            SELECT id, source_id, amount, cash_account_id, party_code
            FROM vouchers WHERE source_id IS NOT NULL
            """
        )
        for atlas_id, src, amount, cash_id, party in cur.fetchall():
            existing_vouchers[str(src)] = {
                "id": atlas_id,
                "amount": float(amount or 0),
                "cash_id": cash_id,
                "party": s(party),
            }

        existing_journals: dict[str, dict[str, Any]] = {}
        cur.execute(
            """
            SELECT j.id, j.source_id, j.posted_journal_id, COUNT(l.id)
            FROM gl_journals j
            LEFT JOIN gl_journal_lines l ON l.journal_id = j.id
            WHERE j.source_id IS NOT NULL
            GROUP BY j.id
            """
        )
        for atlas_id, src, jid, line_n in cur.fetchall():
            existing_journals[str(src)] = {
                "id": atlas_id,
                "jid": int(jid) if jid else 0,
                "lines": int(line_n or 0),
            }

        ib = connect_readonly(timeout=300)
        ibc = ib.cursor()
        ibc.execute(
            """
            SELECT ID, JID, SID, ATYPE, ADATE, TRANSNO, NOTE, CURRID, CURRVAL,
                   SDEBIT, SCREDIT, USER_
            FROM SACCOUNT
            WHERE ID > ?
            ORDER BY ID
            """,
            (wm,),
        )
        cols = [d[0].upper() for d in ibc.description]

        groups: dict[str, dict[str, Any]] = {}
        while True:
            rows = ibc.fetchmany(BATCH)
            if not rows:
                break
            for r in rows:
                row = dict(zip(cols, r))
                tn = s(row.get("TRANSNO"))
                if not tn:
                    continue
                try:
                    atype = int(row.get("ATYPE")) if row.get("ATYPE") is not None else None
                except Exception:
                    continue
                if atype is None:
                    continue
                if atype not in ATYPE_TRADE and atype not in ATYPE_VOUCHER and atype not in ATYPE_JOURNAL:
                    continue
                g = groups.get(tn)
                if not g:
                    try:
                        jid = int(row["JID"]) if row.get("JID") is not None else 0
                    except Exception:
                        jid = 0
                    groups[tn] = {
                        "atype": atype,
                        "jid": jid,
                        "date": parse_date(row.get("ADATE")),
                        "note": nz(row.get("NOTE"), 2000),
                        "user": nz(row.get("USER_"), 100),
                        "sids": [],
                        "lines": [],
                    }
                    g = groups[tn]
                sid = s(row.get("SID"))
                if sid:
                    g["sids"].append(sid)
                g["lines"].append((sid, float(dec(row.get("SDEBIT"))), float(dec(row.get("SCREDIT")))))
            if limit and len(groups) >= limit:
                break

        log(f"[{name}] distinct TRANSNOs in window: {len(groups)}")

        def trade_needs_enrich(family: str, rec: dict[str, Any]) -> bool:
            party = rec["party"]
            if rec["lines"] == 0 or not rec["inv_id"]:
                return True
            if family == "sales" and party.startswith("7"):
                return True
            if family == "purchase" and party.startswith("6"):
                return True
            return False

        enrich_sales = [tn for tn, rec in existing_trade["sales"].items() if trade_needs_enrich("sales", rec)]
        enrich_purchase = [
            tn for tn, rec in existing_trade["purchase"].items() if trade_needs_enrich("purchase", rec)
        ]
        new_trade = [
            tn
            for tn, g in groups.items()
            if g["atype"] in ATYPE_TRADE
            and tn not in existing_trade[ATYPE_TRADE[g["atype"]][1]]
        ]
        trade_ids = list(dict.fromkeys(new_trade + enrich_sales + enrich_purchase))
        if limit:
            trade_ids = trade_ids[:limit]

        curr_by_id = load_currency_maps(ibc, cur)
        jobs, contacts, prices = load_invoice_name_maps(ibc)
        invoices: dict[str, dict[str, Any]] = {}
        if trade_ids:
            # Full scan is cheaper than tens of thousands of IN lookups when backfilling.
            if len(trade_ids) > 200:
                log(f"[{name}] scanning INVOICE FTYPE 1-4 for {len(trade_ids)} trade docs")
                invoices = fetch_invoices_by_id(ibc, None)
            else:
                invoices = fetch_invoices_by_id(ibc, trade_ids)
        missing_inv = [tn for tn in trade_ids if tn not in invoices]
        if missing_inv:
            invoices.update(fetch_invoices_by_id(ibc, missing_inv))

        need_lines = []
        for tn in trade_ids:
            rec = existing_trade["sales"].get(tn) or existing_trade["purchase"].get(tn)
            if rec is None or rec["lines"] == 0:
                need_lines.append(tn)
        items_by_mid = fetch_items_for_mids(ibc, need_lines) if need_lines else {}
        ib.close()
        ib = None
        log(f"[{name}] invoices loaded={len(invoices)} line-docs={len(need_lines)}")

        stats = {
            "sales_insert": 0,
            "sales_update": 0,
            "sales_lines": 0,
            "purchase_insert": 0,
            "purchase_update": 0,
            "purchase_lines": 0,
            "voucher_insert": 0,
            "voucher_update": 0,
            "journal_insert": 0,
            "journal_lines": 0,
            "skipped_existing": 0,
            "skipped_no_date": 0,
            "skipped_no_party": 0,
            "skipped_no_invoice": 0,
        }
        desc_cache: dict[str, str | None] = {}
        processed = 0

        ftype_to_trade = {1: (1, "sales_invoice", "sales"), 2: (2, "sales_return", "sales"),
                          3: (3, "purchase_invoice", "purchase"), 4: (4, "purchase_return", "purchase")}

        for tn in trade_ids:
            rec = existing_trade["sales"].get(tn) or existing_trade["purchase"].get(tn)
            g = groups.get(tn) or {}
            inv = invoices.get(tn)
            if g.get("atype") in ATYPE_TRADE:
                atype = g["atype"]
                doc_type, family = ATYPE_TRADE[atype]
            elif inv and int(inv.get("FTYPE") or 0) in ftype_to_trade:
                atype, doc_type, family = ftype_to_trade[int(inv.get("FTYPE"))]
            elif rec:
                family = "sales" if tn in existing_trade["sales"] else "purchase"
                doc_type = rec["doc_type"]
                atype = 1 if family == "sales" else 3
            else:
                stats["skipped_no_invoice"] += 1
                continue
            journal_lines = g.get("lines") or movement_lines_for_trans(cur, tn)
            lines = items_by_mid.get(tn) or []
            fields = trade_header_fields(
                inv,
                lines,
                accounts,
                curr_by_id,
                jobs,
                contacts,
                prices,
                family,
                journal_lines,
                g.get("date"),
                g.get("note"),
            )
            if not fields:
                stats["skipped_no_party"] += 1
                continue
            if not fields["order_date"] and not rec:
                stats["skipped_no_date"] += 1
                continue
            existing_id = rec["id"] if rec else None
            atlas_id = upsert_trade_doc(
                cur,
                family=family,
                doc_type=doc_type,
                tn=tn,
                atype=atype,
                jid=int(g.get("jid") or 0),
                user=g.get("user"),
                fields=fields,
                existing_id=existing_id,
                dry_run=dry_run,
            )
            if not atlas_id:
                stats["skipped_no_date"] += 1
                continue
            if existing_id:
                stats[f"{family}_update"] += 1
            else:
                stats[f"{family}_insert"] += 1
                existing_trade[family][tn] = {"id": atlas_id, "lines": 0, "party": fields["party"],
                                              "inv_id": fields["inv_id"], "vat_id": fields["vat_id"],
                                              "net": fields["net_amt"], "doc_type": doc_type}
            should_lines = (not rec) or rec["lines"] == 0
            if should_lines and lines and not dry_run:
                nlines = insert_trade_lines(cur, family, atlas_id, lines, desc_cache)
                stats[f"{family}_lines"] += nlines
            elif should_lines and lines and dry_run:
                stats[f"{family}_lines"] += len(lines)
            processed += 1
            if not dry_run and processed % 500 == 0:
                cn.commit()
                log(f"[{name}] trade progress {processed}/{len(trade_ids)}")

        # Vouchers: insert new watermark docs, then enrich amount=0 / missing cash.
        for tn, g in groups.items():
            atype = g["atype"]
            if atype not in ATYPE_VOUCHER:
                continue
            if tn in existing_vouchers:
                continue
            if not g["date"]:
                stats["skipped_no_date"] += 1
                continue
            party, cash, amount = pick_voucher_party_cash(g["lines"])
            if not party or party not in accounts:
                stats["skipped_no_party"] += 1
                continue
            if dry_run:
                stats["voucher_insert"] += 1
                continue
            atlas_id = str(uuid.uuid4())
            cur.execute(
                """
                INSERT INTO vouchers (
                  id, doc_type, status, doc_no, voucher_date,
                  party_account_id, party_code, cash_account_id, note,
                  amount, source_id, source_atype, posted_journal_id, posted_by, created_by
                ) VALUES (%s,%s,'posted',%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'minerva-sync')
                """,
                (
                    atlas_id,
                    ATYPE_VOUCHER[atype],
                    tn[:32],
                    g["date"],
                    accounts[party],
                    party[:32],
                    accounts.get(cash) if cash else None,
                    g["note"],
                    amount,
                    tn,
                    atype,
                    g["jid"] or None,
                    g["user"],
                ),
            )
            stats["voucher_insert"] += 1
            existing_vouchers[tn] = {"id": atlas_id, "amount": amount, "cash_id": accounts.get(cash) if cash else None, "party": party}

        voucher_enrich = [
            (src, rec)
            for src, rec in existing_vouchers.items()
            if rec["amount"] == 0 or not rec["cash_id"]
        ]
        if limit:
            voucher_enrich = voucher_enrich[:limit]
        for src, rec in voucher_enrich:
            if enrich_voucher_from_movements(cur, accounts, rec["id"], src, dry_run):
                stats["voucher_update"] += 1
            processed += 1
            if not dry_run and processed % 500 == 0:
                cn.commit()

        journal_by_src = existing_journals
        for tn, g in groups.items():
            atype = g["atype"]
            if atype not in ATYPE_JOURNAL:
                continue
            src = str(g["jid"]) if g["jid"] else tn
            if src in journal_by_src or tn in journal_by_src:
                continue
            if not g["date"]:
                stats["skipped_no_date"] += 1
                continue
            if dry_run:
                stats["journal_insert"] += 1
                continue
            atlas_id = str(uuid.uuid4())
            cur.execute(
                """
                INSERT INTO gl_journals (
                  id, doc_type, status, doc_no, journal_date, note,
                  source_id, source_atype, posted_journal_id, posted_by, created_by
                ) VALUES (%s,%s,'posted',%s,%s,%s,%s,%s,%s,%s,'minerva-sync')
                """,
                (
                    atlas_id,
                    ATYPE_JOURNAL[atype],
                    (tn or src)[:32],
                    g["date"],
                    g["note"],
                    src,
                    atype,
                    g["jid"] or None,
                    g["user"],
                ),
            )
            stats["journal_insert"] += 1
            nlines = enrich_journal_lines_from_movements(cur, accounts, atlas_id, int(g["jid"] or 0), dry_run)
            stats["journal_lines"] += nlines
            journal_by_src[src] = {"id": atlas_id, "jid": int(g["jid"] or 0), "lines": nlines}

        journal_enrich = [(src, rec) for src, rec in journal_by_src.items() if rec["lines"] == 0]
        if limit:
            journal_enrich = journal_enrich[:limit]
        for src, rec in journal_enrich:
            jid = rec["jid"]
            if not jid:
                try:
                    jid = int(src)
                except Exception:
                    jid = 0
            if not jid:
                continue
            nlines = enrich_journal_lines_from_movements(cur, accounts, rec["id"], jid, dry_run)
            if nlines:
                stats["journal_lines"] += nlines
                rec["lines"] = nlines
            processed += 1
            if not dry_run and processed % 200 == 0:
                cn.commit()
                log(f"[{name}] journal-line progress")

        if not dry_run:
            cn.commit()
        stats["groups"] = len(groups)
        stats["trade_ids"] = len(trade_ids)
        stats["dry_run"] = dry_run
        return SliceResult(name=name, ok=True, stats=stats, elapsed_s=time.time() - t0)
    except Exception as e:
        return SliceResult(name=name, ok=False, error=str(e), elapsed_s=time.time() - t0)
    finally:
        if ib is not None:
            try:
                ib.close()
            except Exception:
                pass
        if cn is not None:
            try:
                cn.close()
            except Exception:
                pass


# ─── CLI ───────────────────────────────────────────────────────────────────


SLICES = ("masters", "stock", "depots", "stock_moves", "movements", "docs")


def run_depots(dry_run: bool, limit: int | None = None) -> SliceResult:
    """ALLSTOCK → stock_sites + rematch SI header/line warehouse from Minerva SITE.

    Lightweight rematch used by the header Sync button so ATLAS depots stay
    aligned with Minerva without a full stock/SITES qty pass.
    """
    t0 = time.time()
    name = "depots"
    try:
        # Local import keeps one-off depot helpers out of the hot sync path.
        # Use the depot module's pymysql connector (helpers call cur.connection.commit).
        from _import_minerva_depots import (
            atlas_connect as depot_atlas_connect,
            backfill_inherit_header_warehouse,
            backfill_si_headers,
            backfill_si_lines,
            counts,
            ensure_schema,
            leftover_breakdown,
            upsert_allstock,
        )

        ib = connect_readonly(timeout=300)
        ibc = ib.cursor()
        cn = depot_atlas_connect()
        cur = cn.cursor()
        ensure_schema(cur)

        before = counts(cur)
        log(
            f"[{name}] before sites={before['stock_sites']} "
            f"si_hdr_blank={before['si_headers']['blank']} "
            f"si_line_blank={before['si_lines']['blank']}"
        )

        ibc.execute("SELECT ID, SITE, PLACE, SIDNO FROM ALLSTOCK")
        cols = [d[0].upper() for d in ibc.description]
        allstock = [dict(zip(cols, r)) for r in ibc.fetchall()]
        site_stats = upsert_allstock(cur, allstock, dry_run)
        if not dry_run:
            cn.commit()
        log(f"[{name}] ALLSTOCK upsert {site_stats}")

        hdr = backfill_si_headers(ibc, cur, dry_run=dry_run, limit=limit)
        log(f"[{name}] SI headers {hdr}")
        lines = backfill_si_lines(ibc, cur, dry_run=dry_run, limit=limit)
        log(f"[{name}] SI lines {lines}")
        inherit = backfill_inherit_header_warehouse(cur, dry_run=dry_run, limit=limit)
        log(f"[{name}] SI inherit {inherit}")

        after = counts(cur)
        leftovers = leftover_breakdown(cur)
        log(
            f"[{name}] after sites={after['stock_sites']} "
            f"si_hdr_blank={after['si_headers']['blank']} "
            f"si_line_blank={after['si_lines']['blank']} "
            f"native_hdr_blank={leftovers['blank_headers_native']}"
        )

        ib.close()
        cur.close()
        cn.close()
        return SliceResult(
            name=name,
            ok=True,
            stats={
                "sites": site_stats,
                "si_headers": hdr,
                "si_lines": lines,
                "si_inherit": inherit,
                "before": before,
                "after": after,
                "leftovers": leftovers,
            },
            elapsed_s=time.time() - t0,
        )
    except Exception as e:
        return SliceResult(name=name, ok=False, error=str(e), elapsed_s=time.time() - t0)


def parse_slices(raw: str) -> list[str]:
    raw = (raw or "all").strip().lower()
    if raw in ("all", "*"):
        # stock_moves is opt-in (large); depots rematch keeps ALLSTOCK + SI warehouse aligned
        return ["masters", "stock", "depots", "movements", "docs"]
    parts = [p.strip() for p in raw.split(",") if p.strip()]
    bad = [p for p in parts if p not in SLICES]
    if bad:
        raise SystemExit(f"Unknown slice(s): {bad}. Choose from {SLICES} or all")
    return parts


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(
        description="On-demand Minerva→ATLAS watermark sync (ALIOSS read-only)."
    )
    ap.add_argument(
        "--slice",
        default="all",
        help="Comma list: masters,stock,depots,stock_moves,movements,docs or all (default all)",
    )
    ap.add_argument(
        "--since-id",
        type=int,
        default=None,
        help="Override SACCOUNT / STMOVE ID watermark",
    )
    ap.add_argument("--dry-run", action="store_true", help="Read + plan only; no ATLAS writes / state update")
    ap.add_argument(
        "--sites",
        action="store_true",
        help="With stock slice: upsert SITES → stock_item_sites + warehouse names",
    )
    ap.add_argument(
        "--delta",
        action="store_true",
        help="With stock_moves: only STMOVE.ID2 > ATLAS max source_item_id",
    )
    ap.add_argument("--limit", type=int, default=None, help="Cap rows/groups (movements/docs/stock_moves) for smoke tests")
    ap.add_argument("--status", action="store_true", help="Print watermarks/counts and exit")
    args = ap.parse_args(argv)

    if args.status:
        return show_status()

    slices = parse_slices(args.slice)
    state = load_state()
    log("=== Minerva → ATLAS on-demand sync ===")
    log(f"  IB user: {RO_USER} (SELECT-only)")
    log(f"  slices:  {', '.join(slices)}")
    log(f"  dry_run: {args.dry_run}")
    if args.since_id is not None:
        log(f"  since_id override: {args.since_id}")

    results: list[SliceResult] = []
    t_all = time.time()

    if "masters" in slices:
        log("--- masters ---")
        results.append(run_masters(args.dry_run))
    if "stock" in slices:
        log("--- stock ---")
        results.append(run_stock(args.dry_run, include_sites=args.sites))
    if "depots" in slices:
        log("--- depots ---")
        results.append(run_depots(args.dry_run, args.limit))
    if "stock_moves" in slices:
        log("--- stock_moves ---")
        results.append(
            run_stock_moves(args.dry_run, args.since_id, args.delta, args.limit)
        )
    if "movements" in slices:
        log("--- movements ---")
        results.append(run_movements(args.dry_run, args.since_id, state, args.limit))
    if "docs" in slices:
        log("--- docs ---")
        # docs uses same watermark; if movements just ran, state already advanced —
        # use since_id override or pre-movements watermark for the same window.
        docs_since = args.since_id
        if docs_since is None and "movements" in slices and results:
            # Prefer the watermark movements used (stats.watermark)
            mv = next((r for r in results if r.name == "movements" and r.ok), None)
            if mv and "watermark" in mv.stats:
                docs_since = int(mv.stats["watermark"])
        results.append(run_docs(args.dry_run, docs_since, state, args.limit))

    log("=== summary ===")
    ok_all = True
    for r in results:
        status = "OK" if r.ok else "FAIL"
        if not r.ok:
            ok_all = False
        log(f"  [{status}] {r.name} {r.elapsed_s:.1f}s {r.stats if r.ok else r.error}")
    log(f"  total {time.time() - t_all:.1f}s")
    return 0 if ok_all else 1


if __name__ == "__main__":
    # Devart ODBC / ibclient64 sometimes access-violates during interpreter
    # teardown after a clean close; force-exit with our real status code.
    import os

    code = main()
    os._exit(code)
