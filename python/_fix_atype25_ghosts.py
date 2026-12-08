"""Delete ATLAS Type 25 (ATYPE 25) ghost movements not present in live Minerva.

Root cause: an older import wave (IDs ~777720732–777729210) remains in ATLAS after
Minerva re-issued year-open ATYPE 25 lines under new IDs (~777859326–777867808).
Same SID/JID/amounts → doubled balances.

ALIOSS read-only for Minerva. Writes ATLAS only. Does not touch users/auth/logs.
"""
from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(Path(__file__).resolve().parent))

for env_path in (ROOT / "backend" / ".env", ROOT / ".env"):
    if not env_path.is_file():
        continue
    for line in env_path.read_text(encoding="utf-8", errors="replace").splitlines():
        s = line.strip()
        if not s or s.startswith("#") or "=" not in s:
            continue
        k, v = s.split("=", 1)
        k, v = k.strip(), v.strip().strip('"').strip("'")
        if k and k not in os.environ:
            os.environ[k] = v

import mysql.connector
from minerva_ib_ro import connect_readonly

TYPE25_WHERE = (
    "(doc_type = 25 OR LOWER(COALESCE(doc_type_label,'')) LIKE '%type 25%')"
)


def atlas():
    return mysql.connector.connect(
        host=os.environ.get("DB_HOST", "localhost"),
        user=os.environ["DB_USER"],
        password=os.environ.get("DB_PASSWORD", ""),
        database=os.environ["DB_NAME"],
        port=int(os.environ.get("DB_PORT", "3306")),
        buffered=True,
        autocommit=False,
    )


def main() -> int:
    ap = argparse.ArgumentParser(description="Prune ATLAS Type 25 ghosts vs live IB")
    ap.add_argument("--apply", action="store_true", help="Actually DELETE (default dry-run)")
    args = ap.parse_args()

    ib = connect_readonly(timeout=180)
    ic = ib.cursor()
    ic.execute("SELECT ID FROM SACCOUNT WHERE ATYPE=25")
    live = {int(r[0]) for r in ic.fetchall()}
    ib.close()
    print(f"live IB ATYPE25 ids: {len(live)}")

    cn = atlas()
    cur = cn.cursor()
    cur.execute(f"SELECT id FROM account_movements WHERE {TYPE25_WHERE}")
    atlas_ids = [int(r[0]) for r in cur.fetchall()]
    ghosts = sorted(i for i in atlas_ids if i not in live)
    print(f"ATLAS type25 total: {len(atlas_ids)}")
    print(f"ghosts to delete: {len(ghosts)}")
    if ghosts:
        print(f"ghost id range: {ghosts[0]} .. {ghosts[-1]}")

    # Preserve counts for auth tables (sanity)
    for t in ("users", "audit_logs", "permissions"):
        cur.execute(f"SELECT COUNT(*) FROM `{t}`")
        print(f"preserve {t} before: {cur.fetchone()[0]}")

    if not ghosts:
        print("nothing to do")
        cn.close()
        return 0

    if not args.apply:
        print("dry-run only; re-run with --apply to delete")
        cn.close()
        return 0

    deleted = 0
    for i in range(0, len(ghosts), 500):
        chunk = ghosts[i : i + 500]
        ph = ",".join(["%s"] * len(chunk))
        cur.execute(
            f"DELETE FROM account_movements WHERE id IN ({ph}) AND {TYPE25_WHERE}",
            chunk,
        )
        deleted += cur.rowcount
        cn.commit()
        print(f"  deleted …{deleted}/{len(ghosts)}")

    cur.execute(f"SELECT COUNT(*) FROM account_movements WHERE {TYPE25_WHERE}")
    print(f"ATLAS type25 after: {cur.fetchone()[0]} (expect {len(live)})")
    for t in ("users", "audit_logs", "permissions"):
        cur.execute(f"SELECT COUNT(*) FROM `{t}`")
        print(f"preserve {t} after: {cur.fetchone()[0]}")

    cn.close()
    print("done")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
