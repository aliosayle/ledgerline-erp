"""Configure jammal: CoA view=all, create/post party=Hassan Jammal only. Prove orthogonal scopes."""
import json
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:3010"
HASSAN_ID = "4166426e-82b3-46c4-89d3-0f81aa32d714"
HASSAN_CODE = "42821510"
JAMMAL_USER = "jammal"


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

    _, users = req("GET", "/api/v1/users", token=admin)
    jammal = next(u for u in users["data"] if u["username"] == JAMMAL_USER)
    uid = jammal["id"]

    _, roles = req("GET", "/api/v1/roles", token=admin)
    cashier = next(r for r in roles["data"] if r["code"] == "cashier")

    # Reset password for smoke login
    req("PUT", f"/api/v1/users/{uid}", token=admin, body={"password": "Jammal123!", "isActive": True})

    # Orthogonal scopes: view all CoA; transact Hassan only. Keep cashier + dept scopes if any.
    _, access = req("GET", f"/api/v1/users/{uid}/access", token=admin)
    dept_scopes = [
        s
        for s in (access["data"].get("scopes") or [])
        if s.get("entityType") == "department"
    ]

    code, saved = req(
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
                *[
                    {
                        "entityType": "department",
                        "scopeMode": s["scopeMode"],
                        "entityId": s.get("entityId"),
                        "pageResource": s.get("pageResource"),
                    }
                    for s in dept_scopes
                    if s.get("scopeMode") != "all"
                ],
            ],
        },
    )
    print("set_access", code, "isAdmin", saved.get("effectiveIsAdmin"))

    # Reload access to confirm scopes
    _, access2 = req("GET", f"/api/v1/users/{uid}/access", token=admin)
    scopes = access2["data"].get("scopes") or []
    print(
        "scopes",
        [
            (s["entityType"], s["scopeMode"], (s.get("entityId") or "")[:8])
            for s in scopes
            if s["entityType"] in ("account", "account_transact")
        ],
    )

    _, jlogin = req("POST", "/api/v1/auth/login", body={"username": JAMMAL_USER, "password": "Jammal123!"})
    tok = jlogin["data"]["token"]
    assert not jlogin["data"]["user"].get("isAdmin")

    checks = []

    def check(label, ok, detail=""):
        checks.append((label, ok, detail))

    # View: CoA sees many accounts
    code, body = req("GET", "/api/v1/accounts?limit=50", token=tok)
    n = len(body.get("data") or [])
    check("CoA view sees many accounts", code == 200 and n >= 20, n)

    code, body = req("GET", f"/api/v1/accounts/search?q=CAPITAL&limit=10&scope=view", token=tok)
    check("search view finds CAPITAL", code == 200 and len(body.get("data") or []) >= 1, code)

    # Transact search: only Hassan (or few)
    code, body = req(
        "GET", f"/api/v1/accounts/search?q=JAMMAL&limit=10&scope=transact", token=tok
    )
    tids = {a["id"] for a in body.get("data") or []}
    check("transact search Hassan", code == 200 and HASSAN_ID in tids, tids)

    code, body = req(
        "GET", f"/api/v1/accounts/search?q=CAPITAL&limit=10&scope=transact", token=tok
    )
    check(
        "transact search CAPITAL empty/not Hassan-only miss",
        code == 200 and HASSAN_ID not in {a["id"] for a in body.get("data") or []}
        and len(body.get("data") or []) == 0,
        len(body.get("data") or []),
    )

    # Pick another postable account id from admin for deny test
    _, other = req(
        "GET", "/api/v1/accounts/search?q=CLIENT&limit=5&postableOnly=1", token=admin
    )
    other_id = next(
        (a["id"] for a in other["data"] if a["id"] != HASSAN_ID and not a.get("isHeader")),
        None,
    )
    assert other_id

    # Find a cash account for voucher
    _, cash = req(
        "GET", "/api/v1/accounts/search?q=CAISSE&limit=5&postableOnly=1", token=admin
    )
    cash_id = (cash.get("data") or [{}])[0].get("id")
    if not cash_id:
        _, cash = req(
            "GET", "/api/v1/accounts/search?q=571&limit=5&postableOnly=1", token=admin
        )
        cash_id = (cash.get("data") or [{}])[0].get("id")

    code, body = req(
        "POST",
        "/api/v1/vouchers",
        token=tok,
        body={
            "docType": "receipt",
            "partyAccountId": other_id,
            "cashAccountId": cash_id,
            "amount": 1,
        },
    )
    check(
        "voucher foreign party SCOPE_DENIED",
        code == 403 and body.get("code") == "SCOPE_DENIED",
        body.get("code") or body.get("error"),
    )

    code, body = req(
        "POST",
        "/api/v1/vouchers",
        token=tok,
        body={
            "docType": "receipt",
            "partyAccountId": HASSAN_ID,
            "cashAccountId": cash_id,
            "amount": 1.25,
            "voucherDate": "2026-12-01",
        },
    )
    check(
        "voucher Hassan party allowed",
        code in (200, 201) or (code == 400 and "SCOPE" not in str(body)),
        f"{code} {body.get('error') or body.get('code')}",
    )
    # If 201, ok; if 400 validation that's still perm-pass

    # Admin still sees all
    code, body = req("GET", "/api/v1/accounts?limit=5", token=admin)
    check("admin CoA ok", code == 200 and len(body.get("data") or []) >= 2, code)

    failed = [c for c in checks if not c[1]]
    for label, ok, detail in checks:
        print(f"{'PASS' if ok else 'FAIL':4} {label} ({detail})")
    print(f"SUMMARY {len(checks) - len(failed)}/{len(checks)} pass")
    if failed:
        raise SystemExit(1)
    print("JAMMAL_OK", HASSAN_CODE, HASSAN_ID)


if __name__ == "__main__":
    main()
