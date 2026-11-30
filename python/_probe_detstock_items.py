"""Quick DETSTOCK / ITEMS counts (read-only Minerva via ALIOSS)."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from minerva_ib_ro import connect_readonly

cn = connect_readonly(timeout=30)
cur = cn.cursor()
cur.execute("SELECT COUNT(*) FROM DETSTOCK")
print("DETSTOCK count", cur.fetchone()[0])
cur.execute("SELECT ITEM, SITE, QTY FROM DETSTOCK ROWS 8")
cols = [c[0] for c in cur.description]
for r in cur.fetchall():
    print(dict(zip(cols, r)))
cur.execute("SELECT COUNT(*) FROM ITEMS WHERE FTYPE IN (1,3,14,15,22,23)")
print("ITEMS stockish", cur.fetchone()[0])
cur.execute("SELECT * FROM DETSTOCK ROWS 1")
print("DETSTOCK cols", [c[0] for c in cur.description])
cn.close()
