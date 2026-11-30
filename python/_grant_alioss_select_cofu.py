"""Grant ALIOSS SELECT on all user tables/views in COFU2026 (DOLLYSOFT admin).

READ-ONLY intent: GRANT SELECT only; REVOKE INSERT/UPDATE/DELETE if present.
Does not modify business data rows.
"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import minerva_ib_ro  # loads python/.env.minerva
from minerva_ib_ro import CLIENT, DRIVER, HOST, DB, ADMIN_USER, ADMIN_PASSWORD

import pyodbc

ADMIN_PASS = ADMIN_PASSWORD
TARGET = os.environ.get("MINERVA_RO_USER", "ALIOSS")
if not ADMIN_PASS:
    raise SystemExit(
        "Set MINERVA_IB_ADMIN_PASSWORD (Project preferences / python/.env.minerva)"
    )
OUT = Path(__file__).with_name("_grant_alioss_select_cofu.json")

KEY_TABLES = [
    "STOCK",
    "ITEMS",
    "ITEM",
    "DETSTOCK",
    "STTRANS",
    "JOB",
    "MGROUP",
    "CONTACTLIST",
    "USER_",
    "USER_2",
    "SACCOUNT",
    "PAYM",
    "SUB",
    "YESNO",
    "TRANSACTIONTYPE",
]


def connect(user: str, password: str):
    return pyodbc.connect(
        f"DRIVER={DRIVER};Data Source={HOST};Database={DB};"
        f"User ID={user};Password={password};Client Library={CLIENT};",
        timeout=30,
        autocommit=True,
    )


def list_relations(cur) -> tuple[list[str], list[str]]:
    cur.execute(
        "SELECT RDB$RELATION_NAME, RDB$VIEW_BLR FROM RDB$RELATIONS "
        "WHERE RDB$SYSTEM_FLAG = 0 OR RDB$SYSTEM_FLAG IS NULL "
        "ORDER BY 1"
    )
    tables, views = [], []
    for name, view_blr in cur.fetchall():
        n = str(name).strip()
        if not n or n.startswith("RDB$"):
            continue
        if view_blr is not None:
            views.append(n)
        else:
            tables.append(n)
    return tables, views


def load_all_privs(cur, user: str) -> dict[str, set[str]]:
    """Map relation -> privilege letters for one IB user (no TRIM — older IB)."""
    cur.execute(
        "SELECT RDB$RELATION_NAME, RDB$PRIVILEGE FROM RDB$USER_PRIVILEGES "
        "WHERE RDB$USER = ?",
        (user.ljust(31),),
    )
    out: dict[str, set[str]] = {}
    for rel, priv in cur.fetchall():
        r = str(rel).strip()
        p = str(priv).strip().upper()
        out.setdefault(r, set()).add(p)
    # Also try unpadded user name if empty
    if not out:
        cur.execute(
            "SELECT RDB$RELATION_NAME, RDB$USER, RDB$PRIVILEGE "
            "FROM RDB$USER_PRIVILEGES"
        )
        for rel, u, priv in cur.fetchall():
            if str(u).strip().upper() != user.upper():
                continue
            r = str(rel).strip()
            p = str(priv).strip().upper()
            out.setdefault(r, set()).add(p)
    return out


def main() -> int:
    report: dict = {
        "host": HOST,
        "database": DB,
        "admin": ADMIN_USER,
        "target": TARGET,
        "granted_select": [],
        "already_had_select": [],
        "grant_fail": [],
        "revoked_write": [],
        "revoke_fail": [],
        "tables": 0,
        "views": 0,
    }
    print(f"Connecting as {ADMIN_USER} to {HOST}:{DB} ...")
    cn = connect(ADMIN_USER, ADMIN_PASS)
    cur = cn.cursor()
    tables, views = list_relations(cur)
    report["tables"] = len(tables)
    report["views"] = len(views)
    print(f"Found {len(tables)} tables, {len(views)} views")

    priv_map = load_all_privs(cur, TARGET)
    print(f"Existing privilege rows for {TARGET}: {sum(len(v) for v in priv_map.values())}")

    for rel in tables + views:
        privs = priv_map.get(rel, set())
        if "S" not in privs:
            try:
                cur.execute(f"GRANT SELECT ON {rel} TO {TARGET}")
                report["granted_select"].append(rel)
                priv_map.setdefault(rel, set()).add("S")
                print("GRANT SELECT", rel)
            except Exception as e:
                report["grant_fail"].append({"relation": rel, "error": str(e)[:200]})
                print("GRANT_FAIL", rel, str(e)[:120])
        else:
            report["already_had_select"].append(rel)

        write_privs = [p for p in ("I", "U", "D") if p in priv_map.get(rel, set())]
        if write_privs:
            try:
                cur.execute(f"REVOKE INSERT, UPDATE, DELETE ON {rel} FROM {TARGET}")
                report["revoked_write"].append({"relation": rel, "had": write_privs})
                for p in ("I", "U", "D"):
                    priv_map.get(rel, set()).discard(p)
                print("REVOKE WRITE", rel, write_privs)
            except Exception as e:
                report["revoke_fail"].append({"relation": rel, "error": str(e)[:200]})
                print("REVOKE_FAIL", rel, str(e)[:120])

    # Spot-check key tables exist
    report["key_tables_present"] = {
        t: (t in tables or t in views) for t in KEY_TABLES
    }
    OUT.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print("WROTE", OUT)
    print(
        "SUMMARY granted=",
        len(report["granted_select"]),
        "already=",
        len(report["already_had_select"]),
        "fail=",
        len(report["grant_fail"]),
        "revoked_write=",
        len(report["revoked_write"]),
    )
    cn.close()
    return 0 if not report["grant_fail"] else 1


if __name__ == "__main__":
    sys.exit(main())
