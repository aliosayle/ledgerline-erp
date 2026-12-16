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
        (
            "type25 movements",
            "SELECT COUNT(*) FROM account_movements WHERE doc_type=25 "
            "OR LOWER(COALESCE(doc_type_label,'')) LIKE '%type 25%'",
        ),
    ]:
        try:
            cur.execute(sql)
            log(f"  {label:22} {cur.fetchone()[0]}")
        except Exception as e:
            log(f"  {label:22} ERR {e}")
    # Type 25 ghost hint (IDs in ATLAS but not live IB) — year-open lines get re-issued
    try:
        ib = connect_readonly(timeout=60)
        ibc = ib.cursor()
        ibc.execute("SELECT COUNT(*) FROM SACCOUNT WHERE ATYPE=25")
        ib_t25 = int(ibc.fetchone()[0])
        ib.close()
        cur.execute(
            "SELECT COUNT(*) FROM account_movements WHERE doc_type=25 "
            "OR LOWER(COALESCE(doc_type_label,'')) LIKE '%type 25%'"
        )
        atlas_t25 = int(cur.fetchone()[0])
        log(f"  {'IB ATYPE25':22} {ib_t25}")
        if atlas_t25 != ib_t25:
            log(
                f"  type25 drift         ATLAS={atlas_t25} IB={ib_t25} "
                f"(run --prune-type25 if ATLAS higher)"
            )
    except Exception as e:
        log(f"  type25 IB compare    ERR {e}")
    cur.close()
    cn.close()
    return 0 if not ib_err else 1


def prune_type25_ghosts(dry_run: bool = False) -> SliceResult:
    """Remove ATLAS Type 25 rows whose SACCOUNT.ID is absent from live IB.

    Minerva year-open (ATYPE 25) lines have been re-issued under new IDs; an older
    ETL/import wave left ghost IDs that double balances. Upsert-by-id cannot
    remove them — prune explicitly. Never touches users/auth/logs.
    """
    t0 = time.time()
    name = "prune_type25"
    try:
        ib = connect_readonly(timeout=180)
        ibc = ib.cursor()
        ibc.execute("SELECT ID FROM SACCOUNT WHERE ATYPE=25")
        live = {int(r[0]) for r in ibc.fetchall()}
        ib.close()

        cn = atlas_connect()
        cur = cn.cursor()
        cur.execute(
            "SELECT id FROM account_movements WHERE doc_type=25 "
            "OR LOWER(COALESCE(doc_type_label,'')) LIKE '%type 25%'"
        )
        atlas_ids = [int(r[0]) for r in cur.fetchall()]
        ghosts = [i for i in atlas_ids if i not in live]
        log(
            f"[{name}] ATLAS type25={len(atlas_ids)} IB live={len(live)} ghosts={len(ghosts)}"
        )
        deleted = 0
        if ghosts and not dry_run:
            for i in range(0, len(ghosts), BATCH):
                chunk = ghosts[i : i + BATCH]
                ph = ",".join(["%s"] * len(chunk))
                cur.execute(
                    f"DELETE FROM account_movements WHERE id IN ({ph}) AND "
                    "(doc_type=25 OR LOWER(COALESCE(doc_type_label,'')) LIKE '%type 25%')",
                    chunk,
                )
                deleted += cur.rowcount
                cn.commit()
                log(f"[{name}] deleted {deleted}/{len(ghosts)}")
        elif ghosts and dry_run:
            log(f"[{name}] dry-run would delete {len(ghosts)}")
            deleted = len(ghosts)

        cur.execute(
            "SELECT COUNT(*) FROM account_movements WHERE doc_type=25 "
            "OR LOWER(COALESCE(doc_type_label,'')) LIKE '%type 25%'"
        )
        remaining = int(cur.fetchone()[0])
        cur.close()
        cn.close()
        return SliceResult(
            name=name,
            ok=True,
            stats={
                "live_ib": len(live),
                "atlas_before": len(atlas_ids),
                "ghosts": len(ghosts),
                "deleted": deleted,
                "atlas_after": remaining,
                "dry_run": dry_run,
            },
            elapsed_s=time.time() - t0,
        )
    except Exception as e:
        return SliceResult(name=name, ok=False, error=str(e), elapsed_s=time.time() - t0)


