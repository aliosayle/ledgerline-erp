"""READ-ONLY probe: Minerva STOCK/ITEMS/DETSTOCK/SITES/price columns via ALIOSS.

InterBase here has no TRIM() UDF — strip in Python.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from minerva_ib_ro import connect_readonly  # noqa: E402

OUT = Path(__file__).with_name("_probe_stock_item_minerva_fields_out.json")


def s(v):
    if v is None:
        return None
    if isinstance(v, str):
        return v.strip()
    return v


def cols(cur, table: str):
    cur.execute(
        """
        SELECT rf.RDB$FIELD_NAME, f.RDB$FIELD_TYPE, f.RDB$FIELD_LENGTH,
               f.RDB$FIELD_SCALE, f.RDB$FIELD_PRECISION, rf.RDB$FIELD_POSITION
        FROM RDB$RELATION_FIELDS rf
        JOIN RDB$FIELDS f ON f.RDB$FIELD_NAME = rf.RDB$FIELD_SOURCE
        WHERE rf.RDB$RELATION_NAME = ?
        ORDER BY rf.RDB$FIELD_POSITION
        """,
        (table.upper(),),
    )
    return [
        {
            "name": s(r[0]),
            "type": r[1],
            "len": r[2],
            "scale": r[3],
            "prec": r[4],
            "pos": r[5],
        }
        for r in cur.fetchall()
    ]


def ref_constraints(cur, table: str):
    cur.execute(
        """
        SELECT rc.RDB$CONSTRAINT_NAME,
               rc.RDB$RELATION_NAME,
               ixs.RDB$FIELD_NAME,
               rc2.RDB$RELATION_NAME,
               ixp.RDB$FIELD_NAME,
               ixs.RDB$FIELD_POSITION
        FROM RDB$RELATION_CONSTRAINTS rc
        JOIN RDB$REF_CONSTRAINTS ref ON ref.RDB$CONSTRAINT_NAME = rc.RDB$CONSTRAINT_NAME
        JOIN RDB$RELATION_CONSTRAINTS rc2 ON rc2.RDB$CONSTRAINT_NAME = ref.RDB$CONST_NAME_UQ
        JOIN RDB$INDEX_SEGMENTS ixs ON ixs.RDB$INDEX_NAME = rc.RDB$INDEX_NAME
        JOIN RDB$INDEX_SEGMENTS ixp
          ON ixp.RDB$INDEX_NAME = rc2.RDB$INDEX_NAME
         AND ixp.RDB$FIELD_POSITION = ixs.RDB$FIELD_POSITION
        WHERE rc.RDB$RELATION_NAME = ?
           OR rc2.RDB$RELATION_NAME = ?
        ORDER BY 2, 1, ixs.RDB$FIELD_POSITION
        """,
        (table.upper(), table.upper()),
    )
    return [
        {
            "constraint": s(r[0]),
            "child": s(r[1]),
            "child_field": s(r[2]),
            "parent": s(r[3]),
            "parent_field": s(r[4]),
        }
        for r in cur.fetchall()
    ]


def sample_rows(cur, sql: str, n=5):
    cur.execute(sql)
    colnames = [c[0] for c in cur.description]
    out = []
    for i, row in enumerate(cur.fetchall()):
        if i >= n:
            break
        out.append({colnames[j]: s(row[j]) for j in range(len(colnames))})
    return colnames, out


def main():
    cn = connect_readonly(timeout=40)
    cur = cn.cursor()
    result = {"schemas": {}, "counts": {}, "fks": {}, "samples": {}, "notes": []}

    # Table names of interest (no TRIM)
    cur.execute(
        """
        SELECT RDB$RELATION_NAME FROM RDB$RELATIONS
        WHERE RDB$SYSTEM_FLAG = 0 AND RDB$VIEW_BLR IS NULL
        ORDER BY 1
        """
    )
    all_tables = [s(r[0]) for r in cur.fetchall()]
    keys = ("ITEM", "PRICE", "SITE", "WARE", "INV", "STOCK", "DETST", "TARIF", "POS", "PLU")
    interesting = [t for t in all_tables if any(k in (t or "").upper() for k in keys)]
    result["interesting_tables"] = interesting
    print("interesting:", interesting)

    targets = [
        "STOCK",
        "ITEMS",
        "DETSTOCK",
        "SITES",
        "DETDESCR",
        "PRICEGROUP",
        "STYPE",
        "INVPRICE",
        "PRICES",
        "ITEMPRICE",
        "STOCKPRICE",
        "PRICEHIST",
        "WAREHOUSE",
        "CATEGORY",
        "CATEGORIES",
    ]
    for t in targets:
        if t not in all_tables:
            continue
        schema = cols(cur, t)
        result["schemas"][t] = schema
        print(f"\n=== {t} ({len(schema)} cols) ===")
        for c in schema:
            print(f"  {c['name']:28} type={c['type']} len={c['len']} scale={c['scale']} prec={c['prec']}")
        try:
            cur.execute(f"SELECT COUNT(*) FROM {t}")
            n = cur.fetchone()[0]
            result["counts"][t] = n
            print(f"  COUNT={n}")
        except Exception as e:
            result["counts"][t] = f"ERR:{e}"
            print("  COUNT ERR", e)
        try:
            fks = ref_constraints(cur, t)
            result["fks"][t] = fks
            for fk in fks[:60]:
                print(
                    f"  FK {fk['child']}.{fk['child_field']} -> {fk['parent']}.{fk['parent_field']} ({fk['constraint']})"
                )
        except Exception as e:
            result["fks"][t] = f"ERR:{e}"
            print("  FK ERR", e)

    # STOCK full sample of price-related
    if "STOCK" in result["schemas"]:
        names = [c["name"] for c in result["schemas"]["STOCK"]]
        priceish = [
            n
            for n in names
            if any(
                k in n.upper()
                for k in (
                    "PRICE",
                    "COST",
                    "PROFIT",
                    "VAT",
                    "PACK",
                    "BAR",
                    "STYPE",
                    "WHERE",
                    "MASDAR",
                    "ITEM",
                    "DESCR",
                    "FREE",
                    "RESERVE",
                    "QTY",
                    "MIN",
                    "MAX",
                    "UNIT",
                    "SUPP",
                    "CAT",
                    "SUB",
                    "OFRE",
                    "ORDER",
                    "BQTY",
                    "BUY",
                    "PAY",
                )
            )
        ]
        # Prefer ROWS over FIRST for this IB dialect
        try:
            sql = f"SELECT {', '.join(priceish)} FROM STOCK WHERE ITEM='F001'"
            colnames, rows = sample_rows(cur, sql, 1)
            result["samples"]["STOCK_F001"] = rows
            print("\nSTOCK F001 non-null:")
            if rows:
                print({k: v for k, v in rows[0].items() if v is not None})
        except Exception as e:
            result["notes"].append(f"STOCK sample: {e}")
            print("STOCK sample ERR", e)

        # Divergence counts price vs pricea
        try:
            cur.execute(
                "SELECT COUNT(*) FROM STOCK WHERE POSPRICE1 IS NOT NULL AND PRICEA IS NOT NULL AND POSPRICE1 <> PRICEA"
            )
            result["counts"]["stock_posprice1_ne_pricea"] = cur.fetchone()[0]
            cur.execute(
                "SELECT COUNT(*) FROM STOCK WHERE PRICEB IS NOT NULL OR PRICEC IS NOT NULL OR PRICED IS NOT NULL OR PRICEE IS NOT NULL OR PRICEF IS NOT NULL"
            )
            result["counts"]["stock_has_price_b_f"] = cur.fetchone()[0]
            cur.execute(
                "SELECT COUNT(*) FROM STOCK WHERE PRICE1 IS NOT NULL OR PRICE2 IS NOT NULL OR PRICE3 IS NOT NULL OR PRICE4 IS NOT NULL"
            )
            result["counts"]["stock_has_price_1_4"] = cur.fetchone()[0]
        except Exception as e:
            result["notes"].append(f"price divergence: {e}")
            # try alternate column names from schema
            print("price divergence ERR", e)

    if "DETSTOCK" in result["schemas"]:
        try:
            colnames, rows = sample_rows(cur, "SELECT * FROM DETSTOCK ROWS 5", 5)
            result["samples"]["DETSTOCK"] = rows
            print("\nDETSTOCK sample", rows)
            # any price cols?
            price_cols = [c["name"] for c in result["schemas"]["DETSTOCK"] if "PRICE" in c["name"].upper()]
            print("DETSTOCK price cols", price_cols)
            result["notes"].append(f"DETSTOCK price cols: {price_cols}")
        except Exception as e:
            print("DETSTOCK ERR", e)

    if "SITES" in result["schemas"]:
        try:
            colnames, rows = sample_rows(cur, "SELECT * FROM SITES ROWS 3", 3)
            result["samples"]["SITES"] = [
                {k: v for k, v in r.items() if v is not None} for r in rows
            ]
            print("\nSITES sample non-null", result["samples"]["SITES"])
            price_cols = [c["name"] for c in result["schemas"]["SITES"] if "PRICE" in c["name"].upper()]
            print("SITES price cols", price_cols)
            result["notes"].append(f"SITES price cols: {price_cols}")
        except Exception as e:
            print("SITES ERR", e)

    if "ITEMS" in result["schemas"]:
        price_site = [
            c["name"]
            for c in result["schemas"]["ITEMS"]
            if any(k in c["name"].upper() for k in ("PRICE", "SITE", "COST", "INV", "WARE"))
        ]
        result["items_price_site_cols"] = price_site
        print("\nITEMS price/site-ish cols", price_site)
        try:
            colnames, rows = sample_rows(
                cur,
                "SELECT ID, MID, ITEM, FTYPE, SITE, TSITE, QTY, PRICE, COST, INVPRICE FROM ITEMS WHERE PRICE IS NOT NULL ROWS 3",
                3,
            )
            result["samples"]["ITEMS"] = rows
            print("ITEMS sample", rows)
        except Exception as e:
            result["notes"].append(f"ITEMS sample: {e}")
            print("ITEMS sample ERR", e)
            # retry with actual columns
            try:
                pick = ["ID", "MID", "ITEM", "FTYPE", "SITE", "QTY"]
                for cand in ("PRICE", "COST", "INVPRICE", "UPRICE", "TSITE", "WHEREIS"):
                    if cand in [c["name"] for c in result["schemas"]["ITEMS"]]:
                        pick.append(cand)
                colnames, rows = sample_rows(
                    cur, f"SELECT {', '.join(pick)} FROM ITEMS ROWS 3", 3
                )
                result["samples"]["ITEMS"] = rows
                print("ITEMS sample retry", rows)
            except Exception as e2:
                print("ITEMS retry ERR", e2)

    # Search ALL user tables for columns named INVPRICE or similar
    print("\n=== Scanning for *PRICE* / INVPRICE columns ===")
    price_hits = []
    for t in all_tables:
        try:
            cur.execute(
                """
                SELECT rf.RDB$FIELD_NAME
                FROM RDB$RELATION_FIELDS rf
                WHERE rf.RDB$RELATION_NAME = ?
                """,
                (t,),
            )
            for (fname,) in cur.fetchall():
                fn = s(fname) or ""
                fu = fn.upper()
                if "PRICE" in fu or fu in ("INV", "INVPRICE", "UPRICE"):
                    price_hits.append(f"{t}.{fn}")
        except Exception:
            continue
    result["price_column_hits"] = price_hits
    for h in price_hits:
        print(" ", h)

    # Check if there's a site master separate from SITES balances
    for t in all_tables:
        if t and t.upper() in ("SITE", "SITEMASTER", "PLACES", "LOCATION", "LOCATIONS", "MAGASIN"):
            result["notes"].append(f"possible site master: {t}")

    OUT.write_text(json.dumps(result, default=str, indent=2), encoding="utf-8")
    print("\nWROTE", OUT)
    cn.close()


if __name__ == "__main__":
    main()
