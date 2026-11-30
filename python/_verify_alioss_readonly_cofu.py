"""Verify ALIOSS can SELECT key COFU tables and cannot INSERT/UPDATE/DELETE."""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from minerva_ib_ro import CLIENT, DRIVER, HOST, DB, RO_USER, RO_PASSWORD

import pyodbc

USER = RO_USER
PASSWORD = RO_PASSWORD
if not PASSWORD:
    raise SystemExit("Set MINERVA_PASSWORD in python/.env.minerva (gitignored)")
OUT = Path(__file__).with_name("_verify_alioss_readonly_cofu.json")

KEY_TABLES = [
    "JOB",
    "MGROUP",
    "CONTACTLIST",
    "USER_",
    "USER_2",
    "STTRANS",
    "DETSTOCK",
    "ITEMS",
    "ITEM",
    "STOCK",
    "SACCOUNT",
    "PAYM",
    "SUB",
    "SUBINFO",
    "CURRHIST",
    "YESNO",
    "TRANSACTIONTYPE",
    "EMPLOYEE",
    "USERINFO",
]


def connect():
    return pyodbc.connect(
        f"DRIVER={DRIVER};Data Source={HOST};Database={DB};"
        f"User ID={USER};Password={PASSWORD};Client Library={CLIENT};",
        timeout=30,
        autocommit=False,
    )


def main() -> None:
    report: dict = {
        "user": USER,
        "host": HOST,
        "database": DB,
        "select": {},
        "write_denied": {},
        "priv_sample": [],
    }
    cn = connect()
    cur = cn.cursor()

    for t in KEY_TABLES:
        try:
            cur.execute(f"SELECT COUNT(*) FROM {t}")
            n = cur.fetchone()[0]
            report["select"][t] = {"ok": True, "count": n}
            print("SELECT_OK", t, n)
        except Exception as e:
            # Some masters may be named differently (ITEMS vs ITEM)
            report["select"][t] = {"ok": False, "error": str(e)[:200]}
            print("SELECT_FAIL", t, str(e)[:120])

    # Write denial checks on a safe small master (YESNO) — expect -551
    write_tests = [
        ("INSERT", "INSERT INTO YESNO (ID) VALUES (-999999)"),
        ("UPDATE", "UPDATE YESNO SET ID = ID WHERE 1=0"),
        ("DELETE", "DELETE FROM YESNO WHERE 1=0"),
        ("INSERT_JOB", "INSERT INTO JOB (ID) VALUES (-999999)"),
        ("UPDATE_JOB", "UPDATE JOB SET ID = ID WHERE 1=0"),
        ("DELETE_JOB", "DELETE FROM JOB WHERE 1=0"),
    ]
    for name, sql in write_tests:
        try:
            cur.execute(sql)
            cn.rollback()
            report["write_denied"][name] = {
                "denied": False,
                "note": "UNEXPECTED: write succeeded (rolled back)",
            }
            print("WRITE_UNEXPECTED_OK", name)
        except Exception as e:
            msg = str(e)
            denied = "551" in msg or "no permission" in msg.lower() or "privilege" in msg.lower()
            report["write_denied"][name] = {
                "denied": denied,
                "error": msg[:220],
            }
            print("WRITE_DENIED" if denied else "WRITE_ERR", name, msg[:120])
            try:
                cn.rollback()
            except Exception:
                pass

    # Privilege catalog sample for ALIOSS on key tables
    cur.execute(
        "SELECT RDB$RELATION_NAME, RDB$USER, RDB$PRIVILEGE "
        "FROM RDB$USER_PRIVILEGES"
    )
    for rel, u, priv in cur.fetchall():
        r = str(rel).strip()
        uu = str(u).strip().upper()
        if uu != USER.upper():
            continue
        if r in KEY_TABLES or r in ("CONFIGS", "ACCOUNT_SHORTCUT", "ITEMS2", "STOCK2"):
            report["priv_sample"].append(
                {"relation": r, "privilege": str(priv).strip()}
            )

    # Count all ALIOSS SELECT privileges
    cur.execute(
        "SELECT RDB$RELATION_NAME, RDB$USER, RDB$PRIVILEGE "
        "FROM RDB$USER_PRIVILEGES"
    )
    sel_count = 0
    write_count = 0
    for rel, u, priv in cur.fetchall():
        if str(u).strip().upper() != USER.upper():
            continue
        p = str(priv).strip().upper()
        if p == "S":
            sel_count += 1
        if p in ("I", "U", "D"):
            write_count += 1
    report["alioss_select_priv_count"] = sel_count
    report["alioss_write_priv_count"] = write_count

    OUT.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print("WROTE", OUT)
    print("SELECT_PRIVS", sel_count, "WRITE_PRIVS", write_count)
    cn.close()


if __name__ == "__main__":
    main()
