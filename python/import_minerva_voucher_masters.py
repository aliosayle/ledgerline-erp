"""
Idempotent import of Minerva voucher masters into ATLAS MariaDB.

Sources:
  - transaction_scopes (YESNO): always from COFU via ALIOSS
  - jobs / departments / contacts: ODBC --source cofu|lub|fer
    COFU JOB/MGROUP/CONTACTLIST require DOLLYSOFT (env MINERVA_IB_ADMIN_*)

Usage:
  python python/import_minerva_voucher_masters.py --source lub
  set MINERVA_IB_ADMIN_USER=DOLLYSOFT
  set MINERVA_IB_ADMIN_PASSWORD=...
  python python/import_minerva_voucher_masters.py --source cofu
"""
from __future__ import annotations

import argparse
import os
import uuid
from typing import Any

import pymysql
import pyodbc

CLIENT = os.environ.get("MINERVA_IB_CLIENT", r"C:\Windows\System32\ibclient64.dll")
DRIVER = "{Devart ODBC Driver for InterBase}"

SOURCES = {
    "cofu": {
        "host": "100.200.10.1",
        "db": r"D:\dolly2008\COFU2026.DOL",
        "user_env": "MINERVA_IB_ADMIN_USER",
        "pass_env": "MINERVA_IB_ADMIN_PASSWORD",
        "default_user": "ALIOSS",
        "default_pass": "Ali@123",
    },
    "lub": {
        "host": "100.200.10.1",
        "db": r"D:\dolly2008\Lub2016.dol",
        "default_user": "ALIOSS",
        "default_pass": "Ali@123",
    },
    "fer": {
        "host": "100.200.2.1",
        "db": r"D:\dolly2008\fer2015.dol",
        "default_user": "ALIOSS",
        "default_pass": "Ali@123",
    },
}


def atlas_conn():
    return pymysql.connect(
        host=os.environ.get("DB_HOST", "localhost"),
        port=int(os.environ.get("DB_PORT", "3306")),
        user=os.environ.get("DB_USER", "root"),
        password=os.environ.get("DB_PASSWORD", "goldfish"),
        database=os.environ.get("DB_NAME", "ledgerline_erp"),
        charset="utf8mb4",
        autocommit=True,
    )


def ib_connect(source: str, admin: bool = False):
    cfg = SOURCES[source]
    if admin or source == "cofu":
        user = os.environ.get(cfg.get("user_env", ""), "") or (
            os.environ.get("MINERVA_IB_ADMIN_USER") if admin or source == "cofu" else ""
        )
        pw = os.environ.get(cfg.get("pass_env", ""), "") or os.environ.get(
            "MINERVA_IB_ADMIN_PASSWORD", ""
        )
        if not user or not pw:
            # For cofu masters we need elevated user; for YESNO ALIOSS is enough
            user = cfg["default_user"]
            pw = cfg["default_pass"]
        if admin:
            user = os.environ.get("MINERVA_IB_ADMIN_USER") or user
            pw = os.environ.get("MINERVA_IB_ADMIN_PASSWORD") or pw
    else:
        user = cfg["default_user"]
        pw = cfg["default_pass"]
    cs = (
        f"DRIVER={DRIVER};Data Source={cfg['host']};Database={cfg['db']};"
        f"User ID={user};Password={pw};Client Library={CLIENT};"
    )
    return pyodbc.connect(cs, timeout=30), user


