"""
Phase 8 — Import Minerva account operations into ATLAS document tables.

Source must match the SACCOUNT dump used for account_movements:
  ETL_minerva/csv_latest (SACCOUNT + ITEMS). WEB AUDIT CSVs use a different
  ID/JID space and must not be used for linking.

- Seeds minerva_ftype_map / minerva_atype_map
- Builds sales/purchase docs from SACCOUNT ATYPE 1–4 (+ ITEMS lines by MID)
- Draft FO/OR from ITEMS FTYPE 12/13 when no ledger rows
- Vouchers from SACCOUNT ATYPE 5–10
- Journals from SACCOUNT ATYPE 11/14/15 (no JOURNAL.csv required)
- Links posted_journal_id to existing account_movements (NO re-post)

Idempotent via source_id UNIQUE.
"""
from __future__ import annotations

import csv
import sys
import uuid
from collections import defaultdict
from datetime import datetime
from decimal import Decimal, InvalidOperation
from pathlib import Path

import mysql.connector

CSV_DIR = Path(r"C:\Users\User\projects\ETL_minerva\csv_latest")
DB = dict(host="localhost", user="root", password="goldfish", database="ledgerline_erp")

ATYPE_TRADE = {
    1: ("sales_invoice", "sales"),
    2: ("sales_return", "sales"),
    3: ("purchase_invoice", "purchase"),
    4: ("purchase_return", "purchase"),
}

FTYPE_COMMITMENT = {
    12: ("sales_order", "sales"),
    13: ("purchase_order", "purchase"),
}

ATYPE_VOUCHER = {
    5: "receipt",
    6: "receipt_cheque",
    7: "credit_note",
    8: "payment",
    9: "payment_cheque",
    10: "debit_note",
}

ATYPE_JOURNAL = {
    11: "journal_entry",
    14: "opening_entry",
    15: "opening_entry",
}


def dec(v, default="0") -> Decimal:
    if v is None or str(v).strip() == "":
        return Decimal(default)
    try:
        return Decimal(str(v).strip())
    except (InvalidOperation, ValueError):
        return Decimal(default)


def parse_date(v) -> str | None:
    if not v:
        return None
    s = str(v).strip()
    if not s:
        return None
    return s[:10]


def uid() -> str:
    return str(uuid.uuid4())


def ensure_schema(cur):
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS minerva_ftype_map (
          ftype SMALLINT PRIMARY KEY,
          atlas_doc_type VARCHAR(32) NOT NULL,
          family VARCHAR(16) NOT NULL,
          label VARCHAR(64) NOT NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        """
    )
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS minerva_atype_map (
          atype SMALLINT PRIMARY KEY,
          atlas_doc_type VARCHAR(32) NOT NULL,
          family VARCHAR(16) NOT NULL,
          label VARCHAR(64) NOT NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        """
    )
    for ft, (dt, fam), label in [
        (1, ("sales_invoice", "sales"), "Sales Invoice"),
        (2, ("sales_return", "sales"), "Return Sale"),
        (3, ("purchase_invoice", "purchase"), "Purchase Invoice"),
        (4, ("purchase_return", "purchase"), "Return Purchase"),
        (12, ("sales_order", "sales"), "Sales Order"),
        (13, ("purchase_order", "purchase"), "Purchase Order"),
    ]:
        cur.execute(
            """
            INSERT INTO minerva_ftype_map (ftype, atlas_doc_type, family, label)
            VALUES (%s,%s,%s,%s)
            ON DUPLICATE KEY UPDATE atlas_doc_type=VALUES(atlas_doc_type),
              family=VALUES(family), label=VALUES(label)
            """,
            (ft, dt, fam, label),
        )
    for at, dt, fam, label in [
        (1, "sales_invoice", "sales", "Sales invoice"),
        (2, "sales_return", "sales", "Return sale"),
        (3, "purchase_invoice", "purchase", "Purchase invoice"),
        (4, "purchase_return", "purchase", "Return purchase"),
        (5, "receipt", "voucher", "Receipt"),
        (6, "receipt_cheque", "voucher", "Receipt check"),
        (7, "credit_note", "voucher", "Credit note"),
        (8, "payment", "voucher", "Payment"),
        (9, "payment_cheque", "voucher", "Pay check"),
        (10, "debit_note", "voucher", "Debit note"),
        (11, "journal_entry", "journal", "Journal"),
        (14, "opening_entry", "journal", "Opening / adjustment"),
        (15, "opening_entry", "journal", "AI voucher"),
    ]:
        cur.execute(
            """
            INSERT INTO minerva_atype_map (atype, atlas_doc_type, family, label)
            VALUES (%s,%s,%s,%s)
            ON DUPLICATE KEY UPDATE atlas_doc_type=VALUES(atlas_doc_type),
              family=VALUES(family), label=VALUES(label)
            """,
            (at, dt, fam, label),
        )

    def add_col(table, col, ddl):
        cur.execute(
            """
            SELECT COUNT(*) FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME=%s AND COLUMN_NAME=%s
            """,
            (table, col),
        )
        if cur.fetchone()[0] == 0:
            cur.execute(f"ALTER TABLE `{table}` ADD COLUMN {ddl}")

    add_col("sales_orders", "source_id", "source_id VARCHAR(64) NULL")
    add_col("sales_orders", "source_ftype", "source_ftype SMALLINT NULL")
    add_col("sales_order_lines", "source_id", "source_id VARCHAR(64) NULL")
    add_col("purchase_orders", "source_id", "source_id VARCHAR(64) NULL")
    add_col("purchase_orders", "source_ftype", "source_ftype SMALLINT NULL")
    add_col("purchase_order_lines", "source_id", "source_id VARCHAR(64) NULL")
    add_col("vouchers", "source_id", "source_id VARCHAR(64) NULL")
    add_col("vouchers", "source_atype", "source_atype SMALLINT NULL")
    add_col("gl_journals", "source_id", "source_id VARCHAR(64) NULL")
    add_col("gl_journals", "source_atype", "source_atype SMALLINT NULL")

    for table, name, col in [
        ("sales_orders", "uq_so_source", "source_id"),
        ("purchase_orders", "uq_po_source", "source_id"),
        ("vouchers", "uq_v_source", "source_id"),
        ("gl_journals", "uq_gj_source", "source_id"),
    ]:
        cur.execute(
            """
            SELECT COUNT(*) FROM information_schema.STATISTICS
            WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=%s AND INDEX_NAME=%s
            """,
            (table, name),
        )
        if cur.fetchone()[0] == 0:
            try:
                cur.execute(f"CREATE UNIQUE INDEX `{name}` ON `{table}` ({col})")
            except Exception:
                pass


