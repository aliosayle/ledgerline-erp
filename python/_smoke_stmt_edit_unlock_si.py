"""Prove Statement-opened Minerva SI is editable for admin (reverse+repost)."""
from __future__ import annotations

import json
import urllib.request

API = "http://127.0.0.1:3010/api/v1"
DOC_NO = "SI14211019KAP"


def req(method: str, path: str, token: str | None = None, body: dict | None = None):
    data = None if body is None else json.dumps(body).encode()
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    r = urllib.request.Request(API + path, data=data, headers=headers, method=method)
    with urllib.request.urlopen(r, timeout=60) as res:
        return json.loads(res.read().decode())


def main() -> int:
    login = req("POST", "/auth/login", body={"username": "admin", "password": "admin123"})
    token = login["data"]["token"]
    user = login["data"]["user"]
    tw = next((w for w in (user.get("timeWindows") or []) if w.get("resource") == "accounts"), {})
    print(
        "admin",
        {
            "isAdmin": user.get("isAdmin"),
            "updateMaxAgeDays": tw.get("updateMaxAgeDays"),
        },
    )

    resolved = req(
        "GET",
        f"/stock-items/movements/resolve-document?docNo={DOC_NO}&docFamily=sales&docType=sales_invoice",
        token,
    )["data"]
    print("resolve", resolved)
    assert resolved and resolved.get("id"), "resolve failed"
    assert resolved.get("editable") is True

    before = req("GET", f"/sales-orders/{resolved['id']}", token)["data"]
    print(
        "before",
        {
            "docNo": before.get("docNo"),
            "orderDate": before.get("orderDate"),
            "postedJournalId": before.get("postedJournalId"),
            "sourceId": before.get("sourceId"),
            "lines": len(before.get("lines") or []),
            "note": (before.get("note") or "")[:80],
        },
    )
    assert before.get("postedJournalId"), "sample SI should start posted"
    assert before.get("sourceId"), "sample SI should be Minerva-sourced"

    note = (before.get("note") or "").strip()
    marker = " [ATLAS-EDIT-OK]"
    new_note = (note + marker) if marker not in note else note.replace(marker, "") + marker

    updated = req(
        "PUT",
        f"/sales-orders/{resolved['id']}",
        token,
        {
            "note": new_note,
            "orderDate": before.get("orderDate"),
            "lines": before.get("lines") or [],
        },
    )["data"]
    print(
        "after_update",
        {
            "postedJournalId": updated.get("postedJournalId"),
            "status": updated.get("status"),
            "note": (updated.get("note") or "")[:100],
        },
    )
    assert not updated.get("postedJournalId"), "update should reverse to draft"

    posted = req("POST", f"/sales-orders/{resolved['id']}/post", token)["data"]
    print(
        "after_post",
        {
            "postedJournalId": posted.get("postedJournalId"),
            "status": posted.get("status"),
            "note": (posted.get("note") or "")[:100],
        },
    )
    assert posted.get("postedJournalId"), "re-post should set journal id"
    assert marker in (posted.get("note") or "") or marker.replace(" ", "") in (
        posted.get("note") or ""
    ).replace(" ", "")
    print("FLOW_OK stmt-edit unlock SI reverse+repost")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
