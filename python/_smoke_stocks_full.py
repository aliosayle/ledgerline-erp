"""Full API smoke for stocks Phases 0–6 + GL + source_order_id consume."""
from __future__ import annotations

import json
import sys
import urllib.error
import urllib.request
from datetime import date

BASE = "http://127.0.0.1:3010/api/v1"
USER = "ali"
PASS = "admin"  # fallback; try common

results = []


def req(method, path, body=None, token=None):
    data = None if body is None else json.dumps(body).encode()
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    r = urllib.request.Request(BASE + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(r, timeout=60) as resp:
            raw = resp.read().decode()
            return resp.status, json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        raw = e.read().decode()
        try:
            return e.code, json.loads(raw) if raw else {"error": str(e)}
        except Exception:
            return e.code, {"error": raw or str(e)}


def ok(name, cond, detail=""):
    results.append({"name": name, "ok": bool(cond), "detail": detail})
    mark = "PASS" if cond else "FAIL"
    print(f"[{mark}] {name} {detail}")


def login():
    for u, p in (("admin", "admin123"), ("ali", "admin123"), ("admin", "admin")):
        st, body = req("POST", "/auth/login", {"username": u, "password": p})
        tok = None
        if st == 200:
            tok = body.get("token") or (body.get("data") or {}).get("token")
            if not tok and isinstance(body.get("data"), dict):
                tok = body["data"].get("accessToken")
        if tok:
            print("logged in as", u)
            return tok
    print("login failed")
    sys.exit(1)


def main():
    token = login()
    today = date.today().isoformat()

    st, body = req("GET", "/stock-items", token=token)
    items = body.get("data") or []
    ok("masters ~Minerva", 900 <= len(items) <= 1200, f"count={len(items)}")

    f001 = next((i for i in items if i.get("itemCode") == "F001"), None)
    ok("F001 exists", f001 is not None)
    if f001:
        qty = float(f001.get("qty") or 0)
        resv = float(f001.get("reserveQty") or 0)
        free = float(f001.get("freeQty") or 0)
        ok("Free=QTY-Reserve", abs(free - max(0, qty - resv)) < 0.01, f"free={free} qty={qty} res={resv}")

    st, body = req("GET", "/accounts", token=token)
    accounts = body.get("data") or []
    cust = next((a for a in accounts if str(a.get("code", "")).startswith("411")), None) or (
        accounts[0] if accounts else None
    )
    supp = next(
        (a for a in accounts if str(a.get("code", "")).startswith("40") or str(a.get("code", "")).startswith("46")),
        None,
    ) or (accounts[1] if len(accounts) > 1 else accounts[0] if accounts else None)
    ok("customer account", cust is not None, cust.get("code") if cust else "")
    ok("supplier account", supp is not None, supp.get("code") if supp else "")

    # SO reserve
    so_body = {
        "docType": "sales_order",
        "orderDate": today,
        "dueDate": today,
        "customerAccountId": cust["id"],
        "note": "smoke full SO",
        "lines": [{"itemCode": "F001", "description": "F001", "qty": 3, "pack": 1, "price": 1, "vatPct": 0}],
    }
    st, body = req("POST", "/sales-orders", so_body, token)
    so = body.get("data") or {}
    ok("create SO", st in (200, 201) and so.get("id"), str(st))
    st, body = req("POST", f"/sales-orders/{so['id']}/post", token=token)
    so = body.get("data") or so
    ok("post SO", st == 200, str(st))

    st, body = req("GET", "/stock-items/by-code/F001", token=token)
    after_so = body.get("data") or {}
    ok(
        "SO bumps Reserve",
        float(after_so.get("reserveQty") or 0) >= float(f001.get("reserveQty") or 0) + 2.9,
        f"reserve={after_so.get('reserveQty')}",
    )

    # SI with source_order_id
    si_body = {
        "docType": "sales_invoice",
        "orderDate": today,
        "dueDate": today,
        "customerAccountId": cust["id"],
        "sourceOrderId": so["id"],
        "note": "smoke full SI linked",
        "lines": [{"itemCode": "F001", "description": "F001", "qty": 3, "pack": 1, "price": 10, "vatPct": 0}],
    }
    st, body = req("POST", "/sales-orders", si_body, token)
    si = body.get("data") or {}
    ok("create SI with sourceOrderId", st in (200, 201) and si.get("sourceOrderId") == so["id"], str(si.get("sourceOrderId")))
    st, body = req("POST", f"/sales-orders/{si['id']}/post", token=token)
    ok("post SI linked", st == 200, str(st))

    st, body = req("GET", "/stock-items/by-code/F001", token=token)
    after_si = body.get("data") or {}
    ok(
        "SI consume reserve",
        float(after_si.get("reserveQty") or 0) <= float(after_so.get("reserveQty") or 0) - 2.9,
        f"reserve={after_si.get('reserveQty')}",
    )
    ok(
        "SI reduce qty",
        float(after_si.get("qty") or 0) <= float(after_so.get("qty") or 0) - 2.9,
        f"qty={after_si.get('qty')}",
    )

    # PO + PI linked
    po_body = {
        "docType": "purchase_order",
        "orderDate": today,
        "dueDate": today,
        "supplierAccountId": supp["id"],
        "note": "smoke full PO",
        "lines": [{"itemCode": "F001", "description": "F001", "qty": 4, "pack": 1, "price": 5, "vatPct": 0}],
    }
    st, body = req("POST", "/purchase-orders", po_body, token)
    po = body.get("data") or {}
    ok("create PO", st in (200, 201) and po.get("id"), str(st))
    st, body = req("POST", f"/purchase-orders/{po['id']}/post", token=token)
    ok("post PO", st == 200, str(st))
    st, body = req("GET", "/stock-items/by-code/F001", token=token)
    after_po = body.get("data") or {}
    ok("PO bumps order_qty", float(after_po.get("orderQty") or 0) >= 4, f"order={after_po.get('orderQty')}")

    pi_body = {
        "docType": "purchase_invoice",
        "orderDate": today,
        "dueDate": today,
        "supplierAccountId": supp["id"],
        "sourceOrderId": po["id"],
        "note": "smoke full PI linked",
        "lines": [{"itemCode": "F001", "description": "F001", "qty": 4, "pack": 1, "price": 5, "vatPct": 0}],
    }
    st, body = req("POST", "/purchase-orders", pi_body, token)
    pi = body.get("data") or {}
    ok("create PI with sourceOrderId", st in (200, 201) and pi.get("sourceOrderId") == po["id"], str(pi.get("sourceOrderId")))
    st, body = req("POST", f"/purchase-orders/{pi['id']}/post", token=token)
    ok("post PI linked", st == 200, str(st))
    st, body = req("GET", "/stock-items/by-code/F001", token=token)
    after_pi = body.get("data") or {}
    ok(
        "PI consume order_qty",
        float(after_pi.get("orderQty") or 0) <= float(after_po.get("orderQty") or 0) - 3.9,
        f"order={after_pi.get('orderQty')}",
    )

    # Adjust In with GL
    st, body = req(
        "POST",
        "/stock-documents",
        {
            "docType": "stock_adjust_in",
            "docDate": today,
            "siteFrom": "10",
            "note": "smoke full AI GL",
            "lines": [{"itemCode": "F001", "qty": 2}],
        },
        token,
    )
    ai = body.get("data") or {}
    ok("create Adjust In", st in (200, 201) and ai.get("id"), str(st))
    st, body = req("POST", f"/stock-documents/{ai['id']}/post", token=token)
    ai = body.get("data") or ai
    ok("post Adjust In + GL", st == 200 and ai.get("postedJournalId"), f"journal={ai.get('postedJournalId')}")

    # Adjust Out
    st, body = req(
        "POST",
        "/stock-documents",
        {
            "docType": "stock_adjust_out",
            "docDate": today,
            "siteFrom": "10",
            "note": "smoke full AO GL",
            "lines": [{"itemCode": "F001", "qty": 1}],
        },
        token,
    )
    ao = body.get("data") or {}
    st, body = req("POST", f"/stock-documents/{ao['id']}/post", token=token)
    ao = body.get("data") or ao
    ok("post Adjust Out + GL", st == 200 and ao.get("postedJournalId"), f"journal={ao.get('postedJournalId')}")

    # Opening
    st, body = req(
        "POST",
        "/stock-documents",
        {
            "docType": "stock_opening",
            "docDate": today,
            "note": "smoke full Opening GL",
            "lines": [{"itemCode": "F001", "qty": 1}],
        },
        token,
    )
    oq = body.get("data") or {}
    st, body = req("POST", f"/stock-documents/{oq['id']}/post", token=token)
    oq = body.get("data") or oq
    ok("post Opening + GL", st == 200 and oq.get("postedJournalId"), f"journal={oq.get('postedJournalId')}")

    # Snapshot company qty before transfer (Minerva FTYPE22: company QTY unchanged)
    st, body = req("GET", "/stock-items/by-code/F001", token=token)
    qty_before_xfer = float((body.get("data") or {}).get("qty") or 0)
    site20_before = 0.0
    st, body = req("GET", "/stock-items/by-code/F001/sites", token=token)
    for s in body.get("data") or []:
        if s.get("siteCode") == "20":
            site20_before = float(s.get("qty") or 0)

    # Transfer + sites
    st, body = req(
        "POST",
        "/stock-documents",
        {
            "docType": "stock_transfer",
            "docDate": today,
            "siteFrom": "10",
            "siteTo": "20",
            "note": "smoke full Transfer sites",
            "lines": [{"itemCode": "F001", "qty": 2}],
        },
        token,
    )
    at = body.get("data") or {}
    st, body = req("POST", f"/stock-documents/{at['id']}/post", token=token)
    ok("post Transfer", st == 200, str(st))

    st, body = req("GET", "/stock-items/by-code/F001", token=token)
    qty_after_xfer = float((body.get("data") or {}).get("qty") or 0)
    ok(
        "Transfer company qty net 0",
        abs(qty_after_xfer - qty_before_xfer) < 0.01,
        f"before={qty_before_xfer} after={qty_after_xfer}",
    )

    st, body = req("GET", "/stock-items/by-code/F001/sites", token=token)
    sites = body.get("data") or []
    site_map = {s.get("siteCode"): float(s.get("qty") or 0) for s in sites}
    ok("sites exist after transfer", "10" in site_map and "20" in site_map, str(site_map))
    ok("site 20 has qty", site_map.get("20", 0) >= site20_before + 1.9, str(site_map.get("20")))

    st, body = req("GET", "/stock-items/by-code/F001/movements?limit=80", token=token)
    movs = body.get("data") or []
    ok("Statement movements", len(movs) >= 5, f"count={len(movs)}")

    def latest(dtype):
        return next((m for m in movs if m.get("docType") == dtype), None)

    ai_m = latest("stock_adjust_in")
    ao_m = latest("stock_adjust_out")
    oq_m = latest("stock_opening")
    at_m = latest("stock_transfer")
    so_m = latest("sales_order")
    si_m = latest("sales_invoice")
    po_m = latest("purchase_order")
    pi_m = latest("purchase_invoice")

    ok(
        "AI movement signs",
        ai_m and float(ai_m.get("qtyIn") or 0) > 0 and float(ai_m.get("qtyOut") or 0) == 0,
        str(ai_m and {k: ai_m.get(k) for k in ("qtyIn", "qtyOut", "qtyDelta")}),
    )
    ok(
        "AO movement signs",
        ao_m and float(ao_m.get("qtyOut") or 0) > 0 and float(ao_m.get("qtyIn") or 0) == 0,
        str(ao_m and {k: ao_m.get(k) for k in ("qtyIn", "qtyOut", "qtyDelta")}),
    )
    ok(
        "Opening movement signs",
        oq_m and float(oq_m.get("qtyIn") or 0) > 0 and float(oq_m.get("qtyDelta") or 0) > 0,
        str(oq_m and {k: oq_m.get(k) for k in ("qtyIn", "qtyOut", "qtyDelta")}),
    )
    ok(
        "Transfer movement net0 signs",
        at_m
        and float(at_m.get("qtyIn") or 0) > 0
        and float(at_m.get("qtyOut") or 0) > 0
        and abs(float(at_m.get("qtyDelta") or 0)) < 0.01,
        str(at_m and {k: at_m.get(k) for k in ("qtyIn", "qtyOut", "qtyDelta", "siteFrom", "siteTo")}),
    )
    ok(
        "SO reserve movement",
        so_m and float(so_m.get("reserveDelta") or 0) > 0 and abs(float(so_m.get("qtyDelta") or 0)) < 0.01,
        str(so_m and {k: so_m.get(k) for k in ("reserveDelta", "qtyDelta")}),
    )
    ok(
        "SI consume movement",
        si_m
        and float(si_m.get("qtyOut") or 0) > 0
        and float(si_m.get("reserveDelta") or 0) < 0,
        str(si_m and {k: si_m.get(k) for k in ("qtyOut", "reserveDelta", "note")}),
    )
    ok(
        "PO order movement",
        po_m and float(po_m.get("orderDelta") or 0) > 0,
        str(po_m and {k: po_m.get(k) for k in ("orderDelta", "qtyDelta")}),
    )
    ok(
        "PI consume movement",
        pi_m and float(pi_m.get("qtyIn") or 0) > 0 and float(pi_m.get("orderDelta") or 0) < 0,
        str(pi_m and {k: pi_m.get(k) for k in ("qtyIn", "orderDelta", "note")}),
    )

    st, body = req("GET", "/stock-items/by-code/F001/pending-transfers?limit=20", token=token)
    pend = body.get("data") or []
    ok("Pending transfers", len(pend) >= 1, f"count={len(pend)}")

    # GL lines for AI journal (API detail + DB fallback)
    if ai.get("postedJournalId"):
        jid = ai["postedJournalId"]
        st, body = req("GET", f"/journal-ledger/{jid}", token=token)
        gl = body.get("data") or []
        if isinstance(gl, dict):
            gl = gl.get("lines") or gl.get("rows") or gl.get("movements") or []
        codes = {str(x.get("accountCode") or x.get("account_code") or "") for x in (gl or [])}
        if "3700001" not in codes:
            try:
                import mysql.connector

                mc = mysql.connector.connect(
                    host="localhost", user="root", password="goldfish", database="ledgerline_erp"
                )
                c = mc.cursor()
                c.execute(
                    "SELECT account_code FROM account_movements WHERE journal_id=%s",
                    (int(jid),),
                )
                codes = {str(r[0]) for r in c.fetchall()}
                c.close()
                mc.close()
            except Exception as e:
                codes = set()
                print("gl db fallback err", e)
        ok("GL has 3700001", "3700001" in codes, f"codes={codes}")

    failed = [r for r in results if not r["ok"]]
    print("\n=== SUMMARY ===")
    print(f"passed={len(results)-len(failed)} failed={len(failed)} total={len(results)}")
    out = {"results": results, "failed": failed}
    with open("python/_smoke_stocks_full_out.json", "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2)
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
