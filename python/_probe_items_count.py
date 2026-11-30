import mysql.connector
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from minerva_ib_ro import connect_readonly

cn = connect_readonly(timeout=60)
cur = cn.cursor()
# count ITEMS for F001 only
cur.execute("SELECT COUNT(*) FROM ITEMS WHERE ITEM='F001' AND FTYPE IN (1,3,14,15,22,23)")
print("F001 items", cur.fetchone()[0])
cn.close()
mc = mysql.connector.connect(
    host="localhost", user="root", password="goldfish", database="ledgerline_erp"
)
ac = mc.cursor()
ac.execute("SELECT COUNT(*) FROM stock_movements WHERE note LIKE 'minerva%'")
print("existing link rows", ac.fetchone()[0])
ac.close()
mc.close()
