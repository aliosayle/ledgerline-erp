"""READ-ONLY: INTPRICES / WSTOCK / PRICE* / MYSITES schema + samples (ALIOSS)."""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from minerva_ib_ro import connect_readonly

OUT = Path(__file__).with_name("_probe_intprices_wstock_out.json")


def s(v):
    return v.strip() if isinstance(v, str) else v


def cols(cur, table):
    cur.execute(
        """
        SELECT rf.RDB$FIELD_NAME, f.RDB$FIELD_TYPE, f.RDB$FIELD_LENGTH,
               f.RDB$FIELD_SCALE, rf.RDB$FIELD_POSITION
        FROM RDB$RELATION_FIELDS rf
        JOIN RDB$FIELDS f ON f.RDB$FIELD_NAME = rf.RDB$FIELD_SOURCE
        WHERE rf.RDB$RELATION_NAME = ?
        ORDER BY rf.RDB$FIELD_POSITION
        """,
        (table,),
    )
    return [
        {"name": s(r[0]), "type": r[1], "len": r[2], "scale": r[3], "pos": r[4]}
        for r in cur.fetchall()
    ]


def fks(cur, table):
    cur.execute(
        """
        SELECT rc.RDB$CONSTRAINT_NAME, rc.RDB$RELATION_NAME, ixs.RDB$FIELD_NAME,
               rc2.RDB$RELATION_NAME, ixp.RDB$FIELD_NAME
        FROM RDB$RELATION_CONSTRAINTS rc
        JOIN RDB$REF_CONSTRAINTS ref ON ref.RDB$CONSTRAINT_NAME = rc.RDB$CONSTRAINT_NAME
        JOIN RDB$RELATION_CONSTRAINTS rc2 ON rc2.RDB$CONSTRAINT_NAME = ref.RDB$CONST_NAME_UQ
        JOIN RDB$INDEX_SEGMENTS ixs ON ixs.RDB$INDEX_NAME = rc.RDB$INDEX_NAME
        JOIN RDB$INDEX_SEGMENTS ixp
          ON ixp.RDB$INDEX_NAME = rc2.RDB$INDEX_NAME
         AND ixp.RDB$FIELD_POSITION = ixs.RDB$FIELD_POSITION
        WHERE rc.RDB$RELATION_NAME = ? OR rc2.RDB$RELATION_NAME = ?
        ORDER BY 2, 1, ixs.RDB$FIELD_POSITION
        """,
        (table, table),
    )
    return [
        {
            "c": s(r[0]),
            "child": s(r[1]),
            "cf": s(r[2]),
            "parent": s(r[3]),
            "pf": s(r[4]),
        }
        for r in cur.fetchall()
    ]


def sample(cur, sql, n=5):
    cur.execute(sql)
    cols_ = [d[0] for d in cur.description]
    rows = []
    for i, row in enumerate(cur.fetchall()):
        if i >= n:
            break
        rows.append({cols_[j]: s(row[j]) for j in range(len(cols_))})
    return rows


