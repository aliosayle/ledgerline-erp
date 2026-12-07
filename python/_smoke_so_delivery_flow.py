"""Full flow smoke: SO post (reserve) → DO → confirm → check no GL on SO."""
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
    print("login ok")

    st, accts = req("GET", "/accounts/search?q=4110002&limit=5", token=token)
    accounts = accts.get("data") or []
    cust = next(
        (a for a in accounts if not a.get("isHeader") and not a.get("header")),
        accounts[0] if accounts else None,
    )
    assert cust, "no customer account"
    print("customer", cust.get("code"), cust.get("id"))

    st, items = req("GET", "/stock-items/search?q=F001&limit=5", token=token)
    items = items.get("data") or []
    item = items[0] if items else None
    assert item, "no stock item"
    code = item.get("itemCode") or item.get("item_code")
    print("item", code, "qty", item.get("qty"), "reserve", item.get("reserveQty") or item.get("reserve_qty"))
    before_qty = float(item.get("qty") or 0)
    before_reserve = float(item.get("reserveQty") or item.get("reserve_qty") or 0)

    st, sites = req("GET", "/stock-items/sites/search?q=&limit=10", token=token)
    site_rows = sites.get("data") or []
    site = (site_rows[0].get("code") if site_rows else None) or "10"
    print("site", site)

    # Create SO draft
    so_body = {
        "docType": "sales_order",
        "customerAccountId": cust["id"],
        "warehouse": site,
        "orderDate": "2026-12-07",
        "lines": [
            {
                "itemCode": code,
                "qty": 1,
                "pack": 1,
                "frac": 0,
                "price": 10,
                "vatPct": 0,
            }
        ],
    }
    st, created = req("POST", "/sales-orders", so_body, token=token)
    assert st < 400, created
    so = created["data"]
    so_id = so["id"]
    print("SO created", so.get("docNo"), so_id)

    st, posted = req("POST", f"/sales-orders/{so_id}/post", {}, token=token)
    assert st < 400, posted
    so = posted["data"]
    print(
        "SO posted",
        "status=",
        so.get("status"),
        "journal=",
        so.get("postedJournalId"),
        "postedAt=",
        so.get("postedAt"),
        "stockCommitted=",
        so.get("stockCommitted"),
    )
    assert so.get("postedJournalId") in (None, ""), "SO must not post GL"
    assert so.get("postedAt") or so.get("stockCommitted"), "SO must be marked posted"

    st, item2 = req("GET", f"/stock-items/by-code/{code}", token=token)
    mid = (item2.get("data") or item2) if st < 400 else {}
    mid_qty = float(mid.get("qty") or before_qty)
    mid_reserve = float(mid.get("reserveQty") or mid.get("reserve_qty") or 0)
    print("after SO post qty", mid_qty, "reserve", mid_reserve)
    assert abs(mid_qty - before_qty) < 0.001, "SO post must not change on-hand"
    assert mid_reserve >= before_reserve + 0.999, "SO post must increase reserve"

    # Delivery order
    do_body = {
        "sourceOrderId": so_id,
        "site": site,
        "docDate": "2026-12-07",
        "lines": [{"itemCode": code, "qty": 1, "description": "smoke"}],
    }
    st, do_c = req("POST", "/delivery-orders", do_body, token=token)
    assert st < 400, do_c
    do = do_c["data"]
    do_id = do["id"]
    print("DO draft", do.get("docNo"), do.get("status"))

    st, do_p = req("POST", f"/delivery-orders/{do_id}/post", {}, token=token)
    assert st < 400, do_p
    do = do_p["data"]
    print("DO posted", do.get("status"))
    assert do.get("status") == "pending_depot"

    st, pending = req("GET", "/delivery-orders?pendingOnly=1", token=token)
    assert any(x["id"] == do_id for x in (pending.get("data") or []))
    print("pending queue contains DO")

    st, do_ok = req("POST", f"/delivery-orders/{do_id}/confirm", {}, token=token)
    assert st < 400, do_ok
    do = do_ok["data"]
    print("DO confirmed", do.get("status"))
    assert do.get("status") == "delivered"

    st, item3 = req("GET", f"/stock-items/by-code/{code}", token=token)
    after = (item3.get("data") or item3) if st < 400 else {}
    after_qty = float(after.get("qty") or 0)
    after_reserve = float(after.get("reserveQty") or after.get("reserve_qty") or 0)
    print("after DO confirm qty", after_qty, "reserve", after_reserve)
    assert after_qty <= mid_qty - 0.999, "depot confirm must decrease on-hand"
    assert after_reserve <= mid_reserve - 0.999, "depot confirm must decrease reserve"

    st, ful = req("GET", f"/delivery-orders/fulfillment/{so_id}", token=token)
    print("fulfillment remaining", (ful.get("data") or {}).get("lineSummary"))

    # Receipt linked to SO
    st, cash = req("GET", "/accounts/search?q=5302&limit=10", token=token)
    cash_rows = cash.get("data") or []
    cash_acct = next(
        (a for a in cash_rows if not a.get("isHeader") and str(a.get("code", "")).startswith("53")),
        cash_rows[0] if cash_rows else None,
    )
    if cash_acct:
        rc_body = {
            "docType": "receipt",
            "partyAccountId": cust["id"],
            "cashAccountId": cash_acct["id"],
            "amount": 5,
            "voucherDate": "2026-12-07",
            "sourceOrderId": so_id,
            "note": "smoke receipt linked to SO",
        }
        st, rc = req("POST", "/vouchers", rc_body, token=token)
        print("receipt create", st, (rc.get("data") or {}).get("id"), (rc.get("data") or {}).get("sourceOrderId"))
        if st < 400 and (rc.get("data") or {}).get("id"):
            st2, rcp = req("POST", f"/vouchers/{rc['data']['id']}/post", {}, token=token)
            print("receipt post", st2)

    print("FLOW_OK")


if __name__ == "__main__":
    main()
