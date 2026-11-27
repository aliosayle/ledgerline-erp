"""ATLAS Receipt + Payment posting smoke for Minerva PAYM parity gaps.

Writes ledgerline_erp only. Verifies:
- Dr/Cr directions
- dual-currency unequal FC / balanced LC
- optional SID2 (amount2 + cash2)
- mgroup_id from department
- exchange_rate2 + transaction_type on movements
"""
from __future__ import annotations

import json
import pathlib
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:3010"
OUT = pathlib.Path(__file__).with_name("_smoke_paym_posting_parity.json")


def req(method, path, data=None, token=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    body = None if data is None else json.dumps(data).encode()
    r = urllib.request.Request(BASE + path, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(r, timeout=60) as resp:
            raw = resp.read().decode()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        err = e.read().decode(errors="replace")
        raise RuntimeError(f"{method} {path} -> {e.code}: {err[:800]}") from e


def movements_for_journal(token, journal_id):
    # Pull recent vouchers' movements via direct MySQL-backed list is not exposed per journal;
    # use account ops filter by trans prefix after post — fallback: raw SQL via subprocess later.
    return None


def main():
    out = {"cases": {}}
    try:
        out["health"] = urllib.request.urlopen(BASE + "/health", timeout=5).read().decode()
    except Exception as e:
        out["health_error"] = str(e)
        OUT.write_text(json.dumps(out, indent=2), encoding="utf-8")
        print(json.dumps(out, indent=2))
        return

    login = req("POST", "/api/v1/auth/login", {"username": "admin", "password": "admin123"})
    token = (
        login.get("token")
        or (login.get("data") or {}).get("token")
        or login.get("accessToken")
    )
    out["login_ok"] = bool(token)

    accounts = req("GET", "/api/v1/accounts?limit=500", token=token)
    rows = accounts if isinstance(accounts, list) else accounts.get("data") or accounts.get("rows") or []
    curr = req("GET", "/api/v1/currencies", token=token)
    crows = curr if isinstance(curr, list) else curr.get("data") or curr.get("rows") or []
    usd = next((c for c in crows if str(c.get("code") or "").upper() == "USD"), None)
    cdf = next((c for c in crows if str(c.get("code") or "").upper() == "CDF"), None)

    def find_acc(pred):
        return next((a for a in rows if pred(a)), None)

    cash_usd = find_acc(lambda a: str(a.get("code") or "").startswith("530") and str(a.get("currencyCode") or "").upper() == "USD")
    cash_cdf = find_acc(lambda a: str(a.get("code") or "").startswith("530") and str(a.get("currencyCode") or "").upper() == "CDF")
    cash_any = find_acc(lambda a: str(a.get("code") or "").startswith("530"))
    cash2 = find_acc(
        lambda a: str(a.get("code") or "").startswith("530")
        and cash_any
        and a.get("id") != cash_any.get("id")
    )
    party_usd = find_acc(
        lambda a: (
            str(a.get("code") or "").startswith("411") or str(a.get("code") or "").startswith("455")
        )
        and str(a.get("currencyCode") or "").upper() == "USD"
    )
    party_cdf = find_acc(
        lambda a: (
            str(a.get("code") or "").startswith("411") or str(a.get("code") or "").startswith("455")
        )
        and str(a.get("currencyCode") or "").upper() == "CDF"
    )

    out["picked"] = {
        "cash_usd": {k: cash_usd.get(k) for k in ("id", "code", "currencyCode")} if cash_usd else None,
        "cash_cdf": {k: cash_cdf.get(k) for k in ("id", "code", "currencyCode")} if cash_cdf else None,
        "cash_any": {k: cash_any.get(k) for k in ("id", "code", "currencyCode")} if cash_any else None,
        "cash2": {k: cash2.get(k) for k in ("id", "code", "currencyCode")} if cash2 else None,
        "party_usd": {k: party_usd.get(k) for k in ("id", "code", "currencyCode")} if party_usd else None,
        "party_cdf": {k: party_cdf.get(k) for k in ("id", "code", "currencyCode")} if party_cdf else None,
        "usd": {k: usd.get(k) for k in ("id", "code")} if usd else None,
        "cdf": {k: cdf.get(k) for k in ("id", "code")} if cdf else None,
    }

    import subprocess

    def fetch_mv(jid):
        sql = (
            "SELECT account_code, debit, credit, debit_lc, credit_lc, exchange_rate, exchange_rate2, "
            "job_id, contact_id, mgroup_id, transaction_type, doc_type "
            f"FROM account_movements WHERE journal_id={int(jid)} ORDER BY id"
        )
        cmd = [
            "mysql",
            "-uroot",
            "-pgoldfish",
            "-D",
            "ledgerline_erp",
            "-N",
            "-B",
            "-e",
            sql,
        ]
        p = subprocess.run(cmd, capture_output=True, text=True)
        lines = []
        for line in (p.stdout or "").strip().splitlines():
            parts = line.split("\t")
            if len(parts) < 12:
                continue
            lines.append(
                {
                    "account_code": parts[0],
                    "debit": float(parts[1]),
                    "credit": float(parts[2]),
                    "debit_lc": float(parts[3]),
                    "credit_lc": float(parts[4]),
                    "exchange_rate": float(parts[5]) if parts[5] != "NULL" else None,
                    "exchange_rate2": float(parts[6]) if parts[6] != "NULL" else None,
                    "job_id": None if parts[7] == "NULL" else parts[7],
                    "contact_id": None if parts[8] == "NULL" else parts[8],
                    "mgroup_id": None if parts[9] == "NULL" else parts[9],
                    "transaction_type": None if parts[10] == "NULL" else parts[10],
                    "doc_type": int(float(parts[11])) if parts[11] != "NULL" else None,
                }
            )
        if p.returncode != 0:
            return {"error": p.stderr, "lines": lines}
        return {"lines": lines}

    def post_case(name, payload):
        created = req("POST", "/api/v1/vouchers", payload, token)
        v = created.get("data") or created
        posted = req("POST", f"/api/v1/vouchers/{v['id']}/post", {}, token)
        pv = posted.get("data") or posted
        jid = pv.get("postedJournalId")
        mv = fetch_mv(jid) if jid else {"lines": []}
        out["cases"][name] = {
            "voucher_id": pv.get("id"),
            "postedJournalId": jid,
            "status": pv.get("status"),
            "amount": pv.get("amount"),
            "amount2": pv.get("amount2"),
            "department": pv.get("department"),
            "transactionType": pv.get("transactionType"),
            "job": pv.get("job"),
            "movements": mv,
        }

    # 1) Same-currency USD payment (baseline + mgroup/yesno/rate2)
    if token and cash_any and party_usd and usd:
        post_case(
            "payment_usd_same",
            {
                "docType": "payment",
                "voucherDate": "2026-11-27",
                "partyAccountId": party_usd["id"],
                "partyCode": party_usd["code"],
                "cashAccountId": cash_any["id"],
                "currencyId": usd["id"],
                "currencyCode": "USD",
                "currRate": 2340,
                "rate2": 2340,
                "amount": 100,
                "amountLc": 234000,
                "note": "parity smoke payment same-FX",
                "job": "KINSHASA",
                "department": "COMMERCIAL",
                "transactionType": "ALL",
            },
        )

    # 2) Same-currency USD receipt
    if token and cash_any and party_usd and usd:
        post_case(
            "receipt_usd_same",
            {
                "docType": "receipt",
                "voucherDate": "2026-11-27",
                "partyAccountId": party_usd["id"],
                "partyCode": party_usd["code"],
                "cashAccountId": cash_any["id"],
                "currencyId": usd["id"],
                "currencyCode": "USD",
                "currRate": 2340,
                "rate2": 2340,
                "amount": 50,
                "amountLc": 117000,
                "note": "parity smoke receipt same-FX",
                "job": "KINSHASA",
                "department": "COMMERCIAL",
                "transactionType": "ALL",
            },
        )

    # 3) Dual-currency: CDF doc, USD party (Minerva RH914188670N1P shape)
    if token and cash_any and party_usd and cdf:
        amt = 3600000
        rate2 = 2340
        post_case(
            "receipt_dual_cdf_doc_usd_party",
            {
                "docType": "receipt",
                "voucherDate": "2026-11-27",
                "partyAccountId": party_usd["id"],
                "partyCode": party_usd["code"],
                "cashAccountId": (cash_cdf or cash_any)["id"],
                "currencyId": cdf["id"],
                "currencyCode": "CDF",
                "currRate": 1,
                "rate2": rate2,
                "amount": amt,
                "amountLc": amt,
                "note": "parity smoke dual-FX CDF→USD party",
                "job": "KINSHASA",
                "department": "COMMERCIAL",
                "transactionType": "ALL",
            },
        )

    # 4) Optional SID2 / amount2 on payment
    if token and cash_any and cash2 and party_usd and usd:
        post_case(
            "payment_with_sid2",
            {
                "docType": "payment",
                "voucherDate": "2026-11-27",
                "partyAccountId": party_usd["id"],
                "partyCode": party_usd["code"],
                "cashAccountId": cash_any["id"],
                "cashAccount2Id": cash2["id"],
                "currencyId": usd["id"],
                "currencyCode": "USD",
                "currRate": 2340,
                "rate2": 2340,
                "amount": 100,
                "amountFin": 80,
                "amount2": 20,
                "amountLc": 234000,
                "note": "parity smoke payment SID2",
                "job": "KINSHASA",
                "department": "COMMERCIAL",
                "transactionType": "NOM",
            },
        )

    # Assertions summary
    checks = {}
    for name, case in out["cases"].items():
        mv = (case.get("movements") or {}).get("lines") or []
        issues = []
        if not mv:
            issues.append("no movements")
        else:
            if any(m.get("mgroup_id") in (None, "", "NULL") for m in mv):
                issues.append("mgroup_id missing")
            if any(m.get("transaction_type") in (None, "", "NULL") for m in mv):
                issues.append("transaction_type missing")
            if any(m.get("exchange_rate2") in (None,) for m in mv):
                issues.append("exchange_rate2 missing")
            if name == "payment_usd_same":
                if not (mv[0]["debit"] == 100 and mv[0]["credit"] == 0):
                    issues.append("payment party not Dr")
                if not (mv[1]["debit"] == 0 and mv[1]["credit"] == 100):
                    issues.append("payment cash not Cr")
                if mv[0].get("debit_lc") != 234000:
                    issues.append(f"payment LC {mv[0].get('debit_lc')}")
                if mv[0].get("mgroup_id") != "116":
                    issues.append(f"mgroup expected 116 got {mv[0].get('mgroup_id')}")
            if name == "receipt_usd_same":
                if not (mv[0]["debit"] == 50 and mv[1]["credit"] == 50):
                    issues.append("receipt Dr/Cr mismatch")
            if name == "receipt_dual_cdf_doc_usd_party":
                fin = mv[0]
                party = mv[-1]
                expected_party_fc = round(3600000 / 2340, 4)
                if abs(fin["debit"] - 3600000) > 0.01:
                    issues.append(f"fin FC {fin['debit']}")
                if abs(party["credit"] - expected_party_fc) > 0.01:
                    issues.append(f"party FC {party['credit']} != {expected_party_fc}")
                if abs(fin["debit_lc"] - 3600000) > 0.01 or abs(party["credit_lc"] - 3600000) > 0.01:
                    issues.append(f"LC imbalance fin={fin['debit_lc']} party={party['credit_lc']}")
            if name == "payment_with_sid2":
                if len(mv) != 3:
                    issues.append(f"expected 3 lines got {len(mv)}")
                else:
                    if mv[0]["debit"] != 100:
                        issues.append(f"party FC expected 100 got {mv[0]['debit']}")
                    if abs((mv[0].get("debit_lc") or 0) - 234000) > 0.01:
                        issues.append(f"party LC {mv[0].get('debit_lc')}")
                    credits = sorted([mv[1]["credit"], mv[2]["credit"]])
                    if credits != [20.0, 80.0]:
                        issues.append(f"financial credits {credits}")
                    if mv[0].get("transaction_type") != "NOM":
                        issues.append(f"YESNO {mv[0].get('transaction_type')}")
        checks[name] = {"ok": not issues, "issues": issues, "n_lines": len(mv)}
    out["checks"] = checks
    out["all_ok"] = all(c["ok"] for c in checks.values()) if checks else False

    OUT.write_text(json.dumps(out, indent=2), encoding="utf-8")
    print(json.dumps({"all_ok": out["all_ok"], "checks": checks}, indent=2))


if __name__ == "__main__":
    main()
