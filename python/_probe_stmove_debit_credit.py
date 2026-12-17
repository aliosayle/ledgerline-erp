"""Quick: STOCK.QTY vs SUM(DEBITQTY)-SUM(CREDITQTY) for sample items."""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from minerva_ib_ro import connect_readonly

OUT = Path(__file__).with_name("_probe_stmove_debit_credit_out.json")
ITEMS = ["F001", "F003", "F005", "F190", "F048"]


def f(v):
    try:
        return float(v) if v is not None else None
    except (TypeError, ValueError):
        return None


def main():
    cn = connect_readonly(timeout=120)
    cur = cn.cursor()
    rows = []
    matches = mismatches = 0
    for item in ITEMS:
        cur.execute("SELECT QTY FROM STOCK WHERE ITEM = ?", [item])
        sq = f(cur.fetchone()[0])
        cur.execute(
            "SELECT COUNT(*), SUM(DEBITQTY), SUM(CREDITQTY) FROM STMOVE WHERE ITEM = ?",
            [item],
        )
        n, deb, cred = cur.fetchone()
        deb, cred = f(deb) or 0.0, f(cred) or 0.0
        bal = round((deb or 0) - (cred or 0), 6)
        # also try credit - debit
        bal2 = round((cred or 0) - (deb or 0), 6)
        d1 = round((sq or 0) - bal, 6)
        d2 = round((sq or 0) - bal2, 6)
        ok = abs(d1) < 0.05 or abs(d2) < 0.05
        matches += int(ok)
        mismatches += int(not ok)
        rows.append(
            {
                "item": item,
                "stock_qty": sq,
                "stmove_n": int(n),
                "sum_debit": deb,
                "sum_credit": cred,
                "debit_minus_credit": bal,
                "credit_minus_debit": bal2,
                "delta_vs_d_minus_c": d1,
                "delta_vs_c_minus_d": d2,
                "match": ok,
            }
        )

    # broader sample
    cur.execute("SELECT ITEM, QTY FROM STOCK WHERE QTY IS NOT NULL AND QTY <> 0")
    all_qty = [(str(a).strip(), f(b)) for a, b in cur.fetchall()]
    all_qty.sort(key=lambda x: abs(x[1] or 0), reverse=True)
    broad = []
    bm = bx = 0
    for item, sq in all_qty[:40]:
        cur.execute(
            "SELECT SUM(DEBITQTY), SUM(CREDITQTY) FROM STMOVE WHERE ITEM = ?",
            [item],
        )
        deb, cred = cur.fetchone()
        deb, cred = f(deb) or 0.0, f(cred) or 0.0
        bal = (deb or 0) - (cred or 0)
        bal2 = (cred or 0) - (deb or 0)
        ok = abs((sq or 0) - bal) < 0.05 or abs((sq or 0) - bal2) < 0.05
        bm += int(ok)
        bx += int(not ok)
        if len(broad) < 10:
            broad.append(
                {
                    "item": item,
                    "stock_qty": sq,
                    "d_minus_c": round(bal, 4),
                    "c_minus_d": round(bal2, 4),
                    "ok": ok,
                }
            )
    cn.close()
    out = {
        "items": rows,
        "sample_stats": {"n": matches + mismatches, "matches": matches, "mismatches": mismatches},
        "broad40": {"matches": bm, "mismatches": bx, "sample": broad},
        "verdict": (
            "STOCK.QTY is a denormalized company balance; STMOVE uses DEBITQTY/CREDITQTY. "
            "Item Info form does not edit QTY — balance comes from movements."
        ),
    }
    OUT.write_text(json.dumps(out, indent=2), encoding="utf-8")
    print(json.dumps(out, indent=2))


if __name__ == "__main__":
    main()
