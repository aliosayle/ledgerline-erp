"""Prove sticky ActiveAccount cannot force out-of-transact-scope party for jammal."""
import json
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:3010"
HASSAN_ID = "4166426e-82b3-46c4-89d3-0f81aa32d714"
HASSAN_CODE = "42821510"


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
    _, admin_login = req(
        "POST", "/api/v1/auth/login", body={"username": "admin", "password": "admin123"}
    )
    admin = admin_login["data"]["token"]

    # Ensure jammal still has orthogonal scopes
    _, users = req("GET", "/api/v1/users", token=admin)
    jammal = next(u for u in users["data"] if u["username"] == "jammal")
    uid = jammal["id"]
    _, roles = req("GET", "/api/v1/roles", token=admin)
    cashier = next(r for r in roles["data"] if r["code"] == "cashier")
    req("PUT", f"/api/v1/users/{uid}", token=admin, body={"password": "Jammal123!", "isActive": True})
    req(
        "PUT",
        f"/api/v1/users/{uid}/access",
        token=admin,
        body={
            "roleIds": [cashier["id"]],
            "directPermissionNames": [],
            "scopes": [
                {"entityType": "account", "scopeMode": "all", "entityId": None},
                {
                    "entityType": "account_transact",
                    "scopeMode": "include",
                    "entityId": HASSAN_ID,
                },
                {"entityType": "department", "scopeMode": "all", "entityId": None},
            ],
        },
    )

    # Pick a non-Hassan postable account (view-visible, not transact)
    _, other = req(
        "GET",
        "/api/v1/accounts/search?q=CAPITAL&limit=10&postableOnly=1&scope=view",
        token=admin,
    )
    other_acc = next(
        (a for a in other["data"] if a["id"] != HASSAN_ID and not a.get("isHeader")),
        None,
    )
    assert other_acc, "need a non-Hassan account"
    other_id = other_acc["id"]
    other_code = other_acc["code"]

    _, jlogin = req(
        "POST", "/api/v1/auth/login", body={"username": "jammal", "password": "Jammal123!"}
    )
    tok = jlogin["data"]["token"]

    checks = []

    def check(label, ok, detail=""):
        checks.append((label, ok, detail))
        print(f"{'PASS' if ok else 'FAIL':4} {label} ({detail})")

    # View get OK
    code, body = req("GET", f"/api/v1/accounts/{other_id}?scope=view", token=tok)
    check("view get foreign account OK", code == 200, code)

    # Transact get DENIED for foreign
    code, body = req("GET", f"/api/v1/accounts/{other_id}?scope=transact", token=tok)
    check(
        "transact get foreign SCOPE_DENIED",
        code == 403 and body.get("code") == "SCOPE_DENIED",
        body.get("code") or code,
    )

    # Transact get Hassan OK
    code, body = req("GET", f"/api/v1/accounts/{HASSAN_ID}?scope=transact", token=tok)
    check("transact get Hassan OK", code == 200 and body.get("data", {}).get("code") == HASSAN_CODE, code)

    # Default get (view) still OK for CoA sticky browse
    code, body = req("GET", f"/api/v1/accounts/{other_id}", token=tok)
    check("default get uses view (sticky CoA OK)", code == 200, code)

    failed = [c for c in checks if not c[1]]
    print(f"SUMMARY {len(checks) - len(failed)}/{len(checks)} pass")
    print("OTHER", other_code, other_id)
    if failed:
        raise SystemExit(1)
    print("STICKY_API_OK")


if __name__ == "__main__":
    main()
