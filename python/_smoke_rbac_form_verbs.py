"""Phase 5: prove create/edit/delete/post verb split on forms API."""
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

    _, roles = req("GET", "/api/v1/roles", token=admin)
    cashier = next(r for r in roles["data"] if r["code"] == "cashier")
    auditor = next(r for r in roles["data"] if r["code"] == "auditor_readonly")

    # --- cashier_demo: vouchers create+post, no edit/delete ---
    _, users = req("GET", "/api/v1/users", token=admin)
    existing = next((u for u in users["data"] if u["username"] == "cashier_demo"), None)
    if existing:
        cid = existing["id"]
        req("PUT", f"/api/v1/users/{cid}", token=admin, body={"password": "Cashier123!", "isActive": True})
    else:
        _, created = req(
            "POST",
            "/api/v1/users",
            token=admin,
            body={
                "username": "cashier_demo",
                "email": "cashier_demo@atlas.local",
                "password": "Cashier123!",
                "firstName": "Cash",
                "lastName": "Demo",
                "role": "user",
                "roleIds": [cashier["id"]],
            },
        )
        cid = created["data"]["id"]
    req(
        "PUT",
        f"/api/v1/users/{cid}/access",
        token=admin,
        body={
            "roleIds": [cashier["id"]],
            "directPermissionNames": [],
            "scopes": [
                {"entityType": "account", "scopeMode": "all"},
                {"entityType": "department", "scopeMode": "all"},
            ],
        },
    )

    # --- forms_ro: auditor (view only) ---
    existing = next((u for u in users["data"] if u["username"] == "forms_ro"), None)
    if existing:
        rid = existing["id"]
        req("PUT", f"/api/v1/users/{rid}", token=admin, body={"password": "FormsRo123!", "isActive": True})
    else:
        _, created = req(
            "POST",
            "/api/v1/users",
            token=admin,
            body={
                "username": "forms_ro",
                "email": "forms_ro@atlas.local",
                "password": "FormsRo123!",
                "firstName": "Forms",
                "lastName": "Readonly",
                "role": "user",
                "roleIds": [auditor["id"]],
            },
        )
        rid = created["data"]["id"]
    req(
        "PUT",
        f"/api/v1/users/{rid}/access",
        token=admin,
        body={
            "roleIds": [auditor["id"]],
            "directPermissionNames": [],
            "scopes": [
                {"entityType": "account", "scopeMode": "all"},
                {"entityType": "stock_item", "scopeMode": "all"},
            ],
        },
    )

    # --- forms_create: SO create+post, no edit/delete ---
    existing = next((u for u in (req("GET", "/api/v1/users", token=admin)[1]["data"]) if u["username"] == "forms_create"), None)
    if existing:
        fid = existing["id"]
        req("PUT", f"/api/v1/users/{fid}", token=admin, body={"password": "FormsCreate123!", "isActive": True})
    else:
        _, created = req(
            "POST",
            "/api/v1/users",
            token=admin,
            body={
                "username": "forms_create",
                "email": "forms_create@atlas.local",
                "password": "FormsCreate123!",
                "firstName": "Forms",
                "lastName": "Create",
                "role": "user",
            },
        )
        fid = created["data"]["id"]
    req(
        "PUT",
        f"/api/v1/users/{fid}/access",
        token=admin,
        body={
            "roleIds": [],
            "directPermissionNames": [
                "dashboard:view_list",
                "sales_orders:view_list",
                "sales_orders:view_detail",
                "sales_orders:create",
                "sales_orders:post",
                "sales_invoices:view_list",
                "sales_invoices:create",
                "sales_invoices:post",
                "accounts:view_list",
                "accounts:view_detail",
                "stock:view_list",
            ],
            "scopes": [
                {"entityType": "account", "scopeMode": "all"},
                {"entityType": "stock_item", "scopeMode": "all"},
            ],
        },
    )

    _, clogin = req("POST", "/api/v1/auth/login", body={"username": "cashier_demo", "password": "Cashier123!"})
    ctok = clogin["data"]["token"]
    _, rlogin = req("POST", "/api/v1/auth/login", body={"username": "forms_ro", "password": "FormsRo123!"})
    rtok = rlogin["data"]["token"]
    _, flogin = req("POST", "/api/v1/auth/login", body={"username": "forms_create", "password": "FormsCreate123!"})
    ftok = flogin["data"]["token"]

    fake = "00000000-0000-0000-0000-000000000001"
    checks = []

    def check(label, code, expect):
        """expect: 'ok' (2xx), 'deny' (403), 'perm' (not 403 — 2xx/404/400 after auth)."""
        if expect == "ok":
            ok = 200 <= code < 300
        elif expect == "deny":
            ok = code == 403
        else:  # perm
            ok = code != 403
        checks.append((label, code, "PASS" if ok else "FAIL"))

    # Cashier vouchers
    c, _ = req("GET", "/api/v1/vouchers?docType=receipt&limit=1", token=ctok)
    check("cashier GET vouchers", c, "ok")
    c, _ = req("PUT", f"/api/v1/vouchers/{fake}", token=ctok, body={"amount": 1})
    check("cashier PUT vouchers denied", c, "deny")
    c, _ = req("DELETE", f"/api/v1/vouchers/{fake}", token=ctok)
    check("cashier DELETE vouchers denied", c, "deny")
    c, _ = req("POST", f"/api/v1/vouchers/{fake}/post", token=ctok)
    check("cashier POST vouchers:post allowed(perm)", c, "perm")
    c, _ = req("GET", "/api/v1/journals?limit=1", token=ctok)
    check("cashier GET journals denied", c, "deny")
    c, _ = req("GET", "/api/v1/sales-orders?docType=sales_order&limit=1", token=ctok)
    check("cashier GET SO denied", c, "deny")

    # forms_ro
    c, _ = req("GET", "/api/v1/sales-orders?docType=sales_order&limit=1", token=rtok)
    check("forms_ro GET SO", c, "ok")
    c, _ = req("GET", "/api/v1/sales-orders?docType=sales_invoice&limit=1", token=rtok)
    check("forms_ro GET SI", c, "ok")
    c, _ = req("GET", "/api/v1/vouchers?limit=1", token=rtok)
    check("forms_ro GET vouchers", c, "ok")
    c, _ = req("GET", "/api/v1/journals?limit=1", token=rtok)
    check("forms_ro GET journals", c, "ok")
    c, _ = req(
        "POST",
        "/api/v1/sales-orders",
        token=rtok,
        body={"docType": "sales_order", "customerAccountId": fake, "lines": []},
    )
    check("forms_ro POST SO denied", c, "deny")
    c, _ = req("DELETE", f"/api/v1/sales-orders/{fake}", token=rtok)
    check("forms_ro DELETE SO denied", c, "deny")
    c, _ = req("POST", "/api/v1/vouchers", token=rtok, body={"docType": "receipt", "amount": 1})
    check("forms_ro POST voucher denied", c, "deny")
    c, _ = req("POST", "/api/v1/journals", token=rtok, body={"docType": "journal_entry", "lines": []})
    check("forms_ro POST journal denied", c, "deny")

    # forms_create: create+post SO, no edit/delete
    c, _ = req("GET", "/api/v1/sales-orders?docType=sales_order&limit=1", token=ftok)
    check("forms_create GET SO", c, "ok")
    c, _ = req("PUT", f"/api/v1/sales-orders/{fake}", token=ftok, body={"note": "x"})
    check("forms_create PUT SO denied", c, "deny")
    c, _ = req("DELETE", f"/api/v1/sales-orders/{fake}", token=ftok)
    check("forms_create DELETE SO denied", c, "deny")
    c, _ = req("POST", f"/api/v1/sales-orders/{fake}/post", token=ftok)
    check("forms_create POST SO:post allowed(perm)", c, "perm")

    # Admin can delete (perm) — 404 ok
    c, _ = req("DELETE", f"/api/v1/sales-orders/{fake}", token=admin)
    check("admin DELETE SO perm-pass", c, "perm")
    c, _ = req("DELETE", f"/api/v1/vouchers/{fake}", token=admin)
    check("admin DELETE voucher perm-pass", c, "perm")
    c, _ = req("DELETE", f"/api/v1/journals/{fake}", token=admin)
    check("admin DELETE journal perm-pass", c, "perm")

    failed = [x for x in checks if x[2] == "FAIL"]
    for row in checks:
        print(f"{row[2]:4} {row[0]} -> {row[1]}")
    print(f"SUMMARY {len(checks) - len(failed)}/{len(checks)} pass")
    if failed:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