def ensure_schema(cur) -> None:
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS jobs (
          id CHAR(36) PRIMARY KEY,
          code VARCHAR(64) NULL,
          name VARCHAR(255) NOT NULL,
          notes VARCHAR(500) NULL,
          budget_income DECIMAL(18,4) NULL,
          budget_expense DECIMAL(18,4) NULL,
          start_date DATE NULL,
          end_date DATE NULL,
          perc DECIMAL(18,4) NULL,
          is_active TINYINT(1) NOT NULL DEFAULT 1,
          source_id VARCHAR(64) NULL,
          source_system VARCHAR(32) NULL,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uq_jobs_source (source_system, source_id),
          KEY idx_jobs_name (name)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        """
    )
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS departments (
          id CHAR(36) PRIMARY KEY,
          code VARCHAR(64) NULL,
          name VARCHAR(255) NOT NULL,
          notes VARCHAR(500) NULL,
          budget_income DECIMAL(18,4) NULL,
          budget_expense DECIMAL(18,4) NULL,
          perc DECIMAL(18,4) NULL,
          cat1 VARCHAR(100) NULL,
          cat2 VARCHAR(100) NULL,
          cat3 VARCHAR(100) NULL,
          is_active TINYINT(1) NOT NULL DEFAULT 1,
          source_id VARCHAR(64) NULL,
          source_system VARCHAR(32) NULL,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uq_departments_source (source_system, source_id),
          KEY idx_departments_name (name)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        """
    )
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS contacts (
          id CHAR(36) PRIMARY KEY,
          code VARCHAR(64) NULL,
          name VARCHAR(255) NOT NULL,
          company VARCHAR(255) NULL,
          job_descr VARCHAR(255) NULL,
          work_phone VARCHAR(64) NULL,
          home_phone VARCHAR(64) NULL,
          cell VARCHAR(64) NULL,
          email VARCHAR(255) NULL,
          address1 VARCHAR(255) NULL,
          address2 VARCHAR(255) NULL,
          fax VARCHAR(64) NULL,
          po_box VARCHAR(64) NULL,
          notes VARCHAR(500) NULL,
          is_active TINYINT(1) NOT NULL DEFAULT 1,
          source_id VARCHAR(64) NULL,
          source_system VARCHAR(32) NULL,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uq_contacts_source (source_system, source_id),
          KEY idx_contacts_name (name)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        """
    )
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS transaction_scopes (
          id CHAR(36) PRIMARY KEY,
          code VARCHAR(64) NOT NULL,
          name VARCHAR(255) NOT NULL,
          notes VARCHAR(500) NULL,
          is_active TINYINT(1) NOT NULL DEFAULT 1,
          source_id VARCHAR(64) NULL,
          source_system VARCHAR(32) NULL,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uq_txn_scopes_code (code)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        """
    )


def upsert_scope(cur, code: str, name: str | None = None) -> str:
    code = code.strip().upper()
    cur.execute("SELECT id FROM transaction_scopes WHERE code=%s", (code,))
    row = cur.fetchone()
    if row:
        cur.execute(
            "UPDATE transaction_scopes SET name=%s, source_system=%s, is_active=1 WHERE id=%s",
            (name or code, "minerva", row[0]),
        )
        return row[0]
    nid = str(uuid.uuid4())
    cur.execute(
        """
        INSERT INTO transaction_scopes (id, code, name, source_id, source_system, is_active)
        VALUES (%s,%s,%s,%s,%s,1)
        """,
        (nid, code, name or code, code, "minerva"),
    )
    return nid


def upsert_named(
    cur,
    table: str,
    source_id: str,
    name: str,
    code: str | None = None,
    extra_cols: dict[str, Any] | None = None,
) -> str:
    source_system = "minerva"
    cur.execute(
        f"SELECT id FROM {table} WHERE source_system=%s AND source_id=%s",
        (source_system, str(source_id)),
    )
    row = cur.fetchone()
    extras = extra_cols or {}
    if row:
        sets = ["name=%s", "code=%s", "is_active=1"]
        params: list[Any] = [name, code or str(source_id)]
        for k, v in extras.items():
            sets.append(f"{k}=%s")
            params.append(v)
        params.append(row[0])
        cur.execute(f"UPDATE {table} SET {', '.join(sets)} WHERE id=%s", params)
        return row[0]
    nid = str(uuid.uuid4())
    cols = ["id", "code", "name", "source_id", "source_system", "is_active"]
    vals = [nid, code or str(source_id), name, str(source_id), source_system, 1]
    for k, v in extras.items():
        cols.append(k)
        vals.append(v)
    ph = ",".join(["%s"] * len(cols))
    cur.execute(
        f"INSERT INTO {table} ({', '.join(cols)}) VALUES ({ph})",
        vals,
    )
    return nid


def import_yesno(cur) -> int:
    cn, user = ib_connect("cofu", admin=False)
    ib = cn.cursor()
    ib.execute(
        "SELECT YESNO, COUNT(*) FROM SACCOUNT WHERE YESNO IS NOT NULL GROUP BY YESNO"
    )
    rows = ib.fetchall()
    cn.close()
    n = 0
    for r in rows:
        code = str(r[0]).strip()
        if not code:
            continue
        upsert_scope(cur, code, code)
        n += 1
        print(f"  YESNO {code} count={r[1]}")
    # screenshot / known seeds
    for code in ("ALL", "NOM"):
        upsert_scope(cur, code, code)
    print(f"transaction_scopes imported via {user}: {n} (+seeds)")
    return n


