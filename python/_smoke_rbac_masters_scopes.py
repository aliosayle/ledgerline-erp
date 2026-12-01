"""Phase 6: masters + site scopes smoke."""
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

    _, deps = req("GET", "/api/v1/masters/departments", token=admin)
    _, jobs = req("GET", "/api/v1/masters/jobs", token=admin)
    _, contacts = req("GET", "/api/v1/masters/contacts", token=admin)
    _, sites = req("GET", "/api/v1/stock-items/sites/search?limit=5", token=admin)

    dep_a, dep_b = deps["data"][0], deps["data"][1]
    job_a, job_b = jobs["data"][0], jobs["data"][1]
    contact_a = (contacts.get("data") or [{}])[0]
    site_a = sites["data"][0]["code"]
    site_b = sites["data"][1]["code"]

    print("seed", dep_a["name"], job_a["name"], site_a, "vs", dep_b["name"], job_b["name"], site_b)

    _, users = req("GET", "/api/v1/users", token=admin)
    existing = next((u for u in users["data"] if u["username"] == "masters_scoped"), None)
    if existing:
        uid = existing["id"]
        req("PUT", f"/api/v1/users/{uid}", token=admin, body={"password": "Masters123!", "isActive": True})
    else:
        _, created = req(
            "POST",
            "/api/v1/users",
            token=admin,
            body={
                "username": "masters_scoped",
                "email": "masters_scoped@atlas.local",
                "password": "Masters123!",
                "firstName": "Masters",
                "lastName": "Scoped",
                "role": "user",
            },
        )
        uid = created["data"]["id"]

    req(
        "PUT",
        f"/api/v1/users/{uid}/access",
        token=admin,
        body={
            "roleIds": [],
            "directPermissionNames": [
                "dashboard:view_list",
                "masters_departments:view_list",
                "masters_departments:create",
                "masters_departments:edit",
                "masters_jobs:view_list",
                "masters_contacts:view_list",
                "masters_scopes:view_list",
                "vouchers:view_list",
                "vouchers:create",
                "vouchers:post",
                "accounts:view_list",
                "accounts:view_detail",
                "stock:view_list",
                "stock:view_detail",
                "stock_ops:view_list",
                "stock_ops:transfer",
            ],
            "scopes": [
                {"entityType": "account", "scopeMode": "all"},
                {"entityType": "stock_item", "scopeMode": "all"},
                {"entityType": "department", "scopeMode": "include", "entityId": dep_a["id"]},
                {"entityType": "job", "scopeMode": "include", "entityId": job_a["id"]},
                {"entityType": "contact", "scopeMode": "include", "entityId": contact_a.get("id")}
                if contact_a.get("id")
                else {"entityType": "contact", "scopeMode": "all"},
                {"entityType": "site", "scopeMode": "include", "entityId": site_a},
            ],
        },
    )

    _, mlogin = req(
        "POST", "/api/v1/auth/login", body={"username": "masters_scoped", "password": "Masters123!"}
    )
    tok = mlogin["data"]["token"]

    checks = []

    def check(label, ok):
        checks.append((label, "PASS" if ok else "FAIL"))

    code, body = req("GET", "/api/v1/masters/departments", token=tok)
    ids = {r["id"] for r in body.get("data") or []}
    check("dept list scoped to 1", code == 200 and ids == {dep_a["id"]})

    code, body = req("GET", "/api/v1/masters/jobs", token=tok)
    jids = {r["id"] for r in body.get("data") or []}
    check("job list scoped to 1", code == 200 and jids == {job_a["id"]})

    code, body = req("GET", "/api/v1/lookups/departments", token=tok)
    names = {r["name"] for r in body.get("data") or []}
    check("lookup departments filtered", code == 200 and names == {dep_a["name"]})

    code, body = req("GET", "/api/v1/lookups/jobs", token=tok)
    jnames = {r["name"] for r in body.get("data") or []}
    check("lookup jobs filtered", code == 200 and jnames == {job_a["name"]})

    code, body = req("PUT", f"/api/v1/masters/departments/{dep_b['id']}", token=tok, body={"notes": "x"})
    check("edit out-of-scope dept denied", code == 403)

    code, body = req("DELETE", f"/api/v1/masters/departments/{dep_a['id']}", token=tok)
    check("delete without delete verb denied", code == 403)

    # voucher with out-of-scope department
    code, body = req(
        "POST",
        "/api/v1/vouchers",
        token=tok,
        body={
            "docType": "receipt",
            "amount": 1,
            "department": dep_b["name"],
            "job": job_a["name"],
        },
    )
    check("voucher out-of-scope dept denied", code == 403 and body.get("code") == "SCOPE_DENIED")

    code, body = req(
        "GET",
        f"/api/v1/stock-items/sites/search?q={site_a}",
        token=tok,
    )
    scodes = {r["code"] for r in body.get("data") or []}
    check("sites search only scoped", code == 200 and site_a in scodes and site_b not in scodes)

    # Transfer doc with out-of-scope site
    code, body = req(
        "POST",
        "/api/v1/stock-documents",
        token=tok,
        body={
            "docType": "stock_transfer",
            "siteFrom": site_a,
            "siteTo": site_b,
            "lines": [{"itemCode": "F001", "qty": 1}],
        },
    )
    check(
        "stock transfer out-of-scope site denied",
        code == 403 and body.get("code") == "SCOPE_DENIED",
    )

    # masters_scopes list (no entity scope) still viewable
    code, _ = req("GET", "/api/v1/masters/transaction_scopes", token=tok)
    check("transaction_scopes list ok", code == 200)

    # forms_ro style: no create on jobs page for masters_scoped (has view only)
    code, _ = req("POST", "/api/v1/masters/jobs", token=tok, body={"name": "NOPE"})
    check("job create without create verb denied", code == 403)

    failed = [c for c in checks if c[1] == "FAIL"]
    for label, status in checks:
        print(f"{status:4} {label}")
    print(f"SUMMARY {len(checks) - len(failed)}/{len(checks)} pass")
    if failed:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
