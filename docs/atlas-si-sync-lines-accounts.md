# ATLAS docs sync: full invoice lines and Account vs Inv Account

**When:** 2026-12-21 Africa/Lagos  
**Scope:** local ATLAS on DESKTOP (`:5174` / `:3010`); Minerva Firebird ALIOSS read-only; no Minerva writes  
**Sample:** `SI17186030AZB`

## What was wrong

Minerva docs sync copied journal TRANSNOs into ATLAS as header-only stubs. It did not copy `INVOICE` party, posting, currency, rate, warehouse, or `ITEMS` lines. Existing `source_id` rows were skipped, so a later Sync could not fill the stub.

Party pick used the first SACCOUNT SID that exists in `accounts`. For sales invoices that SID is usually `7010002` (sales / Inv Account), not the customer. Purchase invoices stored `6011001` / `6011003` as supplier.

ATLAS forms already bind header **Account** to the customer/supplier and **Inv Account** to `inv_account_id`. The imported values were wrong.

## What changed

`python/minerva_atlas_sync.py` `run_docs` now:

1. Loads Minerva `INVOICE` for trade docs (`FTYPE` 1–4).
2. Sets header Account from `INVOICE.SID`, Inv Account from `INVOICE.SSID`, Vat Acc from `INVOICE.VATSID`.
3. Copies currency, rate, warehouse, job, contact, phone, price category, ref, note, and totals.
4. Imports `ITEMS` lines when the ATLAS document has none.
5. Updates existing imported stubs instead of skipping them.
6. Leaves ATLAS-authored rows (`source_id` NULL) untouched.
7. Fills voucher amount/cash from `account_movements` when the stub amount is 0 or cash is empty.
8. Copies `gl_journal_lines` from `account_movements` when an imported journal has no lines.

Header Sync still runs `python/minerva_atlas_sync.py`. The Python process is spawned per run, so the API did not need a restart for this change.

## Verification: SI17186030AZB

| Field | Minerva COFU | ATLAS after fix |
|-------|----------------|-----------------|
| Account | `4110128` NTH SARL | `4110128` NTH SARL |
| Inv Account | `7010002` SALES $ | `7010002` SALES $ |
| Vat Acc | `4427002` VAT ON SALES $ | `4427002` VAT ON SALES $ |
| Lines | 11 | 11 |
| Net | 12985.0002 | 12985.0002 |
| Ref / rate / warehouse | 181268 / 2355 / 10 | same |

Live API `GET /api/v1/sales-orders/f46fd3b2-3aa1-46ad-b0f5-50d02ead04c6` and the Sales Invoice form both show those values. Footer Net on the form is **12985.000**.

Purchase sample `PI17185959AZB`: supplier `40122166-1`, Inv Account `6011001`, Vat `4426002`, 4 lines. Minerva header NET on that PI is 0.

## Backfill counts (local ATLAS)

Docs slice run: `python python/minerva_atlas_sync.py --slice docs`  
Elapsed: 132.6s. Result: OK.

| Counter | Count |
|---------|------:|
| Sales headers updated | 122283 |
| Sales lines inserted | 28950 |
| Purchase headers updated | 8474 |
| Purchase lines inserted | 388 |
| Vouchers updated | 9050 |
| Vouchers inserted (new window) | 15 |
| Journal lines inserted | 25472 |
| Trade docs skipped (no party account) | 2 |

After the run:

| Check | Before | After |
|-------|--------|------:|
| Imported SI with customer `7…` | 122285 | 2 |
| Imported SI with Inv Account set | 3 | 122283 |
| Imported SI with no lines | 2022 | 309 |
| Imported PI with supplier `6…` | 8474 | 0 |
| Imported PI with Inv Account set | 0 | 8474 |
| Imported PI with no lines | 177 | 33 |
| Native ATLAS SI (`source_id` NULL) | 8 | 8, unchanged |

## Remaining gaps

These were left as stored because COFU does not have a usable party/lines match:

- `SI14160840MBU`: Minerva SID `4010002` is not in ATLAS `accounts`. Customer stayed `7010002`.
- `SI17180793AMM`: no `INVOICE` row in current COFU.
- 309 imported SI still have no lines. Most have net 0; 11 `…AS` invoices have a Minerva header net and **0** `ITEMS` rows.
- 33 imported PI still have no lines; sampled rows also have 0 Minerva `ITEMS`.
- 2 imported journals (`AO17142020AZB`, `AO17143765AZB`) still have no `gl_journal_lines`.
- 9 imported vouchers still have amount 0.

No Minerva writes. No credentials in this note.
