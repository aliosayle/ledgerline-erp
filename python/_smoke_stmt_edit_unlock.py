"""Statement Edit: posted SI (ATLAS + Minerva-imported) reverse+repost unlocks."""
from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

BASE = os.environ.get("ATLAS_API", "http://127.0.0.1:3010/api/v1")
USER = os.environ.get("ATLAS_USER", "admin")
PASS = os.environ.get("ATLAS_PASS", "admin123")


def req(method: str, path: str, body=None, token=None):
    data = None if body is None else json.dumps(body).encode("utf-8")
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    r = urllib.request.Request(BASE + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(r, timeout=90) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="replace")
        try:
            j = json.loads(raw)
        except Exception:
            j = {"raw": raw}
        return e.code, j


def main():
    st, login = req("POST", "/auth/login", {"username": USER, "password": PASS})
    token = (login.get("data") or {}).get("token")
    assert token, login

    st, accts = req("GET", "/accounts/search?q=4110002&limit=5", token=token)
    cust = next(
        (a for a in (accts.get("data") or []) if not a.get("isHeader") and not a.get("header")),
        None,
    )
    assert cust, "customer"
    st, items = req("GET", "/stock-items/search?q=F001&limit=1", token=token)
    code = ((items.get("data") or [{}])[0]).get("itemCode")
    assert code

    st, before = req("GET", f"/stock-items/search?q={code}&limit=1", token=token)
    qty0 = float(((before.get("data") or [{}])[0]).get("qty") or 0)

    body = {
        "docType": "sales_invoice",
        "customerAccountId": cust["id"],
        "orderDate": "2026-12-08",
        "note": "stmt-edit-unlock",
        "lines": [{"itemCode": code, "qty": 1, "pack": 1, "price": 11, "vatPct": 0}],
    }
    st, created = req("POST", "/sales-orders", body, token=token)
    si = created.get("data") or {}
    si_id = si["id"]
    st, posted = req("POST", f"/sales-orders/{si_id}/post", token=token)
    assert st == 200, posted
    si = posted.get("data") or {}
    jid = si.get("postedJournalId")
    assert jid, si
    print("posted SI", si.get("docNo"), "journal", jid)

    st, mid = req("GET", f"/stock-items/search?q={code}&limit=1", token=token)
    qty1 = float(((mid.get("data") or [{}])[0]).get("qty") or 0)
    assert qty1 == qty0 - 1, (qty0, qty1)

    # Resolve from statement path
    q = urllib.parse.urlencode({"transNo": f"SI{si.get('docNo')}", "docType": "1"})
    st, resolved = req("GET", f"/journal-ledger/{jid}/document?{q}", token=token)
    assert st == 200 and (resolved.get("data") or {}).get("id") == si_id, resolved
    print("resolve ok", resolved["data"]["family"], resolved["data"]["docType"])

    # Update posted SI (reverse + rewrite lines)
    st, updated = req(
        "PUT",
        f"/sales-orders/{si_id}",
        {
            **body,
            "note": "stmt-edit-unlock-v2",
            "lines": [{"itemCode": code, "qty": 2, "pack": 1, "price": 11, "vatPct": 0}],
        },
        token=token,
    )
    assert st == 200, updated
    u = updated.get("data") or {}
    assert not u.get("postedJournalId"), f"expected draft after reverse: {u}"
    print("reversed to draft", u.get("status"))

    st, reposted = req("POST", f"/sales-orders/{si_id}/post", token=token)
    assert st == 200, reposted
    r = reposted.get("data") or {}
    assert r.get("postedJournalId"), r
    print("reposted", r.get("postedJournalId"))

    st, after = req("GET", f"/stock-items/search?q={code}&limit=1", token=token)
    qty2 = float(((after.get("data") or [{}])[0]).get("qty") or 0)
    # original -1, reverse +1, then post qty 2 → -2 => net -2 from qty0
    assert qty2 == qty0 - 2, (qty0, qty1, qty2)

    # Minerva-imported SI keeps source_id for trace but must be locally editable
    st, list_si = req("GET", "/sales-orders?docType=sales_invoice&limit=80", token=token)
    minerva = next(
        (
            o
            for o in (list_si.get("data") or [])
            if o.get("sourceId") and (o.get("lines") or [])
        ),
        None,
    )
    if not minerva:
        # Fallback: fetch by known filled source_id from DB-backed list
        minerva = next(
            (o for o in (list_si.get("data") or []) if o.get("sourceId")),
            None,
        )
    assert minerva and minerva.get("sourceId"), "need imported SI with source_id"
    mid_id = minerva["id"]
    st, full = req("GET", f"/sales-orders/{mid_id}", token=token)
    assert st == 200, full
    doc = full.get("data") or {}
    lines = doc.get("lines") or []
    assert lines, f"imported SI must have product lines: {doc.get('docNo')}"
    print(
        "imported sample",
        doc.get("docNo"),
        "source_id",
        doc.get("sourceId"),
        "lines",
        len(lines),
    )

    # Edit note on imported posted doc → reverse to draft, keep source_id
    note2 = f"local-edit-{(doc.get('note') or '')[-20:]}".strip()[:200]
    put_body = {
        "docType": doc.get("docType") or "sales_invoice",
        "customerAccountId": doc.get("customerAccountId"),
        "orderDate": doc.get("orderDate"),
        "note": note2,
        "lines": [
            {
                "itemCode": ln.get("itemCode"),
                "description": ln.get("description"),
                "qty": ln.get("qty"),
                "frac": ln.get("frac"),
                "pack": ln.get("pack") or 1,
                "price": ln.get("price"),
                "discountPct": ln.get("discountPct"),
                "vatPct": ln.get("vatPct"),
                "warehouse": ln.get("warehouse"),
            }
            for ln in lines
            if ln.get("itemCode")
        ],
    }
    st, edited = req("PUT", f"/sales-orders/{mid_id}", put_body, token=token)
    assert st == 200, edited
    e = edited.get("data") or {}
    assert e.get("sourceId") == doc.get("sourceId"), "source_id must remain for trace"
    assert not e.get("postedJournalId"), f"expected draft after reverse: {e}"
    print("imported editable ok → draft", e.get("status"), "source_id kept", e.get("sourceId"))

    # Repost so statement stays linked
    st, again = req("POST", f"/sales-orders/{mid_id}/post", token=token)
    assert st == 200, again
    a = again.get("data") or {}
    assert a.get("postedJournalId"), a
    assert a.get("sourceId") == doc.get("sourceId"), a
    print("imported reposted", a.get("postedJournalId"))

    print("FLOW_OK stmt-edit unlock SI reverse+repost (ATLAS + Minerva-imported)")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        print("FAIL", e)
        sys.exit(1)
