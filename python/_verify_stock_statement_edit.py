"""Verify Statement reopen/edit: GET + PUT /stock-documents/:id reverse+repost."""
from __future__ import annotations

import json
import urllib.error
import urllib.request
from datetime import date, timedelta

import pymysql

API = "http://127.0.0.1:3010/api/v1"
ITEM = "F005"
FROM_SITE = "74"  # GEMENA
TO_SITE = "26"  # GAMBELA


def req(method: str, path: str, body=None, token: str | None = None):
    data = None if body is None else json.dumps(body).encode("utf-8")
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    r = urllib.request.Request(API + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(r, timeout=60) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="replace")
        try:
            payload = json.loads(raw) if raw else {}
        except Exception:
            payload = {"raw": raw}
        return e.code, payload


def login():
    status, data = req("POST", "/auth/login", {"username": "admin", "password": "admin123"})
    if status != 200:
        raise SystemExit(f"login failed: {status} {data}")
    return data["data"]["token"]


def db():
    return pymysql.connect(
        host="localhost",
        user="root",
        password="goldfish",
        database="ledgerline_erp",
        autocommit=True,
        cursorclass=pymysql.cursors.DictCursor,
    )


def site_qty(cur, item: str, site: str) -> float:
    cur.execute(
        "SELECT qty FROM stock_item_sites WHERE item_code=%s AND site_code=%s LIMIT 1",
        (item, site),
    )
    row = cur.fetchone()
    return float(row["qty"]) if row else 0.0


def item_qty(cur, item: str) -> float:
    cur.execute("SELECT qty FROM stock_items WHERE item_code=%s LIMIT 1", (item,))
    row = cur.fetchone()
    return float(row["qty"]) if row else 0.0


def main():
    token = login()
    cn = db()
    cur = cn.cursor()
    fails = []

    def check(name: str, ok: bool, detail=""):
        print(("PASS" if ok else "FAIL"), name, detail)
        if not ok:
            fails.append(name)

    q_from0 = site_qty(cur, ITEM, FROM_SITE)
    q_to0 = site_qty(cur, ITEM, TO_SITE)
    company0 = item_qty(cur, ITEM)

    # Create + post a small transfer
    st, created = req(
        "POST",
        "/stock-documents",
        {
            "docType": "stock_transfer",
            "docDate": date.today().isoformat(),
            "siteFrom": FROM_SITE,
            "siteTo": TO_SITE,
            "note": "statement-edit-verify",
            "lines": [{"itemCode": ITEM, "qty": 3}],
        },
        token,
    )
    check("create_transfer", st == 201, f"{st} {created}")
    doc_id = (created.get("data") or {}).get("id")
    if not doc_id:
        raise SystemExit("no doc id")

    st, posted = req("POST", f"/stock-documents/{doc_id}/post", None, token)
    check("post_transfer", st == 200, f"{st} {posted.get('error')}")
    check(
        "sites_after_post",
        abs(site_qty(cur, ITEM, FROM_SITE) - (q_from0 - 3)) < 0.001
        and abs(site_qty(cur, ITEM, TO_SITE) - (q_to0 + 3)) < 0.001,
        f"from={site_qty(cur, ITEM, FROM_SITE)} to={site_qty(cur, ITEM, TO_SITE)}",
    )
    check("company_unchanged_post", abs(item_qty(cur, ITEM) - company0) < 0.001)

    # Statement row should carry docId
    st, mov = req("GET", f"/stock-items/by-code/{ITEM}/movements?limit=20", None, token)
    rows = mov.get("data") or []
    hit = next((r for r in rows if r.get("docId") == doc_id), None)
    check("statement_has_docId", hit is not None, f"rows={len(rows)}")

    # GET document
    st, got = req("GET", f"/stock-documents/{doc_id}", None, token)
    check("get_document", st == 200 and (got.get("data") or {}).get("status") == "confirmed")

    # PUT edit: change qty 3 → 5 and swap sites (74↔26)
    st, updated = req(
        "PUT",
        f"/stock-documents/{doc_id}",
        {
            "docType": "stock_transfer",
            "docDate": date.today().isoformat(),
            "siteFrom": TO_SITE,
            "siteTo": FROM_SITE,
            "note": "statement-edit-verify · edited",
            "lines": [{"itemCode": ITEM, "qty": 5}],
        },
        token,
    )
    check("put_posted_edit", st == 200, f"{st} {updated.get('error') or updated.get('code')}")
    ud = updated.get("data") or {}
    check("still_confirmed", ud.get("status") == "confirmed", ud.get("status"))
    check("sites_updated", ud.get("siteFrom") == TO_SITE and ud.get("siteTo") == FROM_SITE)

    # Reverse undoes 74→26 ×3, then re-posts 26→74 ×5 → net from start: from +5, to −5
    q_from1 = site_qty(cur, ITEM, FROM_SITE)
    q_to1 = site_qty(cur, ITEM, TO_SITE)
    check(
        "sites_after_edit",
        abs(q_from1 - (q_from0 + 5)) < 0.001 and abs(q_to1 - (q_to0 - 5)) < 0.001,
        f"from {q_from0}->{q_from1} to {q_to0}->{q_to1}",
    )
    check("company_unchanged_edit", abs(item_qty(cur, ITEM) - company0) < 0.001)

    cur.execute("SELECT COUNT(*) c FROM stock_movements WHERE doc_id=%s", (doc_id,))
    check("one_movement_row", int(cur.fetchone()["c"]) == 1)

    # Time-window deny: age the doc beyond update max for a scoped user if present;
    # admin is unlimited — fabricate old date via SQL then PUT as stock_scoped if available.
    st_login, scoped = req(
        "POST", "/auth/login", {"username": "stock_scoped", "password": "Stock123!"}
    )
    if st_login == 200:
        scoped_token = scoped["data"]["token"]
        old = (date.today() - timedelta(days=6)).isoformat()
        cur.execute("UPDATE stock_documents SET doc_date=%s WHERE id=%s", (old, doc_id))
        st, denied = req(
            "PUT",
            f"/stock-documents/{doc_id}",
            {
                "note": "should deny",
                "docDate": old,
                "siteFrom": TO_SITE,
                "siteTo": FROM_SITE,
                "lines": [{"itemCode": ITEM, "qty": 5}],
            },
            scoped_token,
        )
        check(
            "time_window_deny",
            st == 403 and denied.get("code") == "TIME_WINDOW_DENIED",
            f"{st} {denied}",
        )
        # restore today so leftover doc stays editable for admin cleanup
        cur.execute(
            "UPDATE stock_documents SET doc_date=%s WHERE id=%s",
            (date.today().isoformat(), doc_id),
        )
    else:
        print("SKIP time_window_deny (stock_scoped login failed)")

    # Minerva-sourced doc should refuse edit
    cur.execute(
        """
        SELECT id FROM stock_documents
        WHERE source_id IS NOT NULL AND status='confirmed'
        LIMIT 1
        """
    )
    src = cur.fetchone()
    if src:
        st, refused = req(
            "PUT",
            f"/stock-documents/{src['id']}",
            {"note": "nope", "lines": [{"itemCode": ITEM, "qty": 1}]},
            token,
        )
        check(
            "minerva_source_refuse",
            st == 400 and "history-only" in str(refused.get("error", "")).lower(),
            f"{st} {refused}",
        )
    else:
        print("SKIP minerva_source_refuse (no sourced docs)")

    print("---")
    print("ALL PASS" if not fails else f"FAILED: {fails}")
    return 0 if not fails else 1


if __name__ == "__main__":
    raise SystemExit(main())
