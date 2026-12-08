"""Verify Payment PC17104878AZB shows debit/amount 10680 (Minerva truth)."""
from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request

BASE = os.environ.get("ATLAS_API", "http://127.0.0.1:3010/api/v1")
USER = os.environ.get("ATLAS_USER", "admin")
PASS = os.environ.get("ATLAS_PASS", "admin123")
DOC = "PC17104878AZB"
VID = "0672b4a9-909d-491a-9a09-886e6e715bc4"


def req(method: str, path: str, body=None, token=None):
    data = None if body is None else json.dumps(body).encode("utf-8")
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    r = urllib.request.Request(BASE + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(r, timeout=60) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="replace")
        try:
            j = json.loads(raw)
        except Exception:
            j = {"raw": raw[:500]}
        return e.code, j


def main():
    st, login = req("POST", "/auth/login", {"username": USER, "password": PASS})
    token = (login.get("data") or {}).get("token")
    assert token, login

    st, full = req("GET", f"/vouchers/{VID}", token=token)
    assert st == 200, full
    v = full.get("data") or {}
    amount = float(v.get("amount") or 0)
    lines = v.get("lines") or []
    debit_sum = sum(float(l.get("paidAmount") or l.get("netAmount") or 0) for l in lines)
    print(
        "doc",
        v.get("docNo"),
        "amount",
        amount,
        "cash",
        v.get("cashAccountCode"),
        "lines",
        len(lines),
        "debit_sum",
        debit_sum,
    )
    for l in lines:
        print("  line", l.get("accountCode"), l.get("paidAmount"), l.get("amountLc"))

    # Acc. Amount 27,000 on the screenshot was party Bal — Minerva payment is 10,680 USD.
    assert v.get("sourceId") == DOC or v.get("docNo") == DOC, v
    assert amount == 10680, amount
    assert debit_sum == 10680, debit_sum
    assert lines and lines[0].get("accountCode") == "42821451"
    assert v.get("cashAccountCode") == "5301002"
    print("FLOW_OK payment debit=10680 (Minerva); Acc.Amount 27000 was Bal not voucher amt")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        print("FAIL", e)
        sys.exit(1)
