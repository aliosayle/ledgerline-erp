"""Compare remote ETL SACCOUNT watermark vs ATLAS account_movements (read-only)."""
from __future__ import annotations

import csv
import time
from pathlib import Path

import mysql.connector
import paramiko

HOST = "192.168.10.85"
USER = "it-glpi"
PASS = "ASTRA@2026"
REMOTE = "/home/it-glpi/projects/ETL_minerva/csv_latest/SACCOUNT.csv"
LOCAL_CACHE = Path(__file__).resolve().parent / "_cache_SACCOUNT.csv"
DB = dict(host="localhost", user="root", password="goldfish", database="ledgerline_erp")


def atlas_watermark():
    cn = mysql.connector.connect(**DB)
    cur = cn.cursor()
    cur.execute(
        "SELECT COUNT(*), MAX(id), MAX(journal_id), MAX(entry_date), MAX(imported_at) "
        "FROM account_movements"
    )
    row = cur.fetchone()
    cur.close()
    cn.close()
    return {
        "cnt": row[0],
        "max_id": int(row[1] or 0),
        "max_jid": int(row[2] or 0),
        "max_date": str(row[3] or ""),
        "last_import": str(row[4] or ""),
    }


def main():
    wm = atlas_watermark()
    print("ATLAS", wm)

    c = paramiko.SSHClient()
    c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    c.connect(HOST, username=USER, password=PASS, look_for_keys=False, allow_agent=False, timeout=30)
    sftp = c.open_sftp()
    st = sftp.stat(REMOTE)
    print(
        "REMOTE size_mb=",
        round(st.st_size / 1e6, 1),
        "mtime=",
        time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(st.st_mtime)),
    )

    need_dl = True
    if LOCAL_CACHE.exists() and LOCAL_CACHE.stat().st_size == st.st_size:
        print("Using local cache same size")
        need_dl = False
    if need_dl:
        print("Downloading SACCOUNT…")
        t0 = time.time()
        sftp.get(REMOTE, str(LOCAL_CACHE))
        print(f"Download done in {time.time() - t0:.1f}s")
    sftp.close()
    c.close()

    atlas_max = wm["max_id"]
    max_id = max_jid = 0
    max_d = ""
    n = gt = 0
    sample_new = []
    with LOCAL_CACHE.open(encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        if reader.fieldnames:
            reader.fieldnames = [x.lstrip("\ufeff") if x else x for x in reader.fieldnames]
        for row in reader:
            n += 1
            try:
                i = int(float(row.get("ID") or 0))
                j = int(float(row.get("JID") or 0))
            except ValueError:
                continue
            d = (row.get("ADATE") or "")[:10]
            if i > max_id:
                max_id = i
            if j > max_jid:
                max_jid = j
            if d > max_d:
                max_d = d
            if i > atlas_max:
                gt += 1
                if len(sample_new) < 5:
                    sample_new.append(
                        {
                            "ID": i,
                            "JID": j,
                            "SID": row.get("SID"),
                            "ADATE": d,
                            "TRANSNO": row.get("TRANSNO"),
                            "SDEBIT": row.get("SDEBIT"),
                            "SCREDIT": row.get("SCREDIT"),
                        }
                    )
            if n % 250000 == 0:
                print(f"… scanned {n}")

    print(
        "CSV rows=",
        n,
        "max_id=",
        max_id,
        "max_jid=",
        max_jid,
        "max_date=",
        max_d,
        "gt_atlas_max_id=",
        gt,
    )
    for s in sample_new:
        print("NEW", s)


if __name__ == "__main__":
    main()
