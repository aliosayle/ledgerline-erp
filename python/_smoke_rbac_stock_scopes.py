"""Prove stock_item scopes + orthogonal history vs ops create."""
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

    st, items = req("GET", "/api/v1/stock-items/search?limit=20", token=admin)
    assert st == 200 and len(items["data"]) >= 2, items
    i1, i2 = items["data"][0], items["data"][1]
    print("sample", i1.get("itemCode"), i2.get("itemCode"))

    _, users = req("GET", "/api/v1/users", token=admin)
    existing = next((u for u in users["data"] if u["username"] == "stock_scoped"), None)
    if existing:
        uid = existing["id"]
        req(
            "PUT",
            f"/api/v1/users/{uid}",
            token=admin,
            body={"password": "Stock123!", "isActive": True, "role": "user"},
        )
    else:
        code, created = req(
            "POST",
            "/api/v1/users",
            token=admin,
            body={
                "username": "stock_scoped",
                "email": "stock_scoped@atlas.local",
                "password": "Stock123!",
                "firstName": "Stock",
                "lastName": "Scoped",
                "role": "user",
                "roleIds": [],
                "permissionNames": [],
            },
        )
        assert code == 201, created
        uid = created["data"]["id"]

    # Ops create without history; only i1 in stock_item scope
    code, access = req(
        "PUT",
        f"/api/v1/users/{uid}/access",
        token=admin,
        body={
            "roleIds": [],
            "directPermissionNames": [
                "dashboard:view_list",
                "stock:view_list",
                "stock:view_detail",
                "stock_ops:view_list",
                "stock_ops:adjust",
                "stock_ops:create",
                "stock_ops:post",
            ],
            "scopes": [
                {"entityType": "stock_item", "scopeMode": "include", "entityId": i1["id"]},
                {"entityType": "account", "scopeMode": "all"},
                {"entityType": "department", "scopeMode": "all"},
            ],
        },
    )
    assert code == 200, access

    _, clogin = req(
        "POST", "/api/v1/auth/login", body={"username": "stock_scoped", "password": "Stock123!"}
    )
    ctoken = clogin["data"]["token"]
    print("perms", sorted(clogin["data"]["user"].get("permissions") or []))

    st, listed = req("GET", "/api/v1/stock-items", token=ctoken)
    assert st == 200, listed
    ids = {r["id"] for r in listed["data"]}
    print("list_count", len(ids), "has_i1", i1["id"] in ids, "has_i2", i2["id"] in ids)
    assert i1["id"] in ids and i2["id"] not in ids

    st, sres = req("GET", f"/api/v1/stock-items/search?q=&limit=50", token=ctoken)
    sids = {r["id"] for r in sres["data"]}
    assert i1["id"] in sids and i2["id"] not in sids

    st, g2 = req("GET", f"/api/v1/stock-items/{i2['id']}", token=ctoken)
    print("get_i2", st, g2.get("code"))
    assert st == 403 and g2.get("code") == "SCOPE_DENIED"

    # History orthogonal — no stock_movements verb
    st, mv = req(
        "GET",
        f"/api/v1/stock-items/by-code/{i1['itemCode']}/movements?limit=5",
        token=ctoken,
    )
    print("movements", st, mv.get("code"))
    assert st == 403 and mv.get("code") == "PERMISSION_DENIED"

    # Ops doc with out-of-scope line → SCOPE_DENIED
    st, bad = req(
        "POST",
        "/api/v1/stock-documents",
        token=ctoken,
        body={
            "docType": "stock_adjust_in",
            "docDate": "2026-11-30",
            "lines": [{"itemCode": i2["itemCode"], "qty": 1}],
        },
    )
    print("doc_oos", st, bad.get("code"), bad.get("error"))
    assert st == 403 and bad.get("code") == "SCOPE_DENIED"

    # In-scope line create OK (may fail validation elsewhere — accept 201 or non-scope error)
    st, okdoc = req(
        "POST",
        "/api/v1/stock-documents",
        token=ctoken,
        body={
            "docType": "stock_adjust_in",
            "docDate": "2026-11-30",
            "lines": [{"itemCode": i1["itemCode"], "qty": 1, "description": "scope smoke"}],
        },
    )
    print("doc_in_scope", st, okdoc.get("error") or okdoc.get("success"))
    assert st != 403 or okdoc.get("code") != "SCOPE_DENIED"

    print("STOCK_SCOPE_SMOKE_OK")


if __name__ == "__main__":
    main()
