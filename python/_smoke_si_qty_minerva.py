"""Minerva-simple SI: post without DO must qty-out + AR journal."""
from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request

BASE = os.environ.get("ATLAS_API", "http://127.0.0.1:3010/api/v1")
USER = os.environ.get("ATLAS_USER", "admin")
PASS = os.environ.get("ATLAS_PASS", "admin123")


def req(method: str, path: str, body=None, token=None):
    data = None if body is None else json.dumps(body).encode("utf-8")
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    r = urllib.request.Request(BASE + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(r, timeout=90) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="replace")
        try:
            j = json.loads(raw)
        except Exception:
            j = {"raw": raw}
        print("HTTP", e.code, path, j)
        return e.code, j


def main():
    st, login = req("POST", "/auth/login", {"username": USER, "password": PASS})
    token = (login.get("data") or {}).get("token")
    assert token, login

    # Delivery routes must be gone
    st, do = req("GET", "/delivery-orders", token=token)
    assert st == 404, f"delivery-orders still mounted: {st} {do}"
    print("delivery-orders gone:", st)

    st, accts = req("GET", "/accounts/search?q=4110002&limit=5", token=token)
    accounts = accts.get("data") or []
    cust = next(
        (a for a in accounts if not a.get("isHeader") and not a.get("header")),
        accounts[0] if accounts else None,
    )
    assert cust, "no customer"
    st, items = req("GET", "/stock-items/search?q=F001&limit=5", token=token)
    items = items.get("data") or []
    item = items[0] if items else None
    assert item, "no item"
    code = item.get("itemCode") or item.get("item_code")
    before_qty = float(item.get("qty") or 0)
    print("item", code, "qty_before", before_qty)

    si_body = {
        "docType": "sales_invoice",
        "customerAccountId": cust["id"],
        "orderDate": "2026-12-08",
        "lines": [
            {
                "itemCode": code,
                "qty": 1,
                "pack": 1,
                "frac": 0,
                "price": 25,
                "vatPct": 0,
            }
        ],
    }
    st, created = req("POST", "/sales-orders", si_body, token=token)
    assert st in (200, 201), created
    si = created.get("data") or {}
    si_id = si.get("id")
    assert si_id, created
    print("SI draft", si.get("docNo"), si_id)

    st, posted = req("POST", f"/sales-orders/{si_id}/post", token=token)
    assert st == 200, posted
    si = posted.get("data") or {}
    assert si.get("postedJournalId"), f"SI missing journal: {si}"
    assert si.get("stockCommitted") in (True, 1), f"SI stock not committed: {si}"
    print("SI posted journal", si.get("postedJournalId"), "stockCommitted", si.get("stockCommitted"))

    st, after = req("GET", f"/stock-items/search?q={code}&limit=5", token=token)
    rows = after.get("data") or []
    hit = next((r for r in rows if (r.get("itemCode") or r.get("item_code")) == code), rows[0] if rows else None)
    after_qty = float((hit or {}).get("qty") or 0)
    print("qty_after", after_qty, "delta", after_qty - before_qty)
    assert after_qty == before_qty - 1, f"expected qty -1, got {before_qty} -> {after_qty}"

    # SO still posts GL + reserve
    so_body = {
        "docType": "sales_order",
        "customerAccountId": cust["id"],
        "orderDate": "2026-12-08",
        "lines": [
            {
                "itemCode": code,
                "qty": 1,
                "pack": 1,
                "frac": 0,
                "price": 12,
                "vatPct": 0,
            }
        ],
    }
    st, so_c = req("POST", "/sales-orders", so_body, token=token)
    so = so_c.get("data") or {}
    so_id = so.get("id")
    st, so_p = req("POST", f"/sales-orders/{so_id}/post", token=token)
    assert st == 200, so_p
    so = so_p.get("data") or {}
    assert so.get("postedJournalId"), f"SO missing journal (reserve-only still?): {so}"
    assert so.get("stockCommitted") in (True, 1)
    print("SO posted journal", so.get("postedJournalId"), "stockCommitted", so.get("stockCommitted"))
    print("FLOW_OK minerva-simple SI qty-out + SO GL+reserve")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        print("FAIL", e)
        sys.exit(1)