def fetch_table(source: str, table: str, admin: bool):
    cn, user = ib_connect(source, admin=admin)
    ib = cn.cursor()
    ib.execute(f"SELECT * FROM {table}")
    cols = [c[0] for c in ib.description]
    rows = ib.fetchall()
    cn.close()
    print(f"  read {table} via {user}: {len(rows)}")
    out = []
    for r in rows:
        rec = {}
        for i, c in enumerate(cols):
            v = r[i]
            if isinstance(v, str):
                v = v.strip()
            rec[c] = v
        out.append(rec)
    return out


def import_jobs(cur, source: str, admin: bool) -> int:
    rows = fetch_table(source, "JOB", admin=admin)
    n = 0
    for r in rows:
        name = (r.get("JOB") or "").strip() if r.get("JOB") is not None else ""
        if not name:
            continue
        sid = r.get("ID")
        upsert_named(
            cur,
            "jobs",
            str(sid),
            name,
            code=str(sid),
            extra_cols={
                "budget_income": r.get("BUGETINCOM"),
                "budget_expense": r.get("BUDGETEXP"),
                "start_date": r.get("STARTDATE"),
                "end_date": r.get("ENDDATE"),
                "perc": r.get("PERC"),
                "notes": r.get("NOTE"),
            },
        )
        n += 1
    return n


def import_departments(cur, source: str, admin: bool) -> int:
    rows = fetch_table(source, "MGROUP", admin=admin)
    n = 0
    for r in rows:
        name = (r.get("MGROUP") or "").strip() if r.get("MGROUP") is not None else ""
        if not name:
            continue
        sid = r.get("ID")
        upsert_named(
            cur,
            "departments",
            str(sid),
            name,
            code=str(sid),
            extra_cols={
                "budget_income": r.get("BUDGETINCOM"),
                "budget_expense": r.get("BUDGETEXP"),
                "perc": r.get("PERC"),
                "cat1": r.get("CAT1"),
                "cat2": r.get("CAT2"),
                "cat3": r.get("CAT3"),
            },
        )
        n += 1
    return n


def import_contacts(cur, source: str, admin: bool) -> int:
    rows = fetch_table(source, "CONTACTLIST", admin=admin)
    n = 0
    for r in rows:
        name = (r.get("NAME") or "").strip() if r.get("NAME") is not None else ""
        if not name:
            continue
        sid = r.get("ID")
        upsert_named(
            cur,
            "contacts",
            str(sid),
            name,
            code=str(sid),
            extra_cols={
                "company": r.get("COMPANY"),
                "job_descr": r.get("JOBDESCR"),
                "work_phone": r.get("WPHONE"),
                "home_phone": r.get("HPHONE"),
                "cell": r.get("CELL"),
                "email": r.get("EMAIL"),
                "address1": r.get("ADDRESS1"),
                "address2": r.get("ADDRESS2"),
                "fax": r.get("FAX"),
                "po_box": r.get("POBOX"),
                "notes": r.get("NOTE"),
            },
        )
        n += 1
    return n


def seed_screenshot(cur) -> None:
    # Ensure voucher dropdown demos work even before COFU elevated import
    cur.execute("SELECT id FROM jobs WHERE name=%s LIMIT 1", ("KINSHASA",))
    if not cur.fetchone():
        upsert_named(cur, "jobs", "seed-kinshasa", "KINSHASA", code="KINSHASA")
        print("  seeded job KINSHASA")
    cur.execute("SELECT id FROM departments WHERE name=%s LIMIT 1", ("COMMERCIAL",))
    if not cur.fetchone():
        upsert_named(cur, "departments", "seed-commercial", "COMMERCIAL", code="COMMERCIAL")
        print("  seeded department COMMERCIAL")


