"""Seed ~100k supermarket-like stock_items tagged for easy delete.

Marker:
  item_code LIKE 'STRESS-%'
  stock_type = 'STRESS'
  masdar = 'STRESS-SEED'
  source_item = same as item_code (unique)

Delete later (does NOT touch Minerva/real stock):
  DELETE FROM stock_items WHERE stock_type = 'STRESS' OR item_code LIKE 'STRESS-%';
"""
from __future__ import annotations

import math
import time
import uuid

import mysql.connector

HOST = "localhost"
USER = "root"
PASSWORD = "goldfish"
DB = "ledgerline_erp"
TOTAL = 100_000
BATCH = 2000

# Supermarket-ish name fragments
BRANDS = [
    "Fresh", "Farm", "Daily", "Gold", "Sunny", "Green", "City", "Home", "Prime", "Value",
    "Ocean", "Baker", "Dairy", "Crunch", "Sweet", "Pure", "Happy", "Local", "Market", "Select",
]
NOUNS = [
    "Milk", "Bread", "Eggs", "Rice", "Pasta", "Soap", "Shampoo", "Juice", "Yogurt", "Cheese",
    "Chicken", "Beef", "Tomato", "Onion", "Apple", "Banana", "Water", "Coffee", "Tea", "Sugar",
    "Salt", "Oil", "Flour", "Butter", "Cereal", "Chips", "Biscuits", "Detergent", "Tissue", "Diapers",
]
SIZES = ["250g", "500g", "1kg", "1.5kg", "2kg", "330ml", "500ml", "1L", "1.5L", "2L", "6pk", "12pk"]


def desc_for(i: int) -> str:
    b = BRANDS[i % len(BRANDS)]
    n = NOUNS[(i // len(BRANDS)) % len(NOUNS)]
    s = SIZES[(i // (len(BRANDS) * len(NOUNS))) % len(SIZES)]
    return f"{b} {n} {s}"


def main() -> None:
    c = mysql.connector.connect(host=HOST, user=USER, password=PASSWORD, database=DB)
    cur = c.cursor()
    cur.execute("SELECT COUNT(*) FROM stock_items WHERE stock_type='STRESS' OR item_code LIKE 'STRESS-%'")
    existing = int(cur.fetchone()[0])
    print(f"existing_stress={existing}")

    # Idempotent: top up to TOTAL
    need = max(0, TOTAL - existing)
    if need == 0:
        print("already_at_target")
        cur.close()
        c.close()
        return

    # Start index after highest STRESS-NNNNNN if present
    cur.execute(
        "SELECT item_code FROM stock_items WHERE item_code LIKE 'STRESS-%' ORDER BY item_code DESC LIMIT 1"
    )
    row = cur.fetchone()
    start = 1
    if row and row[0]:
        try:
            start = int(str(row[0]).split("-", 1)[1]) + 1
        except Exception:
            start = existing + 1

    print(f"seeding need={need} start={start} batch={BATCH}")
    sql = (
        "INSERT IGNORE INTO stock_items ("
        "id, item_code, description, description2, price, qty, free_qty, reserve_qty, "
        "vat_pct, pack, stock_type, masdar, source_item, barcode, category_code, category_name, is_active"
        ") VALUES ("
        "%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,1)"
    )

    t0 = time.time()
    inserted = 0
    i = start
    remaining = need
    while remaining > 0:
        n = min(BATCH, remaining)
        vals = []
        for k in range(n):
            idx = i + k
            code = f"STRESS-{idx:06d}"
            price = round(0.5 + (idx % 997) * 0.07, 2)
            qty = float((idx % 500) + 1)
            vals.append(
                (
                    str(uuid.uuid4()),
                    code,
                    desc_for(idx),
                    "STRESS-SEED supermarket catalogue",
                    price,
                    qty,
                    qty,
                    0.0,
                    16.0 if idx % 3 else 0.0,
                    1.0,
                    "STRESS",
                    "STRESS-SEED",
                    code,
                    f"8{idx:012d}"[-13:],
                    "STRESS",
                    "Stress Test",
                )
            )
        cur.executemany(sql, vals)
        c.commit()
        inserted += cur.rowcount if cur.rowcount and cur.rowcount > 0 else n
        remaining -= n
        i += n
        if (TOTAL - remaining) % 10000 < BATCH or remaining == 0:
            elapsed = time.time() - t0
            print(f"progress inserted~{inserted} remaining={remaining} elapsed={elapsed:.1f}s")

    cur.execute("SELECT COUNT(*) FROM stock_items WHERE stock_type='STRESS'")
    stress = cur.fetchone()[0]
    cur.execute("SELECT COUNT(*) FROM stock_items")
    total = cur.fetchone()[0]
    cur.execute("SELECT COUNT(*) FROM stock_items WHERE stock_type='STRESS' OR item_code LIKE 'STRESS-%'")
    tagged = cur.fetchone()[0]
    print(f"done stress_type={stress} tagged={tagged} stock_total={total} secs={time.time()-t0:.1f}")
    cur.close()
    c.close()


if __name__ == "__main__":
    main()