def load_accounts(cur) -> dict[str, str]:
    cur.execute("SELECT id, code FROM accounts")
    return {str(code): str(id_) for id_, code in cur.fetchall() if code}


def load_currencies(cur) -> dict[str, str]:
    cur.execute("SELECT id, code, source_code FROM currencies")
    by = {}
    for id_, code, source in cur.fetchall():
        if code:
            by[str(code).upper()] = str(id_)
        if source:
            by[str(source).upper()] = str(id_)
    if "USD" in by:
        by["US"] = by["USD"]
        by["1"] = by["USD"]
    if "CDF" in by:
        by["FC"] = by["CDF"]
        by["2"] = by["CDF"]
    return by


def journal_by_transno(cur) -> dict[str, int]:
    cur.execute(
        """
        SELECT trans_no, MIN(journal_id) AS jid
        FROM account_movements
        WHERE trans_no IS NOT NULL AND trans_no <> ''
        GROUP BY trans_no
        """
    )
    return {str(tn): int(jid) for tn, jid in cur.fetchall() if tn}


def load_items_by_mid() -> dict[str, list[dict]]:
    path = CSV_DIR / "ITEMS.csv"
    items_by_mid: dict[str, list[dict]] = defaultdict(list)
    if not path.exists():
        print("MISSING", path)
        return items_by_mid
    print("Loading ITEMS by MID…")
    with path.open(newline="", encoding="utf-8-sig", errors="replace") as f:
        r = csv.DictReader(f)
        for row in r:
            mid = (row.get("MID") or "").strip()
            if not mid:
                continue
            items_by_mid[mid].append(row)
    print(f"  ITEMS groups: {len(items_by_mid)}")
    return items_by_mid


def pick_party_and_gl(sids: list[tuple[str, Decimal, Decimal]], atype: int):
    """Return (party_sid, inv_sid, vat_sid) heuristics from ledger lines."""
    party = inv = vat = None
    for sid, debit, credit in sids:
        if not sid:
            continue
        if sid.startswith("442") and vat is None:
            vat = sid
        elif (sid.startswith("7") or sid.startswith("6")) and inv is None:
            inv = sid
        elif sid.startswith("4") and party is None:
            party = sid
    if party is None:
        for sid, debit, credit in sids:
            if sid and sid not in (inv, vat) and not sid.startswith("5"):
                # prefer AR/AP-like
                if atype in (1, 2) and debit > 0:
                    party = sid
                    break
                if atype in (3, 4) and credit > 0:
                    party = sid
                    break
        if party is None:
            for sid, _, _ in sids:
                if sid and sid not in (inv, vat):
                    party = sid
                    break
    return party, inv, vat


