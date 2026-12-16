"""Prove Minerva stock doc is editable for admin (not permanently view-only)."""
from __future__ import annotations

import json
import urllib.request

API = "http://127.0.0.1:3010/api/v1"


def req(method: str, path: str, token: str | None = None, body: dict | None = None):
    data = None if body is None else json.dumps(body).encode()
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    r = urllib.request.Request(API + path, data=data, headers=headers, method=method)
    with urllib.request.urlopen(r, timeout=90) as res:
        return json.loads(res.read().decode())


def main() -> int:
    token = req("POST", "/auth/login", body={"username": "admin", "password": "admin123"})[
        "data"
    ]["token"]
    # Prefer a recent transfer with lines
    moves = req("GET", "/stock-items/by-code/F003/movements?limit=80", token)["data"]
    xfer = next(
        (
            m
            for m in moves
            if m.get("docType") == "stock_transfer" and m.get("docNo")
        ),
        None,
    )
    assert xfer, "no transfer row on F003"
    resolved = req(
        "GET",
        f"/stock-items/movements/resolve-document?docNo={xfer['docNo']}&docFamily=stock&docType=stock_transfer",
        token,
    )["data"]
    print("resolve", resolved)
    assert resolved and resolved["editable"] is True
    doc = req("GET", f"/stock-documents/{resolved['id']}", token)["data"]
    print(
        "doc",
        {
            "id": doc.get("id"),
            "docNo": doc.get("docNo"),
            "sourceId": doc.get("sourceId"),
            "status": doc.get("status"),
            "lines": len(doc.get("lines") or []),
            "note": doc.get("note"),
        },
    )
    assert doc.get("sourceId"), "expected Minerva-sourced stock doc"
    assert doc.get("lines"), "need lines to edit"

    note = (doc.get("note") or "").strip()
    marker = " [ATLAS-STOCK-EDIT]"
    new_note = (note + marker) if marker not in note else note.replace(marker, "") + marker
    body = {
        "docDate": doc.get("docDate"),
        "siteFrom": doc.get("siteFrom"),
        "siteTo": doc.get("siteTo"),
        "note": new_note,
        "job": doc.get("job"),
        "department": doc.get("department"),
        "contact": doc.get("contact"),
        "lines": [
            {
                "itemCode": l.get("itemCode"),
                "description": l.get("description"),
                "qty": l.get("qty"),
                "warehouse": l.get("warehouse"),
                "note": l.get("note"),
            }
            for l in (doc.get("lines") or [])
        ],
    }
    updated = req("PUT", f"/stock-documents/{resolved['id']}", token, body)["data"]
    print(
        "updated",
        {
            "status": updated.get("status"),
            "note": updated.get("note"),
            "sourceId": updated.get("sourceId"),
            "lines": len(updated.get("lines") or []),
        },
    )
    assert marker in (updated.get("note") or "")
    assert updated.get("sourceId"), "source_id must remain for Minerva trace"
    print("FLOW_OK stmt-edit unlock Minerva stock reverse+repost")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