def main():
    cn = connect_readonly(timeout=40)
    cur = cn.cursor()
    out = {}

    # Is SITES a view?
    cur.execute(
        """
        SELECT RDB$RELATION_NAME, RDB$VIEW_BLR
        FROM RDB$RELATIONS
        WHERE RDB$RELATION_NAME CONTAINING 'SITE'
        """
    )
    out["site_relations"] = [
        {"name": s(r[0]), "is_view": r[1] is not None} for r in cur.fetchall()
    ]
    print("site relations", out["site_relations"])

    for t in [
        "INTPRICES",
        "INTPRICESFIELDS",
        "INTPRICES_OLD",
        "PRICEITEMS",
        "PRICES",
        "PRICESUB",
        "PRICETYPE",
        "MYSITES",
        "WSTOCK",
        "WAREHOUSEQTY2",
        "DOLPHIN_BISCOF_WAREHOUSES",
        "SITES",
        "HISTORYALI",
    ]:
        schema = cols(cur, t)
        if not schema:
            print(f"{t}: missing")
            continue
        print(f"\n=== {t} ({len(schema)}) ===")
        for c in schema:
            print(f"  {c['name']:24} type={c['type']} len={c['len']} scale={c['scale']}")
        try:
            cur.execute(f"SELECT COUNT(*) FROM {t}")
            cnt = cur.fetchone()[0]
        except Exception as e:
            cnt = str(e)
        print("  COUNT", cnt)
        fk = fks(cur, t)
        for x in fk:
            print(f"  FK {x['child']}.{x['cf']} -> {x['parent']}.{x['pf']} ({x['c']})")
        try:
            rows = sample(cur, f"SELECT * FROM {t} ROWS 5", 5)
        except Exception as e:
            rows = [{"err": str(e)}]
        out[t] = {"schema": schema, "count": cnt, "fks": fk, "sample": rows}
        print("  sample", rows[:2])

    # INTPRICES distinct sites / items
    try:
        cur.execute("SELECT COUNT(DISTINCT SITE), COUNT(DISTINCT ITEM), COUNT(*) FROM INTPRICES")
        out["intprices_distinct"] = {
            "sites": cur.fetchone()[0] if False else None
        }
        r = cur.fetchone() if False else None
    except Exception:
        pass
    try:
        cur.execute(
            "SELECT COUNT(*) AS N, COUNT(DISTINCT SITE) AS SITES, COUNT(DISTINCT ITEM) AS ITEMS FROM INTPRICES"
        )
        cols_ = [d[0] for d in cur.description]
        row = cur.fetchone()
        out["intprices_distinct"] = dict(zip(cols_, row))
        print("INTPRICES distinct", out["intprices_distinct"])
    except Exception as e:
        # maybe different column names
        print("INTPRICES distinct ERR", e)
        names = [c["name"] for c in out.get("INTPRICES", {}).get("schema", [])]
        print(" cols", names)

    # WSTOCK distinct
    try:
        names = [c["name"] for c in out.get("WSTOCK", {}).get("schema", [])]
        site_col = next((n for n in names if n.upper() in ("SITE", "WAREHOUSE", "WID", "WCODE")), None)
        item_col = next((n for n in names if n.upper() in ("ITEM", "CODE")), None)
        if site_col and item_col:
            cur.execute(
                f"SELECT COUNT(*) AS N, COUNT(DISTINCT {site_col}) AS SITES, COUNT(DISTINCT {item_col}) AS ITEMS FROM WSTOCK"
            )
            cols_ = [d[0] for d in cur.description]
            out["wstock_distinct"] = dict(zip(cols_, cur.fetchone()))
            print("WSTOCK distinct", out["wstock_distinct"])
    except Exception as e:
        print("WSTOCK distinct ERR", e)

    # PRICEITEMS
    try:
        cur.execute("SELECT COUNT(*) AS N FROM PRICEITEMS")
        print("PRICEITEMS count", cur.fetchone()[0])
        rows = sample(cur, "SELECT * FROM PRICEITEMS ROWS 8", 8)
        out["PRICEITEMS_extra"] = rows
        print("PRICEITEMS sample", rows[:3])
    except Exception as e:
        print("PRICEITEMS ERR", e)

    # PRICETYPE / PRICESUB
    for t in ("PRICETYPE", "PRICESUB", "MYSITES"):
        try:
            rows = sample(cur, f"SELECT * FROM {t} ROWS 20", 20)
            out[f"{t}_rows"] = rows
            print(f"{t} rows", rows)
        except Exception as e:
            print(t, e)

    # HISTORYALI — price history?
    try:
        schema = cols(cur, "HISTORYALI")
        out["HISTORYALI_schema"] = schema
        print("HISTORYALI cols", [c["name"] for c in schema])
        cur.execute("SELECT COUNT(*) FROM HISTORYALI")
        print("HISTORYALI count", cur.fetchone()[0])
        rows = sample(cur, "SELECT * FROM HISTORYALI ROWS 5", 5)
        out["HISTORYALI_sample"] = rows
        print("HISTORYALI sample", rows)
    except Exception as e:
        print("HISTORYALI", e)

    OUT.write_text(json.dumps(out, default=str, indent=2), encoding="utf-8")
    print("WROTE", OUT)
    cn.close()


if __name__ == "__main__":
    main()
