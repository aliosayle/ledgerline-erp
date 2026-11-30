import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from minerva_ib_ro import connect_readonly

cn = connect_readonly(timeout=120)
cur = cn.cursor()
for ft in (1, 3, 14, 15, 22, 23):
    cur.execute(f"SELECT COUNT(*) FROM ITEMS WHERE FTYPE={ft}")
    print("FTYPE", ft, cur.fetchone()[0])
cn.close()
