"""Read-only live COFU2026 SACCOUNT watermark via ODBC (no writes)."""
from __future__ import annotations

import pyodbc

CLIENT = r"C:\Windows\System32\ibclient64.dll"
DRIVER = "{Devart ODBC Driver for InterBase}"
HOST = "100.200.10.1"
DB = r"D:\dolly2008\COFU2026.DOL"


def try_connect(user: str, password: str):
    return pyodbc.connect(
        f"DRIVER={DRIVER};Data Source={HOST};Database={DB};"
        f"User ID={user};Password={password};Client Library={CLIENT};",
        timeout=30,
    )


def main():
    last_err = None
    con = None
    for user, pw in [
        ("ALIOSS", "Ali@123"),
        ("DOLLYSOFT", "!@#$!$"),
    ]:
        try:
            con = try_connect(user, pw)
            print("connected_as", user)
            break
        except Exception as e:
            last_err = e
            print("fail", user, str(e)[:160])
    if not con:
        raise SystemExit(f"connect failed: {last_err}")

    cur = con.cursor()
    cur.execute(
        "SELECT COUNT(*), MIN(ID), MAX(ID), MIN(JID), MAX(JID), MIN(ADATE), MAX(ADATE) FROM SACCOUNT"
    )
    row = cur.fetchone()
    print(
        "live_saccount",
        {
            "cnt": row[0],
            "min_id": row[1],
            "max_id": row[2],
            "min_jid": row[3],
            "max_jid": row[4],
            "min_adate": row[5],
            "max_adate": row[6],
        },
    )
    # sample newest
    cur.execute(
        "SELECT FIRST 5 ID, JID, SID, ADATE, TRANSNO, SDEBIT, SCREDIT "
        "FROM SACCOUNT ORDER BY ID DESC"
    )
    cols = [d[0] for d in cur.description]
    for r in cur.fetchall():
        print("newest", dict(zip(cols, r)))
    con.close()


if __name__ == "__main__":
    main()