def insert_sales_lines(cur, atlas_id: str, lines: list[dict]):
    cur.execute("DELETE FROM sales_order_lines WHERE sales_order_id=%s", (atlas_id,))
    for i, ln in enumerate(lines, start=1):
        item = (ln.get("ITEM") or "").strip()
        if not item or item.lower() in ("item", "code", "article"):
            continue
        qty = float(dec(ln.get("QTY")))
        frac = float(dec(ln.get("FRAC")))
        pack = float(dec(ln.get("PACK"), "1")) or 1
        price = float(dec(ln.get("PRICE")))
        disc = float(dec(ln.get("DISCOUNT")))
        vatpct = float(dec(ln.get("VAT")))
        total_qty = float(dec(ln.get("ALLQTY"))) if ln.get("ALLQTY") else qty * pack + frac
        line_total = float(dec(ln.get("TOTAL"))) if ln.get("TOTAL") else total_qty * price
        cur.execute(
            """
            INSERT INTO sales_order_lines (
              id, sales_order_id, line_no, item_code, description, qty, frac, pack, price,
              discount_pct, discount2_pct, total_qty, vat_pct, line_total, sort_order, source_id
            ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,0,%s,%s,%s,%s,%s)
            """,
            (
                uid(),
                atlas_id,
                i,
                item[:64],
                (ln.get("EXTRANOTE") or "")[:500] or None,
                qty,
                frac,
                pack,
                price,
                disc,
                total_qty,
                vatpct,
                line_total,
                i,
                (ln.get("ID") or ln.get("\ufeffID") or "")[:64] or None,
            ),
        )


def insert_purchase_lines(cur, atlas_id: str, lines: list[dict]):
    cur.execute("DELETE FROM purchase_order_lines WHERE purchase_order_id=%s", (atlas_id,))
    for i, ln in enumerate(lines, start=1):
        item = (ln.get("ITEM") or "").strip()
        if not item or item.lower() in ("item", "code", "article"):
            continue
        qty = float(dec(ln.get("QTY")))
        frac = float(dec(ln.get("FRAC")))
        pack = float(dec(ln.get("PACK"), "1")) or 1
        price = float(dec(ln.get("PRICE")))
        disc = float(dec(ln.get("DISCOUNT")))
        vatpct = float(dec(ln.get("VAT")))
        total_qty = float(dec(ln.get("ALLQTY"))) if ln.get("ALLQTY") else qty * pack + frac
        line_total = float(dec(ln.get("TOTAL"))) if ln.get("TOTAL") else total_qty * price
        cur.execute(
            """
            INSERT INTO purchase_order_lines (
              id, purchase_order_id, line_no, item_code, description, qty, frac, pack, price,
              discount_pct, total_qty, vat_pct, line_total, sort_order, source_id
            ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
            """,
            (
                uid(),
                atlas_id,
                i,
                item[:64],
                (ln.get("EXTRANOTE") or "")[:500] or None,
                qty,
                frac,
                pack,
                price,
                disc,
                total_qty,
                vatpct,
                line_total,
                i,
                (ln.get("ID") or ln.get("\ufeffID") or "")[:64] or None,
            ),
        )


def amounts_from_items(lines: list[dict]) -> tuple[float, float, float, float]:
    subtotal = Decimal("0")
    vat_amt = Decimal("0")
    discount = Decimal("0")
    for ln in lines:
        subtotal += dec(ln.get("NOVTOTAL")) if ln.get("NOVTOTAL") else dec(ln.get("TOTAL"))
        vat_amt += dec(ln.get("VATAMOUNT"))
        discount += dec(ln.get("DISCOUNT"))
    net = subtotal + vat_amt
    return float(subtotal), float(vat_amt), float(discount), float(net)


