"""Thorough scope enforcement: allowlist, SCOPE_DENIED, fail-closed, admin bypass."""
import json
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:3010"


def req(method, path, token=None, body=None):
    data = None if body is None else json.dumps(body).encode()
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    r = urllib.request.Request(BASE + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(r, timeout=60) as res:
            return res.status, json.loads(res.read().decode())
    except urllib.error.HTTPError as e:
        raw = e.read().decode()
        try:
            body_j = json.loads(raw)
        except Exception:
            body_j = {"raw": raw}
        return e.code, body_j


def main():
    _, login = req("POST", "/api/v1/auth/login", body={"username": "admin", "password": "admin123"})
    admin = login["data"]["token"]
    assert login["data"]["user"].get("isAdmin") is True

    # Sample entities
    _, accounts = req("GET", "/api/v1/accounts?limit=5", token=admin)
    a1, a2 = accounts["data"][0], accounts["data"][1]
    _, items = req("GET", "/api/v1/stock-items?limit=5", token=admin)
    i1, i2 = items["data"][0], items["data"][1]
    _, deps = req("GET", "/api/v1/masters/departments", token=admin)
    d1, d2 = deps["data"][0], deps["data"][1]
    _, sites = req("GET", "/api/v1/stock-items/sites/search?limit=5", token=admin)
    s1, s2 = sites["data"][0]["code"], sites["data"][1]["code"]

    # Upsert thorough_scoped user
    _, users = req("GET", "/api/v1/users", token=admin)
    existing = next((u for u in users["data"] if u["username"] == "thorough_scoped"), None)
    if existing:
        uid = existing["id"]
        req("PUT", f"/api/v1/users/{uid}", token=admin, body={"password": "Thorough123!", "isActive": True})
    else:
        _, created = req(
            "POST",
            "/api/v1/users",
            token=admin,
            body={
                "username": "thorough_scoped",
                "email": "thorough_scoped@atlas.local",
                "password": "Thorough123!",
                "firstName": "Thorough",
                "lastName": "Scoped",
                "role": "user",
            },
        )
        uid = created["data"]["id"]

    # --- Fail-closed: no scopes ---
    req(
        "PUT",
        f"/api/v1/users/{uid}/access",
        token=admin,
        body={
            "roleIds": [],
            "directPermissionNames": [
                "dashboard:view_list",
                "accounts:view_list",
                "accounts:view_detail",
                "stock:view_list",
                "stock:view_detail",
                "masters_departments:view_list",
                "vouchers:view_list",
                "vouchers:create",
            ],
            "scopes": [],  # none for all entity types
        },
    )
    _, ulogin = req(
        "POST", "/api/v1/auth/login", body={"username": "thorough_scoped", "password": "Thorough123!"}
    )
    tok = ulogin["data"]["token"]
    assert ulogin["data"]["user"].get("isAdmin") in (False, None)

    checks = []

    def check(label, ok, detail=""):
        checks.append((label, ok, detail))

    code, body = req("GET", "/api/v1/accounts?limit=20", token=tok)
    check("fail-closed accounts empty", code == 200 and len(body.get("data") or []) == 0, code)

    code, body = req("GET", f"/api/v1/accounts/{a1['id']}", token=tok)
    check(
        "fail-closed account get SCOPE_DENIED",
        code == 403 and body.get("code") == "SCOPE_DENIED",
        body.get("code"),
    )

    code, body = req("GET", "/api/v1/stock-items?limit=20", token=tok)
    check("fail-closed stock empty", code == 200 and len(body.get("data") or []) == 0, code)

    code, body = req("GET", "/api/v1/masters/departments", token=tok)
    check("fail-closed departments empty", code == 200 and len(body.get("data") or []) == 0, code)

    # --- Allowlist ---
    req(
        "PUT",
        f"/api/v1/users/{uid}/access",
        token=admin,
        body={
            "roleIds": [],
            "directPermissionNames": [
                "dashboard:view_list",
                "accounts:view_list",
                "accounts:view_detail",
                "stock:view_list",
                "stock:view_detail",
                "stock_ops:view_list",
                "stock_ops:transfer",
                "masters_departments:view_list",
                "vouchers:view_list",
                "vouchers:create",
                "vouchers:post",
            ],
            "scopes": [
                {"entityType": "account", "scopeMode": "include", "entityId": a1["id"]},
                {"entityType": "stock_item", "scopeMode": "include", "entityId": i1["id"]},
                {"entityType": "department", "scopeMode": "include", "entityId": d1["id"]},
                {"entityType": "site", "scopeMode": "include", "entityId": s1},
            ],
        },
    )
    _, ulogin = req(
        "POST", "/api/v1/auth/login", body={"username": "thorough_scoped", "password": "Thorough123!"}
    )
    tok = ulogin["data"]["token"]

    code, body = req("GET", "/api/v1/accounts?limit=50", token=tok)
    ids = {r["id"] for r in body.get("data") or []}
    check("allowlist accounts only a1", code == 200 and ids == {a1["id"]}, len(ids))

    code, body = req("GET", f"/api/v1/accounts/{a2['id']}", token=tok)
    check("a2 SCOPE_DENIED", code == 403 and body.get("code") == "SCOPE_DENIED", body.get("code"))

    code, body = req("GET", f"/api/v1/accounts/{a1['id']}", token=tok)
    check("a1 allowed", code == 200, code)

    code, body = req("GET", "/api/v1/stock-items?limit=50", token=tok)
    iids = {r["id"] for r in body.get("data") or []}
    check("allowlist stock only i1", code == 200 and iids == {i1["id"]}, len(iids))

    code, body = req("GET", f"/api/v1/stock-items/{i2['id']}", token=tok)
    check("i2 SCOPE_DENIED", code == 403 and body.get("code") == "SCOPE_DENIED", body.get("code"))

    code, body = req("GET", "/api/v1/masters/departments", token=tok)
    dids = {r["id"] for r in body.get("data") or []}
    check("allowlist dept only d1", code == 200 and dids == {d1["id"]}, len(dids))

    code, body = req(
        "POST",
        "/api/v1/vouchers",
        token=tok,
        body={"docType": "receipt", "amount": 1, "department": d2["name"], "partyAccountId": a1["id"]},
    )
    check(
        "voucher foreign dept SCOPE_DENIED",
        code == 403 and body.get("code") == "SCOPE_DENIED",
        body.get("code"),
    )

    code, body = req("GET", "/api/v1/stock-items/sites/search?limit=20", token=tok)
    scodes = {r["code"] for r in body.get("data") or []}
    check("sites allowlist", code == 200 and s1 in scodes and s2 not in scodes, scodes)

    code, body = req(
        "POST",
        "/api/v1/stock-documents",
        token=tok,
        body={
            "docType": "stock_transfer",
            "siteFrom": s1,
            "siteTo": s2,
            "lines": [{"itemCode": i1.get("itemCode") or i1.get("code"), "qty": 1}],
        },
    )
    check(
        "transfer foreign site SCOPE_DENIED",
        code == 403 and body.get("code") == "SCOPE_DENIED",
        body.get("code"),
    )

    # --- Admin bypass (DB isAdmin) ---
    code, body = req("GET", "/api/v1/accounts?limit=5", token=admin)
    check("admin accounts not empty", code == 200 and len(body.get("data") or []) >= 2, code)

    code, body = req("GET", f"/api/v1/accounts/{a2['id']}", token=admin)
    check("admin a2 ok", code == 200, code)

    code, body = req("GET", "/api/v1/masters/departments", token=admin)
    check("admin all departments", code == 200 and len(body.get("data") or []) > 1, code)

    # JWT must not grant admin: set thorough user scopes empty but don't trust client role
    # (already verified isAdmin false above)

    failed = [c for c in checks if not c[1]]
    for label, ok, detail in checks:
        print(f"{'PASS' if ok else 'FAIL':4} {label} ({detail})")
    print(f"SUMMARY {len(checks) - len(failed)}/{len(checks)} pass")
    if failed:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
