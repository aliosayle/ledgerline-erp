"""Verify Statement movements return site names (not bare Minerva ids)."""
from __future__ import annotations

import json
import sys
import urllib.error
import urllib.request

import pymysql

API = "http://127.0.0.1:3010/api/v1"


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


def main():
    status, data = req("POST", "/auth/login", {"username": "admin", "password": "admin123"})
    if status != 200:
        raise SystemExit(f"login failed: {status} {data}")
    token = data["data"]["token"]

    cn = pymysql.connect(
        host="localhost",
        user="root",
        password="goldfish",
        database="ledgerline_erp",
        cursorclass=pymysql.cursors.DictCursor,
    )
    cur = cn.cursor()
    cur.execute("SHOW COLUMNS FROM stock_sites")
    cols = {c["Field"]: c for c in cur.fetchall()}
    id_col = cols.get("id")
    print("stock_sites.id", id_col)
    print("stock_sites.site_code.Key", cols["site_code"]["Key"])
    uuid_pk_ok = bool(id_col) and id_col["Key"] == "PRI" and "char(36)" in id_col["Type"].lower()
    code_unique = cols["site_code"]["Key"] in ("UNI", "MUL")
    print("uuid_pk_ok", uuid_pk_ok, "code_uniqueish", code_unique)

    cur.execute(
        """
        SELECT item_code FROM stock_movements
        WHERE site_from REGEXP '^[0-9]+$' AND site_to REGEXP '^[0-9]+$'
          AND doc_type = 'stock_transfer'
        ORDER BY moved_at DESC LIMIT 1
        """
    )
    row = cur.fetchone()
    if not row:
        raise SystemExit("no numeric-code transfer found")
    item = row["item_code"]
    print("item", item)
    cn.close()

    status, payload = req(
        "GET",
        f"/stock-items/by-code/{item}/movements?limit=40",
        token=token,
    )
    print("movements status", status)
    if status != 200:
        raise SystemExit(payload)
    rows = payload.get("data") or []
    print("row_count", len(rows), "keys", list(rows[0].keys()) if rows else None)

    leaks = []
    named = 0
    samples = []
    for m in rows:
        fr = str(m.get("siteFrom") or "")
        to = str(m.get("siteTo") or "")
        fc = str(m.get("siteFromCode") or "")
        tc = str(m.get("siteToCode") or "")
        if not fr and not to:
            continue
        samples.append((fr, to, fc, tc, m.get("docType")))
        if fc.isdigit():
            if fr == fc:
                leaks.append(("from", fc, fr))
            else:
                named += 1
        elif fr and not fr.isdigit():
            named += 1
        if tc.isdigit():
            if to == tc:
                leaks.append(("to", tc, to))
            else:
                named += 1
        elif to and not to.isdigit():
            named += 1

    print("named_labels", named, "leaks", leaks[:5], "leak_count", len(leaks))
    print("samples", samples[:6])

    ok = uuid_pk_ok and code_unique and named > 0 and len(leaks) == 0
    print("ALL PASS" if ok else "FAIL")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