def upsert_trade_doc(
    cur,
    *,
    family: str,
    doc_type: str,
    src_id: str,
    ftype: int,
    status: str,
    order_date: str | None,
    party_sid: str,
    acct_id: str,
    inv_acct,
    vat_acct,
    currency_id,
    rate: float,
    note,
    subtotal: float,
    vat_amt: float,
    discount_amt: float,
    net_amt: float,
    posted_jid,
    posted_at,
    posted_by,
    lines: list[dict],
    existing_by_src: dict[str, str],
    stats: dict,
):
    atlas_id = existing_by_src.get(src_id)
    doc_no = src_id[-16:]
    if family == "sales":
        if atlas_id:
            stats["sales_update"] += 1
            cur.execute(
                """
                UPDATE sales_orders SET
                  doc_type=%s, status=%s, doc_no=%s, order_date=%s, due_date=%s,
                  customer_account_id=%s, customer_code=%s, currency_id=%s, curr_rate=%s,
                  inv_account_id=%s, vat_account_id=%s, note=%s,
                  subtotal=%s, vat_amt=%s, discount_amt=%s, tax_amt=0, net_amt=%s,
                  source_ftype=%s,
                  posted_journal_id=COALESCE(%s, posted_journal_id),
                  posted_at=COALESCE(%s, posted_at),
                  posted_by=COALESCE(%s, posted_by)
                WHERE id=%s
                """,
                (
                    doc_type,
                    status,
                    doc_no,
                    order_date,
                    order_date,
                    acct_id,
                    party_sid,
                    currency_id,
                    rate,
                    inv_acct,
                    vat_acct,
                    note,
                    subtotal,
                    vat_amt,
                    discount_amt,
                    net_amt,
                    ftype,
                    posted_jid,
                    posted_at,
                    posted_by,
                    atlas_id,
                ),
            )
        else:
            stats["sales_insert"] += 1
            atlas_id = uid()
            existing_by_src[src_id] = atlas_id
            cur.execute(
                """
                INSERT INTO sales_orders (
                  id, doc_type, status, doc_no, order_date, due_date,
                  customer_account_id, customer_code, currency_id, curr_rate,
                  inv_account_id, vat_account_id, note,
                  subtotal, vat_amt, discount_amt, tax_amt, net_amt,
                  source_id, source_ftype, posted_journal_id, posted_at, posted_by, created_by
                ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,0,%s,%s,%s,%s,%s,%s,'minerva-import')
                """,
                (
                    atlas_id,
                    doc_type,
                    status,
                    doc_no,
                    order_date,
                    order_date,
                    acct_id,
                    party_sid,
                    currency_id,
                    rate,
                    inv_acct,
                    vat_acct,
                    note,
                    subtotal,
                    vat_amt,
                    discount_amt,
                    net_amt,
                    src_id,
                    ftype,
                    posted_jid,
                    posted_at,
                    posted_by,
                ),
            )
        insert_sales_lines(cur, atlas_id, lines)
    else:
        if atlas_id:
            stats["purchase_update"] += 1
            cur.execute(
                """
                UPDATE purchase_orders SET
                  doc_type=%s, status=%s, doc_no=%s, order_date=%s, due_date=%s,
                  supplier_account_id=%s, supplier_code=%s, currency_id=%s, curr_rate=%s,
                  inv_account_id=%s, vat_account_id=%s, note=%s,
                  subtotal=%s, vat_amt=%s, discount_amt=%s, tax_amt=0, net_amt=%s,
                  source_ftype=%s,
                  posted_journal_id=COALESCE(%s, posted_journal_id),
                  posted_at=COALESCE(%s, posted_at),
                  posted_by=COALESCE(%s, posted_by)
                WHERE id=%s
                """,
                (
                    doc_type,
                    status,
                    doc_no,
                    order_date,
                    order_date,
                    acct_id,
                    party_sid,
                    currency_id,
                    rate,
                    inv_acct,
                    vat_acct,
                    note,
                    subtotal,
                    vat_amt,
                    discount_amt,
                    net_amt,
                    ftype,
                    posted_jid,
                    posted_at,
                    posted_by,
                    atlas_id,
                ),
            )
        else:
            stats["purchase_insert"] += 1
            atlas_id = uid()
            existing_by_src[src_id] = atlas_id
            cur.execute(
                """
                INSERT INTO purchase_orders (
                  id, doc_type, status, doc_no, order_date, due_date,
                  supplier_account_id, supplier_code, currency_id, curr_rate,
                  inv_account_id, vat_account_id, note,
                  subtotal, vat_amt, discount_amt, tax_amt, net_amt,
                  source_id, source_ftype, posted_journal_id, posted_at, posted_by, created_by
                ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,0,%s,%s,%s,%s,%s,%s,'minerva-import')
                """,
                (
                    atlas_id,
                    doc_type,
                    status,
                    doc_no,
                    order_date,
                    order_date,
                    acct_id,
                    party_sid,
                    currency_id,
                    rate,
                    inv_acct,
                    vat_acct,
                    note,
                    subtotal,
                    vat_amt,
                    discount_amt,
                    net_amt,
                    src_id,
                    ftype,
                    posted_jid,
                    posted_at,
                    posted_by,
                ),
            )
        insert_purchase_lines(cur, atlas_id, lines)
    return atlas_id


def load_mv_journal_ids(cur) -> set[int]:
    cur.execute("SELECT DISTINCT journal_id FROM account_movements")
    return {int(r[0]) for r in cur.fetchall() if r[0] is not None}


