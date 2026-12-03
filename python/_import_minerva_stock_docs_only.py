"""Import Minerva stock INVOICE headers only → stock_documents."""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from minerva_ib_ro import connect_readonly
from _import_minerva_stmove import atlas, ensure_schema, import_stock_docs, log


def main() -> int:
    cn = atlas()
    cur = cn.cursor()
    ensure_schema(cur)
    cn.commit()
    ib = connect_readonly(timeout=120)
    ibc = ib.cursor()
    n = import_stock_docs(ibc, cur, cn)
    ib.close()
    cur.execute("SELECT COUNT(*) FROM stock_documents")
    total = cur.fetchone()[0]
    cur.execute("SELECT COUNT(*) FROM stock_documents WHERE source_id IS NOT NULL")
    sourced = cur.fetchone()[0]
    cur.execute(
        """
        SELECT doc_type, COUNT(*) n
        FROM stock_documents
        WHERE source_id IS NOT NULL
        GROUP BY doc_type
        ORDER BY n DESC
        """
    )
    by = cur.fetchall()
    cur.close()
    cn.close()
    log(f"docs upserted={n} total={total} sourced={sourced} by_type={by}")
    return 0


if __name__ == "__main__":
    import os

    code = 1
    try:
        code = main()
    finally:
        os._exit(code)
