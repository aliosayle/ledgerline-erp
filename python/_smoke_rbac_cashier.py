"""Create cashier user and prove API page gates (server-side)."""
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
    admin_token = login["data"]["token"]

    _, roles = req("GET", "/api/v1/roles", token=admin_token)
    cashier = next(r for r in roles["data"] if r["code"] == "cashier")

    # Upsert cashier_demo
    _, users = req("GET", "/api/v1/users", token=admin_token)
    existing = next((u for u in users["data"] if u["username"] == "cashier_demo"), None)
    if existing:
        user_id = existing["id"]
        req(
            "PUT",
            f"/api/v1/users/{user_id}",
            token=admin_token,
            body={"password": "Cashier123!", "isActive": True, "role": "user"},
        )
    else:
        code, created = req(
            "POST",
            "/api/v1/users",
            token=admin_token,
            body={
                "username": "cashier_demo",
                "email": "cashier_demo@atlas.local",
                "password": "Cashier123!",
                "firstName": "Cash",
                "lastName": "Demo",
                "role": "user",
                "roleIds": [cashier["id"]],
                "permissionNames": [],
            },
        )
        print("create", code, created.get("success"), created.get("error"))
        user_id = created["data"]["id"]

    # Ensure access = cashier role only
    code, access = req(
        "PUT",
        f"/api/v1/users/{user_id}/access",
        token=admin_token,
        body={
            "roleIds": [cashier["id"]],
            "directPermissionNames": [],
            "scopes": [
                {"entityType": "account", "scopeMode": "all"},
                {"entityType": "department", "scopeMode": "all"},
            ],
        },
    )
    print("set_access", code, access.get("effectiveIsAdmin"), len(access.get("effectivePermissions") or []))

    code, clogin = req(
        "POST", "/api/v1/auth/login", body={"username": "cashier_demo", "password": "Cashier123!"}
    )
    cu = clogin["data"]["user"]
    ctoken = clogin["data"]["token"]
    print(
        "cashier_login",
        {
            "isAdmin": cu.get("isAdmin"),
            "roleCodes": cu.get("roleCodes"),
            "perms": sorted(cu.get("permissions") or []),
        },
    )

    checks = [
        ("GET", "/api/v1/vouchers?limit=1", True),
        ("GET", "/api/v1/accounts?limit=1", True),
        ("GET", "/api/v1/journal-ledger?take=1", False),  # no history
        ("GET", "/api/v1/users", False),
        ("GET", "/api/v1/roles", False),
        ("GET", "/api/v1/stock-items?limit=1", False),
        ("GET", "/api/v1/currencies", True),
    ]
    for method, path, expect_ok in checks:
        status, body = req(method, path, token=ctoken)
        ok = 200 <= status < 300
        print(
            f"gate {path}: status={status} expect_ok={expect_ok} actual_ok={ok} code={body.get('code')}"
        )
        assert ok == expect_ok, (path, status, body)

    print("CASHIER_GATES_OK")


if __name__ == "__main__":
    main()