def import_trade_from_saccount(cur, accounts, currencies, jmap, items_by_mid, cn, mv_journal_ids: set[int]):
    path = CSV_DIR / "SACCOUNT.csv"
    if not path.exists():
        print("MISSING", path)
        return set()

    groups: dict[str, dict] = {}
    print("Scanning SACCOUNT for trade ATYPE 1–4…")
    with path.open(newline="", encoding="utf-8-sig", errors="replace") as f:
        r = csv.DictReader(f)
        for row in r:
            try:
                atype = int(float((row.get("ATYPE") or "").strip() or "nan"))
            except ValueError:
                continue
            if atype not in ATYPE_TRADE:
                continue
            tn = (row.get("TRANSNO") or "").strip()
            if not tn:
                continue
            try:
                jid = int(float(row.get("JID") or 0))
            except ValueError:
                jid = 0
            if tn not in groups:
                groups[tn] = {
                    "atype": atype,
                    "jid": jid,
                    "date": parse_date(row.get("ADATE")),
                    "note": (row.get("NOTE") or "")[:2000] or None,
                    "curr": (row.get("CURRID") or "").strip().upper(),
                    "rate": float(dec(row.get("CURRVAL"), "1")),
                    "sids": [],
                }
            g = groups[tn]
            if jid and not g["jid"]:
                g["jid"] = jid
            sid = (row.get("SID") or "").strip()
            g["sids"].append((sid, dec(row.get("SDEBIT")), dec(row.get("SCREDIT"))))

    print(f"  trade groups: {len(groups)}")
    cur.execute("SELECT id, source_id FROM sales_orders WHERE source_id IS NOT NULL")
    sales_existing = {str(s): str(i) for i, s in cur.fetchall()}
    cur.execute("SELECT id, source_id FROM purchase_orders WHERE source_id IS NOT NULL")
    purch_existing = {str(s): str(i) for i, s in cur.fetchall()}

    stats = defaultdict(int)
    now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    done_ids: set[str] = set()

    for tn, g in groups.items():
        atype = g["atype"]
        doc_type, family = ATYPE_TRADE[atype]
        party, inv, vat = pick_party_and_gl(g["sids"], atype)
        if not party or party not in accounts:
            stats["skip_party"] += 1
            continue
        # Prefer TRANSNO→journal_id from account_movements (canonical)
        jid = jmap.get(tn) or g["jid"] or None
        linked = tn in jmap
        if not linked and jid:
            # same dump: SACCOUNT.JID == movements.journal_id
            linked = jid in mv_journal_ids

        status = "confirmed" if linked else "draft"
        lines = items_by_mid.get(tn, [])
        subtotal, vat_amt, discount_amt, net_amt = amounts_from_items(lines)
        if net_amt == 0:
            # fallback: party line amount
            for sid, debit, credit in g["sids"]:
                if sid == party:
                    net_amt = float(debit if debit > 0 else credit)
                    break
        currency_id = currencies.get(g["curr"]) or currencies.get("USD")
        existing = sales_existing if family == "sales" else purch_existing
        atlas_id = upsert_trade_doc(
            cur,
            family=family,
            doc_type=doc_type,
            src_id=tn,
            ftype=atype,
            status=status,
            order_date=g["date"],
            party_sid=party,
            acct_id=accounts[party],
            inv_acct=accounts.get(inv) if inv else None,
            vat_acct=accounts.get(vat) if vat else None,
            currency_id=currency_id,
            rate=g["rate"],
            note=g["note"],
            subtotal=subtotal,
            vat_amt=vat_amt,
            discount_amt=discount_amt,
            net_amt=net_amt,
            posted_jid=jid if linked else None,
            posted_at=now if linked else None,
            posted_by="minerva-import" if linked else None,
            lines=lines,
            existing_by_src=existing,
            stats=stats,
        )
        done_ids.add(tn)
        done = stats["sales_insert"] + stats["purchase_insert"] + stats["sales_update"] + stats["purchase_update"]
        if done <= 3:
            print(f"  sample {family} {doc_type} {tn} -> {atlas_id} jid={jid if linked else None}")
        if done % 500 == 0:
            cn.commit()
            print(f"  trade docs processed {done}")

    cn.commit()
    print("TRADE import stats:", dict(stats))
    return done_ids


def import_commitments_from_items(cur, accounts, currencies, items_by_mid, skip_ids: set[str], cn):
    """Draft FO/OR from ITEMS FTYPE 12/13 not already imported as trade docs."""
    groups: dict[str, dict] = {}
    for mid, lines in items_by_mid.items():
        if mid in skip_ids:
            continue
        try:
            ftype = int(float((lines[0].get("FTYPE") or "").strip() or "nan"))
        except ValueError:
            continue
        if ftype not in FTYPE_COMMITMENT:
            continue
        groups[mid] = {"ftype": ftype, "lines": lines}

    print(f"Commitment FO/OR candidates: {len(groups)}")
    cur.execute("SELECT id, source_id FROM sales_orders WHERE source_id IS NOT NULL")
    sales_existing = {str(s): str(i) for i, s in cur.fetchall()}
    cur.execute("SELECT id, source_id FROM purchase_orders WHERE source_id IS NOT NULL")
    purch_existing = {str(s): str(i) for i, s in cur.fetchall()}
    stats = defaultdict(int)

    for mid, g in groups.items():
        ftype = g["ftype"]
        doc_type, family = FTYPE_COMMITMENT[ftype]
        lines = g["lines"]
        party = (lines[0].get("SID") or "").strip()
        if not party or party not in accounts:
            stats["skip_party"] += 1
            continue
        order_date = parse_date(lines[0].get("FDATE"))
        curr = (lines[0].get("CURRID") or "").strip().upper()
        rate = float(dec(lines[0].get("CURRVAL"), "1"))
        subtotal, vat_amt, discount_amt, net_amt = amounts_from_items(lines)
        existing = sales_existing if family == "sales" else purch_existing
        upsert_trade_doc(
            cur,
            family=family,
            doc_type=doc_type,
            src_id=mid,
            ftype=ftype,
            status="draft",
            order_date=order_date,
            party_sid=party,
            acct_id=accounts[party],
            inv_acct=None,
            vat_acct=None,
            currency_id=currencies.get(curr) or currencies.get("USD"),
            rate=rate,
            note=None,
            subtotal=subtotal,
            vat_amt=vat_amt,
            discount_amt=discount_amt,
            net_amt=net_amt,
            posted_jid=None,
            posted_at=None,
            posted_by=None,
            lines=lines,
            existing_by_src=existing,
            stats=stats,
        )
        done = stats["sales_insert"] + stats["purchase_insert"] + stats["sales_update"] + stats["purchase_update"]
        if done % 500 == 0 and done:
            cn.commit()
            print(f"  commitments processed {done}")
    cn.commit()
    print("COMMITMENT import stats:", dict(stats))