def purge_orphans(cur, table: str, keep_source_ids: set[str]) -> int:
    """Drop minerva rows not in this import (keeps seed-* rows)."""
    cur.execute(
        f"SELECT id, source_id, name FROM {table} WHERE source_system=%s",
        ("minerva",),
    )
    deleted = 0
    for rid, sid, _name in cur.fetchall():
        sid_s = str(sid or "")
        if sid_s.startswith("seed-"):
            continue
        if sid_s not in keep_source_ids:
            cur.execute(f"DELETE FROM {table} WHERE id=%s", (rid,))
            deleted += 1
    if deleted:
        print(f"  purged {deleted} orphan {table} rows")
    return deleted


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", choices=["cofu", "lub", "fer"], default="lub")
    ap.add_argument(
        "--skip-masters",
        action="store_true",
        help="Only import YESNO + screenshot seeds",
    )
    ap.add_argument(
        "--purge-orphans",
        action=argparse.BooleanOptionalAction,
        default=None,
        help="After import, delete minerva rows whose source_id was not in this run "
        "(default: on for --source cofu)",
    )
    args = ap.parse_args()
    if args.purge_orphans is None:
        args.purge_orphans = args.source == "cofu"

    db = atlas_conn()
    cur = db.cursor()
    ensure_schema(cur)

    print("=== transaction_scopes (YESNO from COFU) ===")
    import_yesno(cur)

    counts = {"jobs": 0, "departments": 0, "contacts": 0}
    keep: dict[str, set[str]] = {"jobs": set(), "departments": set(), "contacts": set()}
    if not args.skip_masters:
        admin = args.source == "cofu"
        if admin and not (
            os.environ.get("MINERVA_IB_ADMIN_USER")
            and os.environ.get("MINERVA_IB_ADMIN_PASSWORD")
        ):
            print(
                "WARN: COFU JOB/MGROUP/CONTACTLIST need MINERVA_IB_ADMIN_USER/"
                "MINERVA_IB_ADMIN_PASSWORD (DOLLYSOFT). Trying ALIOSS (likely fails)."
            )
        print(f"=== masters from {args.source} ===")
        try:
            # Track IDs for optional orphan purge
            job_rows = fetch_table(args.source, "JOB", admin=admin)
            for r in job_rows:
                name = (r.get("JOB") or "").strip() if r.get("JOB") is not None else ""
                if not name:
                    continue
                sid = str(r.get("ID"))
                keep["jobs"].add(sid)
                upsert_named(
                    cur,
                    "jobs",
                    sid,
                    name,
                    code=sid,
                    extra_cols={
                        "budget_income": r.get("BUGETINCOM"),
                        "budget_expense": r.get("BUDGETEXP"),
                        "start_date": r.get("STARTDATE"),
                        "end_date": r.get("ENDDATE"),
                        "perc": r.get("PERC"),
                        "notes": r.get("NOTE"),
                    },
                )
                counts["jobs"] += 1

            dept_rows = fetch_table(args.source, "MGROUP", admin=admin)
            for r in dept_rows:
                name = (r.get("MGROUP") or "").strip() if r.get("MGROUP") is not None else ""
                if not name:
                    continue
                sid = str(r.get("ID"))
                keep["departments"].add(sid)
                upsert_named(
                    cur,
                    "departments",
                    sid,
                    name,
                    code=sid,
                    extra_cols={
                        "budget_income": r.get("BUDGETINCOM"),
                        "budget_expense": r.get("BUDGETEXP"),
                        "perc": r.get("PERC"),
                        "cat1": r.get("CAT1"),
                        "cat2": r.get("CAT2"),
                        "cat3": r.get("CAT3"),
                    },
                )
                counts["departments"] += 1

            contact_rows = fetch_table(args.source, "CONTACTLIST", admin=admin)
            for r in contact_rows:
                name = (r.get("NAME") or "").strip() if r.get("NAME") is not None else ""
                if not name:
                    continue
                sid = str(r.get("ID"))
                keep["contacts"].add(sid)
                upsert_named(
                    cur,
                    "contacts",
                    sid,
                    name,
                    code=sid,
                    extra_cols={
                        "company": r.get("COMPANY"),
                        "job_descr": r.get("JOBDESCR"),
                        "work_phone": r.get("WPHONE"),
                        "home_phone": r.get("HPHONE"),
                        "cell": r.get("CELL"),
                        "email": r.get("EMAIL"),
                        "address1": r.get("ADDRESS1"),
                        "address2": r.get("ADDRESS2"),
                        "fax": r.get("FAX"),
                        "po_box": r.get("POBOX"),
                        "notes": r.get("NOTE"),
                    },
                )
                counts["contacts"] += 1

            if args.purge_orphans:
                print("=== purge orphans ===")
                for table, ids in keep.items():
                    purge_orphans(cur, table, ids)
        except Exception as e:
            print("MASTER_IMPORT_FAIL", e)
            print("Falling back to screenshot seeds only for missing names.")

    print("=== screenshot seeds ===")
    seed_screenshot(cur)

    for table in ("jobs", "departments", "contacts", "transaction_scopes"):
        cur.execute(f"SELECT COUNT(*) FROM {table}")
        print(f"ATLAS {table} count={cur.fetchone()[0]}")

    print("DONE", counts)
    db.close()


if __name__ == "__main__":
    main()
