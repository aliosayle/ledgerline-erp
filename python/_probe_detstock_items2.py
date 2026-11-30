import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from minerva_ib_ro import connect_readonly

cn = connect_readonly(timeout=30)
cur = cn.cursor()
cur.execute("SELECT * FROM DETSTOCK ROWS 5")
print("cols", [c[0] for c in cur.description])
for r in cur.fetchall():
    print(r)
cur.execute("SELECT COUNT(*) FROM ITEMS WHERE FTYPE IN (1,3,14,15,22,23)")
print("ITEMS", cur.fetchone()[0])
cur.execute("SELECT SITE, COUNT(*), SUM(QTY) FROM DETSTOCK GROUP BY SITE")
print("by site", cur.fetchall())
cn.close()