def prune_ghost_movements(dry_run: bool = False) -> SliceResult:
    """Delete ATLAS account_movements whose id is absent from live IB SACCOUNT.

    Covers Minerva voids/deletes after import (not just ATYPE 25).

    Note: Minerva sync copies USER_ into posted_by, so posted_by is NOT a reliable
    ATLAS-authored marker. For exact Minerva match we delete every missing id.
    Never touches users/auth/logs.
    """
    t0 = time.time()
    name = "prune_ghosts"
    try:
        log(f"[{name}] loading live IB SACCOUNT IDs…")
        ib = connect_readonly(timeout=600)
        ibc = ib.cursor()
        ibc.execute("SELECT ID FROM SACCOUNT")
        live: set[int] = set()
        while True:
            rows = ibc.fetchmany(5000)
            if not rows:
                break
            for (iid,) in rows:
                if iid is not None:
                    live.add(int(iid))
        ib.close()
        log(f"[{name}] live IB ids={len(live)}")

        cn = atlas_connect()
        cur = cn.cursor()
        # Keyset scan (avoid huge unbuffered fetch)
        ghosts: list[int] = []
        atlas_n = 0
        last_id = 0
        while True:
            cur.execute(
                "SELECT id FROM account_movements WHERE id > %s ORDER BY id LIMIT 5000",
                (last_id,),
            )
            rows = cur.fetchall()
            if not rows:
                break
            for (aid,) in rows:
                atlas_n += 1
                iid = int(aid)
                last_id = iid
                if iid not in live:
                    ghosts.append(iid)
        log(f"[{name}] ATLAS={atlas_n} ghosts={len(ghosts)}")
        deleted = 0
        if ghosts and not dry_run:
            for i in range(0, len(ghosts), BATCH):
                chunk = ghosts[i : i + BATCH]
                ph = ",".join(["%s"] * len(chunk))
                cur.execute(f"DELETE FROM account_movements WHERE id IN ({ph})", chunk)
                deleted += cur.rowcount
                cn.commit()
                if deleted % 500 == 0 or deleted == len(ghosts):
                    log(f"[{name}] deleted {deleted}/{len(ghosts)}")
        elif ghosts and dry_run:
            deleted = len(ghosts)
            log(f"[{name}] dry-run would delete {deleted}")

        cur.execute("SELECT COUNT(*), MAX(id) FROM account_movements")
        cnt, mx = cur.fetchone()
        cur.close()
        cn.close()
        return SliceResult(
            name=name,
            ok=True,
            stats={
                "live_ib": len(live),
                "atlas_before": atlas_n,
                "ghosts": len(ghosts),
                "deleted": deleted,
                "atlas_after": cnt,
                "max_id": mx,
                "dry_run": dry_run,
            },
            elapsed_s=time.time() - t0,
        )
    except Exception as e:
        return SliceResult(name=name, ok=False, error=str(e), elapsed_s=time.time() - t0)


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
                site_label = sname
                cur.execute(
                    "SELECT site_code FROM stock_sites WHERE site_name=%s AND site_code<>%s",
                    (site_label, scode),
                )
                if cur.fetchone():
                    site_label = f"{sname} ({scode})"
                # Live schema uses id PK (site_code UNIQUE). Always supply id for inserts;
                # ODKU on site_code/name leaves existing id alone.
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
                    (str(uuid.uuid4()), scode, site_label, wcode, (i + 1) * 10),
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
            name="stock",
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
        return SliceResult(name="stock", ok=False, error=str(e), elapsed_s=time.time() - t0)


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

        ib = connect_readonly(timeout=600)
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
            try:
                rows = ibc.fetchmany(BATCH)
            except Exception as e:
                log(f"[{name}] IB fetch stopped at max_id={max_seen}: {e}")
                break
            if not rows:
                break
            for r in rows:
                try:
                    row = dict(zip(cols, r))
                    sid = s(row.get("SID"))
                    if not sid:
                        skipped += 1
                        continue
                    try:
                        line_id = int(row["ID"])
                        journal_id = int(row["JID"]) if row.get("JID") is not None else 0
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
                except Exception as e:
                    skipped += 1
                    log(f"[{name}] skip row err: {e}")
                    continue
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
                # Persist watermark mid-run so clean-slate / long ODBC can resume
                state["saccount_id"] = int(max_seen)
                save_state(state)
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


# ─── doc lines (ITEMS → sales/purchase lines) ───────────────────────────────

# Minerva trade / commitment FTYPEs that carry product lines
FTYPE_TRADE_LINES = (1, 2, 3, 4, 12, 13)


def _item_num(v: Any, default: float = 0.0) -> float:
    n = num(v, default)
    return float(default if n is None else n)


def _amounts_from_item_rows(lines: list[dict[str, Any]]) -> tuple[float, float, float, float]:
    subtotal = Decimal("0")
    vat_amt = Decimal("0")
    discount = Decimal("0")
    for ln in lines:
        nov = ln.get("NOVTOTAL")
        tot = ln.get("TOTAL")
        if nov is not None and str(nov).strip() != "":
            subtotal += Decimal(str(_item_num(nov)))
        else:
            subtotal += Decimal(str(_item_num(tot)))
        vat_amt += Decimal(str(_item_num(ln.get("VATAMOUNT"))))
        discount += Decimal(str(_item_num(ln.get("DISCOUNT"))))
    net = subtotal + vat_amt
    return float(subtotal), float(vat_amt), float(discount), float(net)


def _insert_sales_item_lines(cur, atlas_id: str, lines: list[dict[str, Any]]) -> int:
    cur.execute("DELETE FROM sales_order_lines WHERE sales_order_id=%s", (atlas_id,))
    n = 0
    for i, ln in enumerate(lines, start=1):
        item = s(ln.get("ITEM"))
        if not item or item.lower() in ("item", "code", "article"):
            continue
        qty = _item_num(ln.get("QTY"))
        frac = _item_num(ln.get("FRAC"))
        pack = _item_num(ln.get("PACK"), 1.0) or 1.0
        price = _item_num(ln.get("PRICE"))
        disc = _item_num(ln.get("DISCOUNT"))
        vatpct = _item_num(ln.get("VAT"))
        allqty = ln.get("ALLQTY")
        total_qty = (
            _item_num(allqty) if allqty is not None and str(allqty).strip() != "" else qty * pack + frac
        )
        tot = ln.get("TOTAL")
        line_total = (
            _item_num(tot) if tot is not None and str(tot).strip() != "" else total_qty * price
        )
        wh = nz(ln.get("SITE"), 64)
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
                i,
                item[:64],
                nz(ln.get("EXTRANOTE"), 500),
                qty,
                frac,
                pack,
                price,
                disc,
                total_qty,
                vatpct,
                line_total,
                wh,
                i,
                nz(ln.get("ID"), 64),
            ),
        )
        n += 1
    return n


