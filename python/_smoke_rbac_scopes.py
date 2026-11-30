"""Prove account entity scopes on CoA search, party mutate, orthogonal history."""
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
        with urllib.request.urlopen(r, timeout=120) as res:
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

    # Pick two postable accounts
    _, search = req("GET", "/api/v1/accounts/search?q=1&limit=20&postableOnly=1", token=admin)
    accounts = search["data"]
    assert len(accounts) >= 2, "need sample accounts"
    a1, a2 = accounts[0], accounts[1]
    print("sample", a1["code"], a2["code"])

    _, roles = req("GET", "/api/v1/roles", token=admin)
    cashier = next(r for r in roles["data"] if r["code"] == "cashier")

    # Upsert scoped_demo user with only a1 in account scope
    _, users = req("GET", "/api/v1/users", token=admin)
    existing = next((u for u in users["data"] if u["username"] == "scoped_demo"), None)
    if existing:
        uid = existing["id"]
        req("PUT", f"/api/v1/users/{uid}", token=admin, body={"password": "Scoped123!", "isActive": True})
    else:
        code, created = req(
            "POST",
            "/api/v1/users",
            token=admin,
            body={
                "username": "scoped_demo",
                "email": "scoped_demo@atlas.local",
                "password": "Scoped123!",
                "firstName": "Scope",
                "lastName": "Demo",
                "role": "user",
                "roleIds": [cashier["id"]],
                "permissionNames": [],
            },
        )
        assert code == 201, created
        uid = created["data"]["id"]

    code, access = req(
        "PUT",
        f"/api/v1/users/{uid}/access",
        token=admin,
        body={
            "roleIds": [cashier["id"]],
            "directPermissionNames": [],
            "scopes": [
                {
                    "entityType": "account",
                    "scopeMode": "include",
                    "entityId": a1["id"],
                },
                {"entityType": "department", "scopeMode": "all"},
            ],
        },
    )
    assert code == 200, access
    print("scoped_access_ok", len(access.get("data", {}).get("scopes") or access.get("scopes") or []))

    _, clogin = req(
        "POST", "/api/v1/auth/login", body={"username": "scoped_demo", "password": "Scoped123!"}
    )
    ctoken = clogin["data"]["token"]
    print("scoped_perms", sorted(clogin["data"]["user"].get("permissions") or []))

    # Search should only return a1 (or empty if a1 not matching q — search without filter)
    st, sres = req("GET", "/api/v1/accounts/search?limit=50&postableOnly=1", token=ctoken)
    assert st == 200, sres
    ids = {r["id"] for r in sres["data"]}
    print("search_count", len(ids), "has_a1", a1["id"] in ids, "has_a2", a2["id"] in ids)
    assert a1["id"] in ids
    assert a2["id"] not in ids

    # Direct get a2 → SCOPE_DENIED
    st, g2 = req("GET", f"/api/v1/accounts/{a2['id']}", token=ctoken)
    print("get_a2", st, g2.get("code"))
    assert st == 403 and g2.get("code") == "SCOPE_DENIED"

    # Get a1 OK
    st, g1 = req("GET", f"/api/v1/accounts/{a1['id']}", token=ctoken)
    assert st == 200, g1

    # Movements on a1 → need history verb (cashier lacks) → 403 PERMISSION
    st, mv = req("GET", f"/api/v1/accounts/{a1['id']}/movements?take=1", token=ctoken)
    print("movements_a1", st, mv.get("code"))
    assert st == 403 and mv.get("code") == "PERMISSION_DENIED"

    # Create voucher with out-of-scope party → SCOPE_DENIED
    st, bad = req(
        "POST",
        "/api/v1/vouchers",
        token=ctoken,
        body={
            "docType": "receipt",
            "voucherDate": "2026-11-30",
            "partyAccountId": a2["id"],
            "amount": 1,
            "lines": [],
        },
    )
    print("voucher_out_of_scope", st, bad.get("code"), bad.get("error"))
    assert st == 403 and bad.get("code") == "SCOPE_DENIED"

    # Admin still sees both
    st, admin_s = req("GET", "/api/v1/accounts/search?limit=50&postableOnly=1", token=admin)
    admin_ids = {r["id"] for r in admin_s["data"]}
    assert a1["id"] in admin_ids and a2["id"] in admin_ids

    print("SCOPE_SMOKE_OK")


if __name__ == "__main__":
    main()