def import_vouchers(cur, accounts, jmap, cn, mv_journal_ids: set[int]):
    path = CSV_DIR / "SACCOUNT.csv"
    groups: dict[str, dict] = {}
    print("Scanning SACCOUNT for vouchers ATYPE 5–10…")
    with path.open(newline="", encoding="utf-8-sig", errors="replace") as f:
        r = csv.DictReader(f)
        for row in r:
            try:
                atype = int(float((row.get("ATYPE") or "").strip() or "nan"))
            except ValueError:
                continue
            if atype not in ATYPE_VOUCHER:
                continue
            tn = (row.get("TRANSNO") or "").strip()
            if not tn:
                continue
            try:
                jid = int(float(row.get("JID") or 0))
            except ValueError:
                jid = 0
            if tn not in groups:
                groups[tn] = {
                    "atype": atype,
                    "jid": jid,
                    "date": parse_date(row.get("ADATE")),
                    "note": (row.get("NOTE") or "")[:500] or None,
                    "ref": (row.get("REF") or "")[:64] or None,
                    "amount": Decimal("0"),
                    "sids": [],
                }
            g = groups[tn]
            if jid and not g["jid"]:
                g["jid"] = jid
            sid = (row.get("SID") or "").strip()
            debit = dec(row.get("SDEBIT"))
            credit = dec(row.get("SCREDIT"))
            amt = debit if debit > 0 else credit
            if amt > g["amount"]:
                g["amount"] = amt
            g["sids"].append((sid, debit, credit))

    print(f"  voucher groups: {len(groups)}")
    cur.execute("SELECT id, source_id FROM vouchers WHERE source_id IS NOT NULL")
    existing_by_src = {str(src): str(id_) for id_, src in cur.fetchall()}
    stats = defaultdict(int)
    now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    for tn, g in groups.items():
        party_sid = cash_sid = None
        for sid, debit, credit in g["sids"]:
            if sid.startswith("4") and party_sid is None:
                party_sid = sid
            if (sid.startswith("53") or sid.startswith("51") or sid.startswith("5")) and cash_sid is None:
                cash_sid = sid
        if not party_sid:
            for sid, _, _ in g["sids"]:
                if not (sid.startswith("53") or sid.startswith("51")):
                    party_sid = sid
                    break
        if not cash_sid:
            for sid, _, _ in g["sids"]:
                if sid != party_sid:
                    cash_sid = sid
                    break
        if not party_sid or party_sid not in accounts:
            stats["skip_party"] += 1
            continue

        jid = jmap.get(tn) or g["jid"] or None
        linked = tn in jmap or (bool(jid) and jid in mv_journal_ids)
        if tn in jmap:
            jid = jmap[tn]

        doc_type = ATYPE_VOUCHER[g["atype"]]
        status = "confirmed" if linked else "draft"
        cash_id = accounts.get(cash_sid) if cash_sid else None
        existing_id = existing_by_src.get(tn)
        if existing_id:
            stats["update"] += 1
            cur.execute(
                """
                UPDATE vouchers SET
                  doc_type=%s, status=%s, voucher_date=%s, party_account_id=%s, party_code=%s,
                  cash_account_id=COALESCE(%s, cash_account_id), amount=%s, note=%s, ref_no=%s,
                  source_atype=%s,
                  posted_journal_id=COALESCE(%s, posted_journal_id),
                  posted_at=COALESCE(%s, posted_at),
                  posted_by=COALESCE(posted_by, 'minerva-import')
                WHERE id=%s
                """,
                (
                    doc_type,
                    status,
                    g["date"],
                    accounts[party_sid],
                    party_sid,
                    cash_id,
                    float(g["amount"]),
                    g["note"],
                    g["ref"],
                    g["atype"],
                    jid if linked else None,
                    now if linked else None,
                    existing_id,
                ),
            )
        else:
            stats["insert"] += 1
            new_id = uid()
            existing_by_src[tn] = new_id
            cur.execute(
                """
                INSERT INTO vouchers (
                  id, doc_type, status, doc_no, ref_no, voucher_date,
                  party_account_id, party_code, cash_account_id, amount, note,
                  source_id, source_atype, posted_journal_id, posted_at, posted_by, created_by
                ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'minerva-import','minerva-import')
                """,
                (
                    new_id,
                    doc_type,
                    status,
                    tn[-16:],
                    g["ref"],
                    g["date"],
                    accounts[party_sid],
                    party_sid,
                    cash_id,
                    float(g["amount"]),
                    g["note"],
                    tn,
                    g["atype"],
                    jid if linked else None,
                    now if linked else None,
                ),
            )
        done = stats["insert"] + stats["update"]
        if done % 1000 == 0:
            cn.commit()
            print(f"  vouchers processed {done}/{len(groups)}")
    cn.commit()
    print("VOUCHER import stats:", dict(stats), "groups", len(groups))