def _insert_purchase_item_lines(cur, atlas_id: str, lines: list[dict[str, Any]]) -> int:
    cur.execute("DELETE FROM purchase_order_lines WHERE purchase_order_id=%s", (atlas_id,))
    n = 0
    for i, ln in enumerate(lines, start=1):
        item = s(ln.get("ITEM"))
        if not item or item.lower() in ("item", "code", "article"):
            continue
        qty = _item_num(ln.get("QTY"))
        frac = _item_num(ln.get("FRAC"))
        pack = _item_num(ln.get("PACK"), 1.0) or 1.0
        price = _item_num(ln.get("PRICE"))
        disc = _item_num(ln.get("DISCOUNT"))
        vatpct = _item_num(ln.get("VAT"))
        allqty = ln.get("ALLQTY")
        total_qty = (
            _item_num(allqty) if allqty is not None and str(allqty).strip() != "" else qty * pack + frac
        )
        tot = ln.get("TOTAL")
        line_total = (
            _item_num(tot) if tot is not None and str(tot).strip() != "" else total_qty * price
        )
        cur.execute(
            """
            INSERT INTO purchase_order_lines (
              id, purchase_order_id, line_no, item_code, description, qty, frac, pack, price,
              discount_pct, total_qty, vat_pct, line_total, sort_order, source_id
            ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
            """,
            (
                str(uuid.uuid4()),
                atlas_id,
                i,
                item[:64],
                nz(ln.get("EXTRANOTE"), 500),
                qty,
                frac,
                pack,
                price,
                disc,
                total_qty,
                vatpct,
                line_total,
                i,
                nz(ln.get("ID"), 64),
            ),
        )
        n += 1
    return n


def _apply_item_lines(
    cur,
    *,
    family: str,
    atlas_id: str,
    lines: list[dict[str, Any]],
) -> tuple[int, tuple[float, float, float, float]]:
    if family == "sales":
        n = _insert_sales_item_lines(cur, atlas_id, lines)
        amounts = _amounts_from_item_rows(lines)
        # Prefer first non-blank ITEMS.SITE as header warehouse (Minerva INVOICE.SITE)
        hdr_wh = None
        for ln in lines:
            w = s(ln.get("SITE"))
            if w:
                hdr_wh = w[:64]
                break
        if hdr_wh:
            cur.execute(
                """
                UPDATE sales_orders
                SET subtotal=%s, vat_amt=%s, discount_amt=%s, tax_amt=0, net_amt=%s,
                    warehouse=COALESCE(NULLIF(TRIM(warehouse), ''), %s)
                WHERE id=%s
                """,
                (*amounts, hdr_wh, atlas_id),
            )
        else:
            cur.execute(
                """
                UPDATE sales_orders
                SET subtotal=%s, vat_amt=%s, discount_amt=%s, tax_amt=0, net_amt=%s
                WHERE id=%s
                """,
                (*amounts, atlas_id),
            )
    else:
        n = _insert_purchase_item_lines(cur, atlas_id, lines)
        amounts = _amounts_from_item_rows(lines)
        cur.execute(
            """
            UPDATE purchase_orders
            SET subtotal=%s, vat_amt=%s, discount_amt=%s, tax_amt=0, net_amt=%s
            WHERE id=%s
            """,
            (*amounts, atlas_id),
        )
    return n, amounts


def _fetch_items_for_mids(
    ibc, mids: list[str], ftypes: tuple[int, ...] = FTYPE_TRADE_LINES
) -> dict[str, list[dict[str, Any]]]:
    """Fetch ITEMS rows for a list of MIDs (INVOICE.ID / SACCOUNT.TRANSNO)."""
    out: dict[str, list[dict[str, Any]]] = {m: [] for m in mids}
    if not mids:
        return out
    # InterBase parameter limit — chunk MID lists
    chunk = 80
    ftype_list = ",".join(str(f) for f in ftypes)
    for i in range(0, len(mids), chunk):
        part = mids[i : i + chunk]
        placeholders = ",".join("?" for _ in part)
        ibc.execute(
            f"""
            SELECT MID, FTYPE, ITEM, QTY, FRAC, PACK, PRICE, DISCOUNT, VAT,
                   ALLQTY, TOTAL, NOVTOTAL, VATAMOUNT, EXTRANOTE, ID, SITE
            FROM ITEMS
            WHERE FTYPE IN ({ftype_list}) AND MID IN ({placeholders})
            """,
            tuple(part),
        )
        cols = [d[0].upper() for d in ibc.description]
        while True:
            rows = ibc.fetchmany(BATCH)
            if not rows:
                break
            for r in rows:
                row = dict(zip(cols, r))
                mid = s(row.get("MID"))
                if mid in out:
                    out[mid].append(row)
    return out


