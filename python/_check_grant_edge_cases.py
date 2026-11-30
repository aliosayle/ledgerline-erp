"""Check CONFIGS/ACCOUNT_SHORTCUT ownership and ALIOSS access."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from minerva_ib_ro import connect_admin, connect_readonly

cn = connect_admin(timeout=30, autocommit=True)
cur = cn.cursor()
cur.execute(
    "SELECT RDB$RELATION_NAME, RDB$OWNER_NAME FROM RDB$RELATIONS "
    "WHERE RDB$SYSTEM_FLAG = 0 OR RDB$SYSTEM_FLAG IS NULL"
)
for r in cur.fetchall():
    n = str(r[0]).strip()
    o = str(r[1]).strip() if r[1] else None
    if n in (
        "CONFIGS",
        "ACCOUNT_SHORTCUT",
        "YESNO",
        "STTRANS",
        "TRANSACTIONTYPE",
        "CURR",
    ) or "YES" in n or n.startswith("STTR") or n.startswith("TRANS"):
        print("REL", n, "owner", o)

# Retry GRANT on ACCOUNT_SHORTCUT only
try:
    cur.execute("GRANT SELECT ON ACCOUNT_SHORTCUT TO ALIOSS")
    print("GRANT_OK ACCOUNT_SHORTCUT")
except Exception as e:
    print("GRANT_FAIL ACCOUNT_SHORTCUT", str(e)[:160])

cn.close()

cn2 = connect_readonly(timeout=30, autocommit=True)
c2 = cn2.cursor()
for t in ["CONFIGS", "ACCOUNT_SHORTCUT", "TRANSACTIONTYPE", "CURR", "STMOVE", "ALLSTOCK"]:
    try:
        c2.execute(f"SELECT COUNT(*) FROM {t}")
        print("ALIOSS", t, c2.fetchone()[0])
    except Exception as e:
        print("ALIOSS FAIL", t, str(e)[:120])
cn2.close()
print("done")