def import_journals_from_saccount(cur, accounts, cn, mv_journal_ids: set[int]):
    """Build gl_journals from SACCOUNT ATYPE 11/14/15 grouped by JID; snapshot movement lines."""
    path = CSV_DIR / "SACCOUNT.csv"
    groups: dict[int, dict] = {}
    print("Scanning SACCOUNT for journals ATYPE 11/14/15…")
    with path.open(newline="", encoding="utf-8-sig", errors="replace") as f:
        r = csv.DictReader(f)
        for row in r:
            try:
                atype = int(float((row.get("ATYPE") or "").strip() or "nan"))
            except ValueError:
                continue
            if atype not in ATYPE_JOURNAL:
                continue
            try:
                jid = int(float(row.get("JID") or 0))
            except ValueError:
                continue
            if not jid:
                continue
            if jid not in groups:
                groups[jid] = {
                    "atype": atype,
                    "date": parse_date(row.get("ADATE")),
                    "tn": (row.get("TRANSNO") or "").strip() or None,
                    "note": (row.get("NOTE") or "")[:500] or None,
                }
    print(f"  journal groups: {len(groups)}")
    # Only load lines for journals that exist in movements
    linkable = [j for j in groups if j in mv_journal_ids]
    mv_lines: dict[int, list[tuple]] = defaultdict(list)
    chunk = 800
    for i in range(0, len(linkable), chunk):
        part = linkable[i : i + chunk]
        ph = ",".join(["%s"] * len(part))
        cur.execute(
            f"""
            SELECT journal_id, account_id, account_code, debit, credit, note
            FROM account_movements
            WHERE journal_id IN ({ph})
            ORDER BY journal_id, id
            """,
            tuple(part),
        )
        for journal_id, aid, acode, debit, credit, note in cur.fetchall():
            mv_lines[int(journal_id)].append((aid, acode, debit, credit, note))
        print(f"  loaded movement lines {i + len(part)}/{len(linkable)}")

    cur.execute("SELECT id, source_id FROM gl_journals WHERE source_id IS NOT NULL")
    existing_by_src = {str(src): str(id_) for id_, src in cur.fetchall()}
    stats = defaultdict(int)
    now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    for n, (jid, g) in enumerate(groups.items(), start=1):
        src = str(jid)
        doc_type = ATYPE_JOURNAL[g["atype"]]
        linked = jid in mv_journal_ids
        status = "confirmed" if linked else "draft"
        atlas_id = existing_by_src.get(src)
        if atlas_id:
            stats["update"] += 1
            cur.execute(
                """
                UPDATE gl_journals SET
                  doc_type=%s, entry_mode=%s, status=%s, doc_no=%s, journal_date=%s, note=%s,
                  source_atype=%s,
                  posted_journal_id=COALESCE(%s, posted_journal_id),
                  posted_at=COALESCE(%s, posted_at),
                  posted_by=COALESCE(posted_by, 'minerva-import')
                WHERE id=%s
                """,
                (
                    doc_type,
                    doc_type,
                    status,
                    (g["tn"] or src)[:32],
                    g["date"],
                    g["note"],
                    g["atype"],
                    jid if linked else None,
                    now if linked else None,
                    atlas_id,
                ),
            )
        else:
            stats["insert"] += 1
            atlas_id = uid()
            existing_by_src[src] = atlas_id
            cur.execute(
                """
                INSERT INTO gl_journals (
                  id, doc_type, entry_mode, status, doc_no, journal_date, note,
                  source_id, source_atype, posted_journal_id, posted_at, posted_by, created_by
                ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'minerva-import','minerva-import')
                """,
                (
                    atlas_id,
                    doc_type,
                    doc_type,
                    status,
                    (g["tn"] or src)[:32],
                    g["date"],
                    g["note"],
                    src,
                    g["atype"],
                    jid if linked else None,
                    now if linked else None,
                ),
            )

        cur.execute("DELETE FROM gl_journal_lines WHERE journal_id=%s", (atlas_id,))
        line_no = 0
        for aid, acode, debit, credit, note in mv_lines.get(jid, []):
            if not aid:
                if acode and str(acode) in accounts:
                    aid = accounts[str(acode)]
                else:
                    continue
            if not acode:
                continue
            line_no += 1
            cur.execute(
                """
                INSERT INTO gl_journal_lines
                  (id, journal_id, line_no, account_id, account_code, debit, credit, note)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s)
                """,
                (uid(), atlas_id, line_no, aid, acode, float(debit or 0), float(credit or 0), (note or None)),
            )
        if line_no:
            stats["with_lines"] += 1
        if n % 500 == 0:
            cn.commit()
            print(f"  journals processed {n}/{len(groups)}")
    cn.commit()
    print("JOURNAL import stats:", dict(stats))