def run_doc_lines(dry_run: bool, limit: int | None) -> SliceResult:
    """Backfill Minerva ITEMS into ATLAS sales/purchase lines for headers missing lines.

    Keeps source_id for trace. Only fills docs that currently have zero lines
    (never overwrites ATLAS-authored line sets). Also imports draft FO/OR
    (FTYPE 12/13) commitments when present in Minerva and absent in ATLAS.
    """
    t0 = time.time()
    name = "doc_lines"
    try:
        cn = atlas_connect()
        cur = cn.cursor()

        need: dict[str, tuple[str, str]] = {}  # source_id -> (atlas_id, family)
        cur.execute(
            """
            SELECT so.id, so.source_id
            FROM sales_orders so
            WHERE so.source_id IS NOT NULL AND so.source_id <> ''
              AND NOT EXISTS (
                SELECT 1 FROM sales_order_lines l WHERE l.sales_order_id = so.id
              )
            """
        )
        for atlas_id, src in cur.fetchall():
            need[str(src)] = (str(atlas_id), "sales")
        cur.execute(
            """
            SELECT po.id, po.source_id
            FROM purchase_orders po
            WHERE po.source_id IS NOT NULL AND po.source_id <> ''
              AND NOT EXISTS (
                SELECT 1 FROM purchase_order_lines l WHERE l.purchase_order_id = po.id
              )
            """
        )
        for atlas_id, src in cur.fetchall():
            need[str(src)] = (str(atlas_id), "purchase")

        if limit:
            # Deterministic sample for smoke: first N by source_id
            keys = sorted(need.keys())[:limit]
            need = {k: need[k] for k in keys}

        log(f"[{name}] headers missing lines: {len(need)}")
        stats = {
            "headers_need": len(need),
            "docs_filled": 0,
            "lines_inserted": 0,
            "skipped_no_items": 0,
            "commitment_insert": 0,
            "dry_run": dry_run,
        }
        if not need and not dry_run:
            # Still try commitments below
            pass

        ib = connect_readonly(timeout=600)
        ibc = ib.cursor()

        # Fill existing headers in MID chunks
        mids = list(need.keys())
        filled = 0
        for i in range(0, len(mids), 200):
            chunk_mids = mids[i : i + 200]
            items_map = _fetch_items_for_mids(ibc, chunk_mids)
            for mid in chunk_mids:
                lines = items_map.get(mid) or []
                if not lines:
                    stats["skipped_no_items"] += 1
                    continue
                atlas_id, family = need[mid]
                if dry_run:
                    stats["docs_filled"] += 1
                    stats["lines_inserted"] += len(lines)
                    continue
                n, _ = _apply_item_lines(cur, family=family, atlas_id=atlas_id, lines=lines)
                stats["docs_filled"] += 1
                stats["lines_inserted"] += n
                filled += 1
                if filled % 200 == 0:
                    cn.commit()
                    log(f"[{name}] filled {filled}/{len(mids)} docs, lines={stats['lines_inserted']}")
            if not dry_run:
                cn.commit()
            log(f"[{name}] chunk {min(i + 200, len(mids))}/{len(mids)}")

        # Draft FO/OR commitments (FTYPE 12/13) not already present as source_id
        cur.execute("SELECT source_id FROM sales_orders WHERE source_id IS NOT NULL")
        existing_src = {str(r[0]) for r in cur.fetchall()}
        cur.execute("SELECT source_id FROM purchase_orders WHERE source_id IS NOT NULL")
        existing_src |= {str(r[0]) for r in cur.fetchall()}
        cur.execute("SELECT id, code FROM accounts")
        accounts = {str(code): str(i) for i, code in cur.fetchall()}

        for ftype, doc_type, family in (
            (12, "sales_order", "sales"),
            (13, "purchase_order", "purchase"),
        ):
            ibc.execute(
                f"""
                SELECT MID, FTYPE, ITEM, QTY, FRAC, PACK, PRICE, DISCOUNT, VAT,
                       ALLQTY, TOTAL, NOVTOTAL, VATAMOUNT, EXTRANOTE, ID, SID, FDATE
                FROM ITEMS WHERE FTYPE = {int(ftype)}
                """
            )
            cols = [d[0].upper() for d in ibc.description]
            groups: dict[str, list[dict[str, Any]]] = {}
            while True:
                rows = ibc.fetchmany(BATCH)
                if not rows:
                    break
                for r in rows:
                    row = dict(zip(cols, r))
                    mid = s(row.get("MID"))
                    if not mid or mid in existing_src:
                        continue
                    groups.setdefault(mid, []).append(row)
                    if limit and len(groups) >= limit:
                        break
                if limit and len(groups) >= limit:
                    break

            for mid, lines in groups.items():
                party = s(lines[0].get("SID"))
                if not party or party not in accounts:
                    continue
                if dry_run:
                    stats["commitment_insert"] += 1
                    continue
                atlas_id = str(uuid.uuid4())
                order_date = parse_date(lines[0].get("FDATE"))
                subtotal, vat_amt, discount_amt, net_amt = _amounts_from_item_rows(lines)
                if family == "sales":
                    cur.execute(
                        """
                        INSERT INTO sales_orders (
                          id, doc_type, status, doc_no, order_date, due_date,
                          customer_account_id, customer_code, note,
                          subtotal, vat_amt, discount_amt, tax_amt, net_amt,
                          source_id, source_ftype, created_by
                        ) VALUES (%s,%s,'draft',%s,%s,%s,%s,%s,NULL,%s,%s,%s,0,%s,%s,%s,'minerva-sync')
                        """,
                        (
                            atlas_id,
                            doc_type,
                            mid[-16:],
                            order_date,
                            order_date,
                            accounts[party],
                            party,
                            subtotal,
                            vat_amt,
                            discount_amt,
                            net_amt,
                            mid,
                            ftype,
                        ),
                    )
                    _insert_sales_item_lines(cur, atlas_id, lines)
                else:
                    cur.execute(
                        """
                        INSERT INTO purchase_orders (
                          id, doc_type, status, doc_no, order_date, due_date,
                          supplier_account_id, supplier_code, note,
                          subtotal, vat_amt, discount_amt, tax_amt, net_amt,
                          source_id, source_ftype, created_by
                        ) VALUES (%s,%s,'draft',%s,%s,%s,%s,%s,NULL,%s,%s,%s,0,%s,%s,%s,'minerva-sync')
                        """,
                        (
                            atlas_id,
                            doc_type,
                            mid[-16:],
                            order_date,
                            order_date,
                            accounts[party],
                            party,
                            subtotal,
                            vat_amt,
                            discount_amt,
                            net_amt,
                            mid,
                            ftype,
                        ),
                    )
                    _insert_purchase_item_lines(cur, atlas_id, lines)
                existing_src.add(mid)
                stats["commitment_insert"] += 1
                stats["lines_inserted"] += len(lines)
            if not dry_run:
                cn.commit()

        ib.close()
        if not dry_run:
            cn.commit()
        cur.close()
        cn.close()
        return SliceResult(name=name, ok=True, stats=stats, elapsed_s=time.time() - t0)
    except Exception as e:
        return SliceResult(name=name, ok=False, error=str(e), elapsed_s=time.time() - t0)


# ─── docs (incremental headers from SACCOUNT window) ───────────────────────


