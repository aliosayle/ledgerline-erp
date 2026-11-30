"""Smoke ATLAS RBAC Phase 1–3."""
import json
import urllib.request

BASE = "http://127.0.0.1:3010"


def req(method, path, token=None, body=None):
    data = None if body is None else json.dumps(body).encode()
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    r = urllib.request.Request(BASE + path, data=data, headers=headers, method=method)
    with urllib.request.urlopen(r, timeout=60) as res:
        return json.loads(res.read().decode())


def main():
    health = req("GET", "/health")
    print("health", health)

    login = req("POST", "/api/v1/auth/login", body={"username": "admin", "password": "admin123"})
    user = login["data"]["user"]
    token = login["data"]["token"]
    print(
        "login",
        {
            "success": login.get("success"),
            "isAdmin": user.get("isAdmin"),
            "role": user.get("role"),
            "roleCodes": user.get("roleCodes"),
            "permCount": len(user.get("permissions") or []),
            "hasAdminAll": "admin:all" in (user.get("permissions") or []),
            "hasAccountsView": "accounts:view_list" in (user.get("permissions") or []),
        },
    )

    # Decode JWT payload (no verify) — must NOT carry permissions for authz
    import base64

    payload_b64 = token.split(".")[1] + "=="
    jwt_payload = json.loads(base64.urlsafe_b64decode(payload_b64.encode()))
    print(
        "jwt_claims",
        {
            "keys": sorted(jwt_payload.keys()),
            "hasPermissions": "permissions" in jwt_payload,
            "hasRole": "role" in jwt_payload,
        },
    )

    roles = req("GET", "/api/v1/roles", token=token)
    print(
        "roles",
        [(r["code"], len(r.get("permissionNames") or []), r.get("userCount")) for r in roles["data"]],
    )

    profile = req("GET", "/api/v1/auth/profile", token=token)
    print("profile_isAdmin", profile["data"]["user"].get("isAdmin"))

    accounts = req("GET", "/api/v1/accounts?limit=3", token=token)
    print("accounts_ok", accounts.get("success"), "count", len(accounts.get("data") or []))

    access = req("GET", f"/api/v1/users/{user['id']}/access", token=token)
    print(
        "self_access",
        {
            "roles": [r["code"] for r in access["data"].get("roles") or []],
            "effectiveIsAdmin": access["data"].get("effectiveIsAdmin"),
            "scopeCount": len(access["data"].get("scopes") or []),
            "effectivePermSample": (access["data"].get("effectivePermissions") or [])[:5],
        },
    )

    print("SMOKE_OK")


if __name__ == "__main__":
    main()