def main():
    if not CSV_DIR.exists():
        print("CSV_DIR missing", CSV_DIR)
        sys.exit(1)

    cn = mysql.connector.connect(**DB)
    cn.autocommit = False
    cur = cn.cursor()
    try:
        print("Ensuring schema / maps…")
        print("CSV_DIR", CSV_DIR)
        ensure_schema(cur)
        for table in ("purchase_orders", "vouchers", "gl_journals"):
            cur.execute(f"SHOW TABLES LIKE '{table}'")
            if not cur.fetchone():
                print(f"ERROR: {table} missing — start ATLAS API once to create schemas")
                sys.exit(1)

        accounts = load_accounts(cur)
        currencies = load_currencies(cur)
        print(f"Accounts {len(accounts)}, currencies {len(currencies)}")
        print("Building TRANSNO→journal map from account_movements…")
        jmap = journal_by_transno(cur)
        print(f"  trans_no keys: {len(jmap)}")
        print("Loading distinct movement journal_ids…")
        mv_journal_ids = load_mv_journal_ids(cur)
        print(f"  journal_ids: {len(mv_journal_ids)}")

        items_by_mid = load_items_by_mid()

        print("=== TRADE DOCS (SACCOUNT ATYPE 1–4 + ITEMS) ===")
        trade_ids = import_trade_from_saccount(
            cur, accounts, currencies, jmap, items_by_mid, cn, mv_journal_ids
        )

        print("=== COMMITMENTS (ITEMS FTYPE 12/13 draft) ===")
        import_commitments_from_items(cur, accounts, currencies, items_by_mid, trade_ids, cn)

        print("=== VOUCHERS (SACCOUNT ATYPE 5–10) ===")
        import_vouchers(cur, accounts, jmap, cn, mv_journal_ids)

        print("=== JOURNALS (SACCOUNT ATYPE 11/14/15) ===")
        import_journals_from_saccount(cur, accounts, cn, mv_journal_ids)

        for label, sql in [
            ("sales docs", "SELECT doc_type, status, COUNT(*) FROM sales_orders WHERE source_id IS NOT NULL GROUP BY doc_type, status"),
            ("purchase docs", "SELECT doc_type, status, COUNT(*) FROM purchase_orders WHERE source_id IS NOT NULL GROUP BY doc_type, status"),
            ("vouchers", "SELECT doc_type, status, COUNT(*) FROM vouchers WHERE source_id IS NOT NULL GROUP BY doc_type, status"),
            ("journals", "SELECT doc_type, status, COUNT(*) FROM gl_journals WHERE source_id IS NOT NULL GROUP BY doc_type, status"),
            (
                "sales linked",
                "SELECT COUNT(*) FROM sales_orders WHERE source_id IS NOT NULL AND posted_journal_id IS NOT NULL",
            ),
            (
                "purchase linked",
                "SELECT COUNT(*) FROM purchase_orders WHERE source_id IS NOT NULL AND posted_journal_id IS NOT NULL",
            ),
            (
                "voucher linked",
                "SELECT COUNT(*) FROM vouchers WHERE source_id IS NOT NULL AND posted_journal_id IS NOT NULL",
            ),
            (
                "journal linked",
                "SELECT COUNT(*) FROM gl_journals WHERE source_id IS NOT NULL AND posted_journal_id IS NOT NULL",
            ),
            ("journal lines", "SELECT COUNT(*) FROM gl_journal_lines"),
            ("mv count", "SELECT COUNT(*) FROM account_movements"),
        ]:
            cur.execute(sql)
            print(label, cur.fetchall())

        print("DONE — no account_movements rows inserted by this import.")
    except Exception:
        cn.rollback()
        raise
    finally:
        cur.close()
        cn.close()


if __name__ == "__main__":
    main()