def run_docs(dry_run: bool, since_id: int | None, state: dict[str, Any], limit: int | None) -> SliceResult:
    """Upsert trade/voucher/journal headers for TRANSNOs seen after watermark.

    Trade docs also pull Minerva ITEMS lines (MID=TRANSNO). Uses source_id=TRANSNO
    (journals also accept JID string). Skips rows that already exist; never
    touches ATLAS docs with NULL source_id.
    """
    t0 = time.time()
    name = "docs"
    try:
        cn = atlas_connect()
        cur = cn.cursor()
        wm = resolve_movements_watermark(cur, since_id, state)
        log(f"[{name}] watermark since_id={wm} (headers + ITEMS lines for new trade docs)")

        existing: dict[str, set[str]] = {}
        for table in ("sales_orders", "purchase_orders", "vouchers", "gl_journals"):
            try:
                cur.execute(f"SELECT source_id FROM {table} WHERE source_id IS NOT NULL")
                existing[table] = {str(r[0]) for r in cur.fetchall()}
            except Exception:
                existing[table] = set()

        cur.execute("SELECT id, code FROM accounts")
        accounts = {str(code): i for i, code in cur.fetchall()}

        ib = connect_readonly(timeout=180)
        ibc = ib.cursor()
        ibc.execute(
            """
            SELECT ID, JID, SID, ATYPE, ADATE, TRANSNO, NOTE, CURRID, CURRVAL,
                   SDEBIT, SCREDIT, SDEBITLC, SCREDITLC, USER_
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
                        "sids": [],  # list[str] for trade; vouchers also use sid_amts
                        "sid_amts": [],  # (sid, debit, credit, debit_lc, credit_lc)
                        "amount": 0.0,
                        "amount_lc": 0.0,
                        "curr": nz(row.get("CURRID"), 16),
                        "rate": num(row.get("CURRVAL"), None),
                    }
                    g = groups[tn]
                sid = s(row.get("SID"))
                debit = num(row.get("SDEBIT"), 0.0) or 0.0
                credit = num(row.get("SCREDIT"), 0.0) or 0.0
                debit_lc = num(row.get("SDEBITLC"), 0.0) or 0.0
                credit_lc = num(row.get("SCREDITLC"), 0.0) or 0.0
                if sid:
                    g["sids"].append(sid)
                    g["sid_amts"].append((sid, debit, credit, debit_lc, credit_lc))
                amt = debit if debit > 0 else credit
                if amt > float(g.get("amount") or 0):
                    g["amount"] = float(amt)
                amt_lc = debit_lc if debit_lc > 0 else credit_lc
                if amt_lc > float(g.get("amount_lc") or 0):
                    g["amount_lc"] = float(amt_lc)
                if g.get("rate") is None:
                    g["rate"] = num(row.get("CURRVAL"), None)
                if not g.get("curr"):
                    g["curr"] = nz(row.get("CURRID"), 16)
            if limit and len(groups) >= limit:
                break

        ib.close()
        log(f"[{name}] distinct TRANSNOs in window: {len(groups)}")

        # currency lookup by ISO / Minerva source / numeric CURRID
        cur.execute("SELECT id, code, source_code FROM currencies")
        currencies: dict[str, str] = {}
        for cid, code, source in cur.fetchall():
            if code:
                currencies[str(code).upper()] = str(cid)
            if source:
                currencies[str(source).upper()] = str(cid)
        if "USD" in currencies:
            currencies["US"] = currencies["USD"]
            currencies["1"] = currencies["USD"]
        if "CDF" in currencies:
            currencies["FC"] = currencies["CDF"]
            currencies["2"] = currencies["CDF"]

        stats = {
            "sales_insert": 0,
            "purchase_insert": 0,
            "voucher_insert": 0,
            "journal_insert": 0,
            "lines_inserted": 0,
            "skipped_existing": 0,
            "skipped_no_date": 0,
        }
        pending_lines: list[tuple[str, str, str]] = []  # (atlas_id, family, source_id)

        for tn, g in groups.items():
            atype = g["atype"]
            order_date = g["date"]
            if not order_date:
                stats["skipped_no_date"] += 1
                continue
            jid = g["jid"]
            party = next((x for x in g["sids"] if x in accounts), g["sids"][0] if g["sids"] else None)
            acct_id = accounts.get(party) if party else None

            if atype in ATYPE_TRADE:
                doc_type, family = ATYPE_TRADE[atype]
                table = "sales_orders" if family == "sales" else "purchase_orders"
                if tn in existing[table]:
                    stats["skipped_existing"] += 1
                    continue
                # purchase/sales require a party account FK — skip orphan TRANSNO groups
                if not acct_id:
                    stats["skipped_no_party"] = stats.get("skipped_no_party", 0) + 1
                    continue
                if dry_run:
                    stats[f"{family}_insert" if family == "sales" else "purchase_insert"] += 1
                    continue
                atlas_id = str(uuid.uuid4())
                if family == "sales":
                    cur.execute(
                        """
                        INSERT INTO sales_orders (
                          id, doc_type, status, doc_no, order_date, due_date,
                          customer_account_id, customer_code, note,
                          subtotal, vat_amt, discount_amt, tax_amt, net_amt,
                          source_id, source_ftype, posted_journal_id, posted_by, created_by
                        ) VALUES (%s,%s,'posted',%s,%s,%s,%s,%s,%s,0,0,0,0,0,%s,%s,%s,%s,'minerva-sync')
                        """,
                        (
                            atlas_id,
                            doc_type,
                            tn[-16:],
                            order_date,
                            order_date,
                            acct_id,
                            party,
                            g["note"],
                            tn,
                            atype,
                            jid or None,
                            g["user"],
                        ),
                    )
                    stats["sales_insert"] += 1
                else:
                    cur.execute(
                        """
                        INSERT INTO purchase_orders (
                          id, doc_type, status, doc_no, order_date, due_date,
                          supplier_account_id, supplier_code, note,
                          subtotal, vat_amt, discount_amt, tax_amt, net_amt,
                          source_id, source_ftype, posted_journal_id, posted_by, created_by
                        ) VALUES (%s,%s,'posted',%s,%s,%s,%s,%s,%s,0,0,0,0,0,%s,%s,%s,%s,'minerva-sync')
                        """,
                        (
                            atlas_id,
                            doc_type,
                            tn[-16:],
                            order_date,
                            order_date,
                            acct_id,
                            party,
                            g["note"],
                            tn,
                            atype,
                            jid or None,
                            g["user"],
                        ),
                    )
                    stats["purchase_insert"] += 1
                existing[table].add(tn)
                pending_lines.append((atlas_id, family, tn))

            elif atype in ATYPE_VOUCHER:
                if tn in existing["vouchers"]:
                    stats["skipped_existing"] += 1
                    continue
                # Prefer AR/AP-like party (4xxx); cash/bank (5xxx) as paying/receiving account
                party_sid = cash_sid = None
                for sid, debit, credit, _dl, _cl in g.get("sid_amts") or []:
                    if sid.startswith("4") and party_sid is None:
                        party_sid = sid
                    if (
                        sid.startswith("53") or sid.startswith("51") or sid.startswith("5")
                    ) and cash_sid is None:
                        cash_sid = sid
                if not party_sid:
                    party_sid = party
                if not cash_sid:
                    for sid, _d, _c, _dl, _cl in g.get("sid_amts") or []:
                        if sid != party_sid:
                            cash_sid = sid
                            break
                party = party_sid
                acct_id = accounts.get(party) if party else None
                if not acct_id:
                    stats["skipped_no_party"] = stats.get("skipped_no_party", 0) + 1
                    continue
                cash_id = accounts.get(cash_sid) if cash_sid else None
                amount = float(g.get("amount") or 0)
                amount_lc = float(g.get("amount_lc") or 0) or None
                curr_key = s(g.get("curr")).upper()
                currency_id = currencies.get(curr_key) or currencies.get("USD")
                rate = g.get("rate")
                if dry_run:
                    stats["voucher_insert"] += 1
                    continue
                atlas_id = str(uuid.uuid4())
                cur.execute(
                    """
                    INSERT INTO vouchers (
                      id, doc_type, status, doc_no, voucher_date,
                      party_account_id, party_code, cash_account_id,
                      currency_id, curr_rate, curr_value, note,
                      amount, amount_fin, amount_lc,
                      source_id, source_atype, posted_journal_id, posted_by, created_by
                    ) VALUES (%s,%s,'posted',%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'minerva-sync')
                    """,
                    (
                        atlas_id,
                        ATYPE_VOUCHER[atype],
                        tn[-16:],
                        order_date,
                        acct_id,
                        party,
                        cash_id,
                        currency_id,
                        rate,
                        amount,
                        g["note"],
                        amount,
                        amount,
                        amount_lc,
                        tn,
                        atype,
                        jid or None,
                        g["user"],
                    ),
                )
                # Payment/Pay Check: debit lines from SACCOUNT debit sides
                doc_type = ATYPE_VOUCHER[atype]
                if doc_type in ("payment", "payment_cheque") and amount > 0:
                    line_no = 0
                    for sid, debit, _credit, debit_lc, _credit_lc in g.get("sid_amts") or []:
                        if not (debit and debit > 0):
                            continue
                        line_no += 1
                        cur.execute(
                            """
                            INSERT INTO voucher_lines (
                              id, voucher_id, line_no, account_id, account_code,
                              currency_id, curr_rate, net_amount, paid_amount, amount_lc
                            ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                            """,
                            (
                                str(uuid.uuid4()),
                                atlas_id,
                                line_no,
                                accounts.get(sid),
                                sid,
                                currency_id,
                                rate,
                                float(debit),
                                float(debit),
                                float(debit_lc) if debit_lc else None,
                            ),
                        )
                        stats["lines_inserted"] += 1
                stats["voucher_insert"] += 1
                existing["vouchers"].add(tn)

            elif atype in ATYPE_JOURNAL:
                # Prefer JID string as source_id (matches prior import); fall back to TRANSNO
                src = str(jid) if jid else tn
                if src in existing["gl_journals"] or tn in existing["gl_journals"]:
                    stats["skipped_existing"] += 1
                    continue
                if dry_run:
                    stats["journal_insert"] += 1
                    continue
                cur.execute(
                    """
                    INSERT INTO gl_journals (
                      id, doc_type, status, doc_no, journal_date, note,
                      source_id, source_atype, posted_journal_id, posted_by, created_by
                    ) VALUES (%s,%s,'posted',%s,%s,%s,%s,%s,%s,%s,'minerva-sync')
                    """,
                    (
                        str(uuid.uuid4()),
                        ATYPE_JOURNAL[atype],
                        (tn or src)[-16:],
                        order_date,
                        g["note"],
                        src,
                        atype,
                        jid or None,
                        g["user"],
                    ),
                )
                stats["journal_insert"] += 1
                existing["gl_journals"].add(src)

        # Attach ITEMS lines for newly inserted trade docs
        if pending_lines and not dry_run:
            ib2 = connect_readonly(timeout=300)
            ibc2 = ib2.cursor()
            for i in range(0, len(pending_lines), 100):
                chunk = pending_lines[i : i + 100]
                items_map = _fetch_items_for_mids(ibc2, [src for _, _, src in chunk])
                for atlas_id, family, src in chunk:
                    lines = items_map.get(src) or []
                    if not lines:
                        continue
                    n, _ = _apply_item_lines(cur, family=family, atlas_id=atlas_id, lines=lines)
                    stats["lines_inserted"] += n
                cn.commit()
            ib2.close()
            log(f"[{name}] attached {stats['lines_inserted']} ITEMS lines to new trade docs")

        if not dry_run:
            cn.commit()
        cur.close()
        cn.close()
        stats["groups"] = len(groups)
        stats["dry_run"] = dry_run
        return SliceResult(name=name, ok=True, stats=stats, elapsed_s=time.time() - t0)
    except Exception as e:
        return SliceResult(name=name, ok=False, error=str(e), elapsed_s=time.time() - t0)


def run_voucher_amounts(dry_run: bool, limit: int | None) -> SliceResult:
    """Backfill amount / cash / debit lines for imported vouchers from account_movements.

    Docs sync historically inserted vouchers with amount=0 and no voucher_lines.
    Rebuild from posted_journal_id movements (ATLAS copy of Minerva ledger).
    """
    t0 = time.time()
    name = "voucher_amounts"
    try:
        cn = atlas_connect()
        cur = cn.cursor()
        cur.execute(
            """
            SELECT v.id, v.doc_type, v.source_id, v.posted_journal_id, v.party_code,
                   v.voucher_date, v.note, v.amount, v.cash_account_id
            FROM vouchers v
            WHERE v.source_id IS NOT NULL AND v.source_id <> ''
              AND (v.amount = 0 OR v.amount IS NULL
                   OR NOT EXISTS (
                     SELECT 1 FROM voucher_lines vl WHERE vl.voucher_id = v.id
                   ))
            ORDER BY v.voucher_date DESC, v.id
            """
        )
        cols = [d[0] for d in cur.description]
        rows = [dict(zip(cols, r)) for r in cur.fetchall()]
        if limit:
            rows = rows[:limit]
        log(f"[{name}] vouchers needing amount/lines: {len(rows)}")

        cur.execute("SELECT id, code FROM accounts")
        accounts = {str(code): str(i) for i, code in cur.fetchall()}
        cur.execute("SELECT id, code, source_code FROM currencies")
        currencies: dict[str, str] = {}
        for cid, code, source in cur.fetchall():
            if code:
                currencies[str(code).upper()] = str(cid)
            if source:
                currencies[str(source).upper()] = str(cid)

        stats = {
            "need": len(rows),
            "updated": 0,
            "lines_inserted": 0,
            "skipped_no_mv": 0,
            "dry_run": dry_run,
        }

        def is_cash(code: str) -> bool:
            return code.startswith(("53", "51", "57", "5"))

        # Process in journal_id chunks — one movements query per chunk
        chunk_size = 400
        for start in range(0, len(rows), chunk_size):
            chunk = rows[start : start + chunk_size]
            jids = [int(v["posted_journal_id"]) for v in chunk if v.get("posted_journal_id")]
            srcs = [str(v["source_id"]) for v in chunk if not v.get("posted_journal_id")]
            mv_by_jid: dict[int, list[dict[str, Any]]] = {}
            mv_by_src: dict[str, list[dict[str, Any]]] = {}
            if jids:
                # chunk IN lists further if needed
                for j0 in range(0, len(jids), 200):
                    part = jids[j0 : j0 + 200]
                    ph = ",".join(["%s"] * len(part))
                    cur.execute(
                        f"""
                        SELECT journal_id, account_code, debit, credit, debit_lc, credit_lc,
                               currency_code, exchange_rate
                        FROM account_movements
                        WHERE journal_id IN ({ph})
                        ORDER BY journal_id, id
                        """,
                        tuple(part),
                    )
                    mv_cols = [d[0] for d in cur.description]
                    for r in cur.fetchall():
                        m = dict(zip(mv_cols, r))
                        mv_by_jid.setdefault(int(m["journal_id"]), []).append(m)
            if srcs:
                for s0 in range(0, len(srcs), 200):
                    part = srcs[s0 : s0 + 200]
                    ph = ",".join(["%s"] * len(part))
                    cur.execute(
                        f"""
                        SELECT trans_no, account_code, debit, credit, debit_lc, credit_lc,
                               currency_code, exchange_rate
                        FROM account_movements
                        WHERE trans_no IN ({ph})
                        ORDER BY trans_no, id
                        """,
                        tuple(part),
                    )
                    mv_cols = [d[0] for d in cur.description]
                    for r in cur.fetchall():
                        m = dict(zip(mv_cols, r))
                        mv_by_src.setdefault(str(m["trans_no"]), []).append(m)

            for v in chunk:
                jid = v.get("posted_journal_id")
                src = str(v.get("source_id") or "")
                mvs = mv_by_jid.get(int(jid), []) if jid else mv_by_src.get(src, [])
                if not mvs:
                    stats["skipped_no_mv"] += 1
                    continue

                doc_type = v.get("doc_type") or ""
                payment = doc_type in ("payment", "payment_cheque")
                debit_sides = []
                credit_sides = []
                for m in mvs:
                    code = s(m.get("account_code"))
                    if not code:
                        continue
                    d = float(m.get("debit") or 0)
                    c = float(m.get("credit") or 0)
                    if d > 0:
                        debit_sides.append((code, d, float(m.get("debit_lc") or 0)))
                    if c > 0:
                        credit_sides.append((code, c, float(m.get("credit_lc") or 0)))

                party_sides = debit_sides if payment else credit_sides
                cash_sides = [
                    x for x in (credit_sides if payment else debit_sides) if is_cash(x[0])
                ]
                cash_code = cash_sides[0][0] if cash_sides else None
                if not cash_code:
                    other = credit_sides if payment else debit_sides
                    for code, _a, _l in other:
                        if code != v.get("party_code"):
                            cash_code = code
                            break

                total = sum(a for _c, a, _l in party_sides) if party_sides else 0.0
                total_lc = sum(l for _c, _a, l in party_sides) if party_sides else 0.0
                if total <= 0:
                    total = max(
                        (
                            float(m.get("debit") or 0) or float(m.get("credit") or 0)
                            for m in mvs
                        ),
                        default=0.0,
                    )
                    total_lc = max(
                        (
                            float(m.get("debit_lc") or 0) or float(m.get("credit_lc") or 0)
                            for m in mvs
                        ),
                        default=0.0,
                    )
                if total <= 0:
                    stats["skipped_no_mv"] += 1
                    continue

                rate = num(mvs[0].get("exchange_rate"), None)
                curr_code = s(mvs[0].get("currency_code")).upper()
                currency_id = currencies.get(curr_code) if curr_code else None
                cash_id = accounts.get(cash_code) if cash_code else None

                if dry_run:
                    stats["updated"] += 1
                    if payment:
                        stats["lines_inserted"] += max(1, len(party_sides) or 1)
                    continue

                cur.execute(
                    """
                    UPDATE vouchers SET
                      amount=%s,
                      amount_fin=COALESCE(amount_fin, %s),
                      amount_lc=COALESCE(amount_lc, %s),
                      curr_value=COALESCE(curr_value, %s),
                      curr_rate=COALESCE(curr_rate, %s),
                      currency_id=COALESCE(currency_id, %s),
                      cash_account_id=COALESCE(cash_account_id, %s)
                    WHERE id=%s
                    """,
                    (
                        total,
                        total,
                        total_lc or None,
                        total,
                        rate,
                        currency_id,
                        cash_id,
                        v["id"],
                    ),
                )

                if payment and party_sides:
                    cur.execute("DELETE FROM voucher_lines WHERE voucher_id=%s", (v["id"],))
                    for li, (code, amt, amt_lc) in enumerate(party_sides, start=1):
                        cur.execute(
                            """
                            INSERT INTO voucher_lines (
                              id, voucher_id, line_no, account_id, account_code,
                              currency_id, curr_rate, net_amount, paid_amount, amount_lc, note
                            ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                            """,
                            (
                                str(uuid.uuid4()),
                                v["id"],
                                li,
                                accounts.get(code),
                                code,
                                currency_id,
                                rate,
                                amt,
                                amt,
                                amt_lc or None,
                                nz(v.get("note"), 500),
                            ),
                        )
                        stats["lines_inserted"] += 1

                stats["updated"] += 1

            if not dry_run:
                cn.commit()
            log(f"[{name}] {min(start + chunk_size, len(rows))}/{len(rows)} updated={stats['updated']}")

        if not dry_run:
            cn.commit()
        cur.close()
        cn.close()
        return SliceResult(name=name, ok=True, stats=stats, elapsed_s=time.time() - t0)
    except Exception as e:
        return SliceResult(name=name, ok=False, error=str(e), elapsed_s=time.time() - t0)


# ─── CLI ───────────────────────────────────────────────────────────────────


SLICES = (
    "masters",
    "stock",
    "depots",
    "stock_moves",
    "movements",
    "docs",
    "doc_lines",
    "voucher_amounts",
)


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
        # stock_moves / voucher_amounts opt-in when large; default keeps prior slices + doc_lines
        # depots rematch keeps ALLSTOCK + SI warehouse aligned with Minerva
        return ["masters", "stock", "depots", "movements", "docs", "doc_lines"]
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
        help="Comma list: masters,stock,depots,stock_moves,movements,docs,doc_lines,voucher_amounts or all",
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
    ap.add_argument(
        "--prune-type25",
        action="store_true",
        help="Delete ATLAS Type 25 rows whose IDs are absent from live IB (ATYPE 25 ghosts)",
    )
    ap.add_argument(
        "--prune-ghosts",
        action="store_true",
        help="Delete ALL ATLAS account_movements whose IDs are absent from live IB (voided Minerva lines)",
    )
    ap.add_argument(
        "--limit",
        type=int,
        default=None,
        help="Cap rows/groups (movements/docs/doc_lines/stock_moves) for smoke tests",
    )
    ap.add_argument("--status", action="store_true", help="Print watermarks/counts and exit")
    args = ap.parse_args(argv)

    if args.status:
        return show_status()

    slices = parse_slices(args.slice)
    # Prune-only: --prune-type25 / --prune-ghosts without --slice skips default "all"
    prune_only = False
    if args.prune_type25 or args.prune_ghosts:
        raw_argv = argv if argv is not None else sys.argv[1:]
        has_slice = any(a == "--slice" or a.startswith("--slice=") for a in raw_argv)
        if not has_slice:
            prune_only = True
            slices = []

    state = load_state()
    log("=== Minerva → ATLAS on-demand sync ===")
    log(f"  IB user: {RO_USER} (SELECT-only)")
    log(f"  slices:  {', '.join(slices) if slices else '(none)'}")
    log(f"  dry_run: {args.dry_run}")
    log(
        f"  prune_type25: {args.prune_type25} prune_ghosts: {args.prune_ghosts} "
        f"prune_only={prune_only}"
    )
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
    if "doc_lines" in slices:
        log("--- doc_lines ---")
        results.append(run_doc_lines(args.dry_run, args.limit))
    if "voucher_amounts" in slices:
        log("--- voucher_amounts ---")
        results.append(run_voucher_amounts(args.dry_run, args.limit))

    # After movements: drop Type 25 ghosts so balances stay correct
    if args.prune_type25 or ("movements" in slices and not args.dry_run):
        log("--- prune_type25 ---")
        results.append(prune_type25_ghosts(args.dry_run))

    # Explicit full ghost prune (voided Minerva lines of any ATYPE)
    if args.prune_ghosts:
        log("--- prune_ghosts ---")
        results.append(prune_ghost_movements(args.dry_run))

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
