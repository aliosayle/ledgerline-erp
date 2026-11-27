"""Find ATLAS delta ids missing from live IB (read-only)."""
import mysql.connector
import pyodbc

PRIOR = 777819196
CLIENT = r"C:\Windows\System32\ibclient64.dll"
DRIVER = "{Devart ODBC Driver for InterBase}"

ib = pyodbc.connect(
    f"DRIVER={DRIVER};Data Source=100.200.10.1;Database=D:\\dolly2008\\COFU2026.DOL;"
    f"User ID=ALIOSS;Password=Ali@123;Client Library={CLIENT};",
    timeout=30,
).cursor()
cn = mysql.connector.connect(
    host="localhost", user="root", password="goldfish", database="ledgerline_erp"
)
cur = cn.cursor()
cur.execute(
    "SELECT id, journal_id, account_code, entry_date, trans_no, debit, credit "
    "FROM account_movements WHERE id>%s ORDER BY id",
    (PRIOR,),
)
rows = cur.fetchall()
missing = []
for i in range(0, len(rows), 400):
    chunk = rows[i : i + 400]
    ids = [r[0] for r in chunk]
    ph = ",".join("?" * len(ids))
    ib.execute(f"SELECT ID FROM SACCOUNT WHERE ID IN ({ph})", ids)
    found = {int(x[0]) for x in ib.fetchall()}
    for r in chunk:
        if int(r[0]) not in found:
            missing.append(r)
print("atlas_only_delta", len(missing))
for r in missing[:25]:
    print(r)
cur.execute("SELECT COUNT(*) FROM accounts")
print("accounts_total", cur.fetchone()[0])
cur.close()
cn.close()
