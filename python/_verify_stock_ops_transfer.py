"""
Verify stock transfer / adjust site qty posting on ATLAS API (:3010).
Repairs Ali's name-as-code orphan from AT000006, then posts a real code-based transfer.
"""
from __future__ import annotations

import json
import sys
import time
import urllib.error
import urllib.request

import pymysql

API = "http://127.0.0.1:3010/api/v1"
USER = "admin"
# try common local passwords; login endpoint returns token


def req(method: str, path: str, body=None, token: str | None = None):
    data = None if body is None else json.dumps(body).encode("utf-8")
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    r = urllib.request.Request(API + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(r, timeout=30) as resp:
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
    status, data = req("POST", "/auth/login", {"username": USER, "password": "admin123"})
    if status == 200 and (data.get("token") or data.get("data", {}).get("token")):
        token = data.get("token") or data["data"]["token"]
        print("login ok")
        return token
    raise SystemExit(f"cannot login: {status} {data}")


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


def repair_orphans(cur, cn):
    cur.execute(
        """
        SELECT item_code, site_code, qty FROM stock_item_sites
        WHERE site_code IN ('GEMENA','GAMBELA')
        """
    )
    rows = cur.fetchall()
    if not rows:
        print("no orphans to repair")
        return
    for r in rows:
        name = r["site_code"]
        cur.execute(
            "SELECT site_code FROM stock_sites WHERE UPPER(site_name)=UPPER(%s) LIMIT 1",
            (name,),
        )
        m = cur.fetchone()
        if not m:
            print("cannot map orphan", r)
            continue
        code = m["site_code"]
        qty = float(r["qty"])
        print(f"repair {r['item_code']} {name}({qty}) -> {code}")
        # apply delta onto real code
        cur.execute(
            "SELECT id, qty FROM stock_item_sites WHERE item_code=%s AND site_code=%s LIMIT 1",
            (r["item_code"], code),
        )
        real = cur.fetchone()
        if real:
            cur.execute(
                "UPDATE stock_item_sites SET qty=%s WHERE id=%s",
                (float(real["qty"]) + qty, real["id"]),
            )
        else:
            import uuid

            cur.execute(
                """
                INSERT INTO stock_item_sites (id, item_code, site_code, sub_item, qty)
                VALUES (%s,%s,%s,'-',%s)
                """,
                (str(uuid.uuid4()), r["item_code"], code, qty),
            )
        cur.execute(
            "DELETE FROM stock_item_sites WHERE item_code=%s AND site_code=%s",
            (r["item_code"], name),
        )
    cn.commit()
    print("orphans repaired")


def main():
    token = login()
    cn = db()
    cur = cn.cursor()
    repair_orphans(cur, cn)

    item = "F005"
    from_site = "74"  # GEMENA
    to_site = "26"  # GAMBELA
    qty = 5.0

    before_from = site_qty(cur, item, from_site)
    before_to = site_qty(cur, item, to_site)
    cur.execute("SELECT qty FROM stock_items WHERE item_code=%s", (item,))
    before_co = float(cur.fetchone()["qty"])
    print("before", {"from": before_from, "to": before_to, "company": before_co})

    # reject unknown free-text site
    st, data = req(
        "POST",
        "/stock-documents",
        {
            "docType": "stock_transfer",
            "siteFrom": "NOT_A_REAL_SITE",
            "siteTo": to_site,
            "lines": [{"itemCode": item, "qty": 1}],
        },
        token,
    )
    print("reject unknown site:", st, data.get("error") or data)
    assert st >= 400, "expected reject unknown site"

    # name should resolve to code
    st, created = req(
        "POST",
        "/stock-documents",
        {
            "docType": "stock_transfer",
            "siteFrom": "GEMENA",
            "siteTo": "GAMBELA",
            "note": "verify name→code transfer",
            "lines": [{"itemCode": item, "qty": qty}],
        },
        token,
    )
    print("create by name:", st, created.get("data", {}).get("docNo"), created.get("data", {}).get("siteFrom"), created.get("data", {}).get("siteTo"))
    assert 200 <= st < 300, created
    assert created["data"]["siteFrom"] == from_site
    assert created["data"]["siteTo"] == to_site
    doc_id = created["data"]["id"]

    st, posted = req("POST", f"/stock-documents/{doc_id}/post", {}, token)
    print("post:", st, posted.get("data", {}).get("docNo"), posted.get("data", {}).get("status"))
    assert 200 <= st < 300, posted

    after_from = site_qty(cur, item, from_site)
    after_to = site_qty(cur, item, to_site)
    cur.execute("SELECT qty FROM stock_items WHERE item_code=%s", (item,))
    after_co = float(cur.fetchone()["qty"])
    print("after", {"from": after_from, "to": after_to, "company": after_co})
    assert abs((before_from - qty) - after_from) < 1e-6, (before_from, after_from)
    assert abs((before_to + qty) - after_to) < 1e-6, (before_to, after_to)
    assert abs(before_co - after_co) < 1e-6, "company qty must not change on transfer"

    # Adjust In on site 74
    st, ai = req(
        "POST",
        "/stock-documents",
        {
            "docType": "stock_adjust_in",
            "siteFrom": from_site,
            "note": "verify AI site qty",
            "lines": [{"itemCode": item, "qty": 2}],
        },
        token,
    )
    assert 200 <= st < 300, ai
    st, aip = req("POST", f"/stock-documents/{ai['data']['id']}/post", {}, token)
    assert 200 <= st < 300, aip
    ai_from = site_qty(cur, item, from_site)
    cur.execute("SELECT qty FROM stock_items WHERE item_code=%s", (item,))
    ai_co = float(cur.fetchone()["qty"])
    print("after AI", {"from": ai_from, "company": ai_co})
    assert abs((after_from + 2) - ai_from) < 1e-6
    assert abs((after_co + 2) - ai_co) < 1e-6

    # Adjust Out
    st, ao = req(
        "POST",
        "/stock-documents",
        {
            "docType": "stock_adjust_out",
            "siteFrom": from_site,
            "note": "verify AO site qty",
            "lines": [{"itemCode": item, "qty": 1}],
        },
        token,
    )
    assert 200 <= st < 300, ao
    st, aop = req("POST", f"/stock-documents/{ao['data']['id']}/post", {}, token)
    assert 200 <= st < 300, aop
    ao_from = site_qty(cur, item, from_site)
    cur.execute("SELECT qty FROM stock_items WHERE item_code=%s", (item,))
    ao_co = float(cur.fetchone()["qty"])
    print("after AO", {"from": ao_from, "company": ao_co})
    assert abs((ai_from - 1) - ao_from) < 1e-6
    assert abs((ai_co - 1) - ao_co) < 1e-6

    # Opening with site
    st, oq = req(
        "POST",
        "/stock-documents",
        {
            "docType": "stock_opening",
            "siteFrom": to_site,
            "note": "verify OQ site qty",
            "lines": [{"itemCode": item, "qty": 1}],
        },
        token,
    )
    assert 200 <= st < 300, oq
    st, oqp = req("POST", f"/stock-documents/{oq['data']['id']}/post", {}, token)
    assert 200 <= st < 300, oqp
    oq_to = site_qty(cur, item, to_site)
    print("after OQ", {"to": oq_to})
    assert abs((after_to + 1) - oq_to) < 1e-6

    # sites search returns names
    st, sites = req("GET", "/stock-items/sites/search?q=GEM&limit=10", token=token)
    print("sites search", st, sites.get("data", [])[:5])
    assert st == 200
    assert any(r.get("code") == "74" for r in sites.get("data", []))

    st, lookups = req("GET", "/lookups/departments?q=ASTRA", token=token)
    print("departments lookup", st, (lookups.get("data") or [])[:3])
    assert st == 200

    print("ALL PASS")
    cn.close()


if __name__ == "__main__":
    main()
