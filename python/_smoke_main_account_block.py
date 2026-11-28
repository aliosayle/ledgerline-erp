"""API smoke: main/header accounts rejected on SO create; leaf still works."""
from __future__ import annotations

import json
import urllib.error
import urllib.request
from datetime import date
from pathlib import Path

BASE = "http://127.0.0.1:3010"
OUT = Path(__file__).with_name("_smoke_main_account_block.json")
RESULTS: list = []


def req(method: str, path: str, token: str | None = None, body=None):
    data = None if body is None else json.dumps(body).encode()
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    r = urllib.request.Request(BASE + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(r, timeout=30) as resp:
            raw = resp.read().decode()
            return resp.status, json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        raw = e.read().decode(errors="replace")
        try:
            parsed = json.loads(raw) if raw else {"error": str(e)}
        except Exception:
            parsed = {"error": raw or str(e)}
        return e.code, parsed


def check(name: str, ok: bool, detail=None):
    RESULTS.append({"name": name, "pass": bool(ok), "detail": detail})
    print(("PASS" if ok else "FAIL") + "  " + name + (f" — {detail}" if detail is not None else ""))
    return ok


def main():
    RESULTS.clear()
    st, health = req("GET", "/health")
    check("health", st == 200, health)

    st, login = req("POST", "/api/v1/auth/login", body={"username": "admin", "password": "admin123"})
    token = (login.get("data") or {}).get("token")
    check("auth", st == 200 and bool(token), {"status": st})
    if not token:
        OUT.write_text(json.dumps({"results": RESULTS}, indent=2), encoding="utf-8")
        return 1

    # Header sample (code 10 CAPITAL)
    st, search_h = req("GET", "/api/v1/accounts/search?q=10&limit=20", token)
    headers = [
        a
        for a in (search_h.get("data") or [])
        if str(a.get("code") or "") == "10" or a.get("isHeader")
    ]
    header = next((a for a in (search_h.get("data") or []) if str(a.get("code")) == "10"), None)
    if not header:
        header = next((a for a in (search_h.get("data") or []) if a.get("isHeader")), None)
    check("found_header", bool(header), header)

    # postableOnly must not return code 10
    st, search_p = req("GET", "/api/v1/accounts/search?q=10&limit=40&postableOnly=1", token)
    postable = search_p.get("data") or []
    check(
        "search_postable_excludes_10",
        st == 200 and not any(str(a.get("code")) == "10" for a in postable),
        {"count": len(postable), "codes": [a.get("code") for a in postable[:8]]},
    )

    # Leaf customer-like account
    st, search_l = req(
        "GET", "/api/v1/accounts/search?q=411002620-1&limit=10&postableOnly=1", token
    )
    leaf = next(
        (a for a in (search_l.get("data") or []) if str(a.get("code")) == "411002620-1"),
        None,
    )
    if not leaf:
        st, search_l2 = req("GET", "/api/v1/accounts/search?q=411&limit=40&postableOnly=1", token)
        leaf = next((a for a in (search_l2.get("data") or []) if not a.get("isHeader")), None)
    check("found_leaf", bool(leaf), leaf)

    today = date.today().isoformat()

    if header:
        st, body = req(
            "POST",
            "/api/v1/sales-orders",
            token,
            {
                "docType": "sales_order",
                "status": "draft",
                "orderDate": today,
                "customerAccountId": header["id"],
                "lines": [{"itemCode": "X", "qty": 1, "price": 1, "lineTotal": 1}],
            },
        )
        err = str(body.get("error") or body.get("message") or body)
        check(
            "so_create_header_rejected",
            st == 400 and ("main" in err.lower() or "header" in err.lower()),
            {"status": st, "error": err},
        )

        st, vbody = req(
            "POST",
            "/api/v1/vouchers",
            token,
            {
                "docType": "receipt",
                "voucherDate": today,
                "partyAccountId": header["id"],
                "amount": 1,
            },
        )
        verr = str(vbody.get("error") or vbody.get("message") or vbody)
        check(
            "voucher_create_header_rejected",
            st == 400 and ("main" in verr.lower() or "header" in verr.lower()),
            {"status": st, "error": verr},
        )

    if leaf:
        st, sobody = req(
            "POST",
            "/api/v1/sales-orders",
            token,
            {
                "docType": "sales_order",
                "status": "draft",
                "orderDate": today,
                "customerAccountId": leaf["id"],
                "lines": [
                    {
                        "itemCode": "SMOKE-MAIN-BLOCK",
                        "description": "leaf ok",
                        "qty": 1,
                        "pack": 1,
                        "price": 1,
                        "lineTotal": 1,
                    }
                ],
            },
        )
        so = (sobody.get("data") or {}) if isinstance(sobody, dict) else {}
        so_id = so.get("id")
        check("so_create_leaf_ok", st in (200, 201) and bool(so_id), {"status": st, "id": so_id})
        if so_id:
            req("DELETE", f"/api/v1/sales-orders/{so_id}", token)

    OUT.write_text(json.dumps({"results": RESULTS}, indent=2), encoding="utf-8")
    ok = all(r["pass"] for r in RESULTS)
    print("OK" if ok else "FAILED")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
