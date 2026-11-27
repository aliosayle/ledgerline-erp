"""Smoke Phases 0–4 stock ledger against local ATLAS API."""
from __future__ import annotations

import json
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:3010/api/v1"


def req(method, path, body=None, token=None):
    data = None if body is None else json.dumps(body).encode()
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    r = urllib.request.Request(BASE + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(r, timeout=60) as resp:
            return resp.status, json.loads(resp.read().decode())
    except urllib.error.HTTPError as e:
        raw = e.read().decode()
        try:
            payload = json.loads(raw)
        except Exception:
            payload = {"raw": raw}
        return e.code, payload


def main():
    st, login = req("POST", "/auth/login", {"username": "admin", "password": "admin123"})
    assert st == 200, login
    token = login.get("token") or (login.get("data") or {}).get("token")
    assert token, login
    print("LOGIN ok")

    st, items = req("GET", "/stock-items", token=token)
    assert st == 200, items
    n = len(items.get("data") or [])
    print("ITEMS", n)
    assert 900 <= n <= 1200, n

    f001 = next(i for i in items["data"] if i["itemCode"] == "F001")
    print("F001 before", {k: f001[k] for k in ("qty", "freeQty", "reserveQty", "orderQty", "bQty")})
    qty0 = float(f001["qty"])
    res0 = float(f001["reserveQty"])
    free0 = float(f001["freeQty"])
    assert abs(free0 - max(0, qty0 - res0)) < 0.01, (free0, qty0, res0)

    # Find a customer + supplier account
    st, accts = req("GET", "/accounts", token=token)
    assert st == 200, accts
    cust = next((a for a in accts["data"] if str(a.get("code", "")).startswith("411")), None)
    supp = next((a for a in accts["data"] if str(a.get("code", "")).startswith("40") or str(a.get("code", "")).startswith("46")), None)
    if not cust:
        cust = accts["data"][0]
    if not supp:
        supp = accts["data"][1] if len(accts["data"]) > 1 else accts["data"][0]
    print("cust", cust["code"], "supp", supp["code"])

    # SO → reserve
    st, so = req(
        "POST",
        "/sales-orders",
        {
            "docType": "sales_order",
            "customerAccountId": cust["id"],
            "orderDate": "2026-11-27",
            "lines": [{"itemCode": "F001", "qty": 5, "pack": 1, "price": 20, "vatPct": 0}],
        },
        token,
    )
    assert st in (200, 201), so
    so_id = so["data"]["id"]
    st, so_post = req("POST", f"/sales-orders/{so_id}/post", {}, token)
    print("SO post", st, so_post.get("error") or so_post.get("data", {}).get("status"))
    assert st == 200, so_post

    st, f001b = req("GET", "/stock-items/by-code/F001", token=token)
    f001b = f001b["data"]
    print("F001 after SO", {k: f001b[k] for k in ("qty", "freeQty", "reserveQty")})
    assert float(f001b["reserveQty"]) == res0 + 5
    assert float(f001b["qty"]) == qty0
    assert float(f001b["freeQty"]) == max(0, qty0 - (res0 + 5))

    # Adjust In +10
    st, adj = req(
        "POST",
        "/stock-documents",
        {
            "docType": "stock_adjust_in",
            "docDate": "2026-11-27",
            "note": "smoke adjust in",
            "lines": [{"itemCode": "F001", "qty": 10}],
        },
        token,
    )
    assert st in (200, 201), adj
    st, adjp = req("POST", f"/stock-documents/{adj['data']['id']}/post", {}, token)
    assert st == 200, adjp
    print("AI post", adjp["data"]["status"])

    st, f001c = req("GET", "/stock-items/by-code/F001", token=token)
    f001c = f001c["data"]
    print("F001 after AI", {k: f001c[k] for k in ("qty", "freeQty", "reserveQty")})
    assert float(f001c["qty"]) == qty0 + 10

    # Opening +3
    st, oq = req(
        "POST",
        "/stock-documents",
        {
            "docType": "stock_opening",
            "docDate": "2026-11-27",
            "lines": [{"itemCode": "F001", "qty": 3}],
        },
        token,
    )
    assert st in (200, 201), oq
    st, oqp = req("POST", f"/stock-documents/{oq['data']['id']}/post", {}, token)
    assert st == 200, oqp

    # Adjust Out -2
    st, ao = req(
        "POST",
        "/stock-documents",
        {
            "docType": "stock_adjust_out",
            "docDate": "2026-11-27",
            "lines": [{"itemCode": "F001", "qty": 2}],
        },
        token,
    )
    assert st in (200, 201), ao
    st, aop = req("POST", f"/stock-documents/{ao['data']['id']}/post", {}, token)
    assert st == 200, aop

    # Transfer (net 0)
    st, tr = req(
        "POST",
        "/stock-documents",
        {
            "docType": "stock_transfer",
            "docDate": "2026-11-27",
            "siteFrom": "10",
            "siteTo": "20",
            "lines": [{"itemCode": "F001", "qty": 1}],
        },
        token,
    )
    assert st in (200, 201), tr
    st, trp = req("POST", f"/stock-documents/{tr['data']['id']}/post", {}, token)
    assert st == 200, trp

    st, f001d = req("GET", "/stock-items/by-code/F001", token=token)
    f001d = f001d["data"]
    print("F001 after AO/OQ/AT", {k: f001d[k] for k in ("qty", "freeQty", "reserveQty", "bQty")})
    # qty0 +10 opening+3 adjust-out-2 transfer net0 = qty0+11
    assert abs(float(f001d["qty"]) - (qty0 + 11)) < 0.01, f001d

    # SI -4 qty
    st, si = req(
        "POST",
        "/sales-orders",
        {
            "docType": "sales_invoice",
            "customerAccountId": cust["id"],
            "orderDate": "2026-11-27",
            "lines": [{"itemCode": "F001", "qty": 4, "pack": 1, "price": 20, "vatPct": 0}],
        },
        token,
    )
    assert st in (200, 201), si
    st, sip = req("POST", f"/sales-orders/{si['data']['id']}/post", {}, token)
    print("SI post", st, sip.get("error") or sip.get("data", {}).get("status"))
    assert st == 200, sip

    # PO confirm on-order
    st, po = req(
        "POST",
        "/purchase-orders",
        {
            "docType": "purchase_order",
            "supplierAccountId": supp["id"],
            "orderDate": "2026-11-27",
            "lines": [{"itemCode": "F001", "qty": 7, "pack": 1, "price": 18, "vatPct": 0}],
        },
        token,
    )
    assert st in (200, 201), po
    st, pop = req("POST", f"/purchase-orders/{po['data']['id']}/post", {}, token)
    print("PO post", st, pop.get("error") or pop.get("data", {}).get("status"))
    assert st == 200, pop

    st, f001e = req("GET", "/stock-items/by-code/F001", token=token)
    f001e = f001e["data"]
    print("F001 final", {k: f001e[k] for k in ("qty", "freeQty", "reserveQty", "orderQty", "bQty")})
    assert float(f001e["orderQty"]) >= 7

    st, mv = req("GET", "/stock-items/by-code/F001/movements?limit=50", token=token)
    assert st == 200, mv
    print("MOVEMENTS", len(mv["data"]), [m["docType"] for m in mv["data"][:12]])
    assert len(mv["data"]) >= 5

    print("SMOKE OK")


if __name__ == "__main__":
    main()
