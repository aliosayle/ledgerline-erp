"""Import Minerva DETDESCR MID=6 (Source / MASDAR) → ATLAS stock_sources (WRITE ATLAS only).

  python python/_import_minerva_stock_sources.py
"""
from __future__ import annotations

import os
import sys
import uuid
from pathlib import Path

import pymysql

sys.path.insert(0, str(Path(__file__).resolve().parent))
from minerva_ib_ro import connect_readonly

ROOT = Path(__file__).resolve().parents[1]
for env_path in (ROOT / "backend" / ".env", ROOT / ".env"):
    if not env_path.is_file():
        continue
    for line in env_path.read_text(encoding="utf-8", errors="replace").splitlines():
        sline = line.strip()
        if not sline or sline.startswith("#") or "=" not in sline:
            continue
        k, v = sline.split("=", 1)
        k, v = k.strip(), v.strip().strip('"').strip("'")
        if k and k not in os.environ:
            os.environ[k] = v


def main() -> int:
    ib = connect_readonly(timeout=60)
    ibc = ib.cursor()
    ibc.execute("SELECT ID, DESCR, ABREV FROM DETDESCR WHERE MID = 6 ORDER BY ID")
    cols = [c[0].upper() for c in ibc.description]
    rows = [dict(zip(cols, r)) for r in ibc.fetchall()]
    ib.close()
    print(f"Minerva Source rows: {len(rows)}")

    cn = pymysql.connect(
        host=os.environ.get("DB_HOST", "localhost"),
        user=os.environ.get("DB_USER", "root"),
        password=os.environ.get("DB_PASSWORD", "goldfish"),
        database=os.environ.get("DB_NAME", "ledgerline_erp"),
        port=int(os.environ.get("DB_PORT", "3306")),
        autocommit=False,
        charset="utf8mb4",
    )
    cur = cn.cursor()
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS stock_sources (
          id VARCHAR(36) PRIMARY KEY,
          code VARCHAR(64) NULL,
          name VARCHAR(120) NOT NULL,
          notes TEXT NULL,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          source_id VARCHAR(64) NULL,
          source_system VARCHAR(32) NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uq_stock_sources_source (source_system, source_id),
          KEY idx_stock_sources_name (name)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        """
    )
    ins = upd = 0
    for r in rows:
        sid = str(r.get("ID") or "").strip()
        name = str(r.get("DESCR") or "").strip()
        code = str(r.get("ABREV") or "").strip() or None
        if not sid or not name:
            continue
        cur.execute(
            "SELECT id FROM stock_sources WHERE source_system='minerva' AND source_id=%s LIMIT 1",
            (sid,),
        )
        hit = cur.fetchone()
        if hit:
            cur.execute(
                "UPDATE stock_sources SET name=%s, code=COALESCE(%s, code), is_active=1 WHERE id=%s",
                (name, code, hit[0]),
            )
            upd += 1
        else:
            cur.execute(
                """
                INSERT INTO stock_sources (id, code, name, is_active, source_id, source_system)
                VALUES (%s,%s,%s,1,%s,'minerva')
                """,
                (str(uuid.uuid4()), code, name, sid),
            )
            ins += 1
    cn.commit()
    cur.close()
    cn.close()
    print({"inserted": ins, "updated": upd})
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
