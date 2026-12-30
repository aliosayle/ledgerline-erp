# ATLAS Chart of Accounts — real filters

**When:** 2026-12-30 ~10:22 Africa/Lagos  
**Host:** DESKTOP-PDTR5PI  
**Repo:** `C:\Users\User\projects\ledgerline-erp`  
**Branch:** `cursor/atlas-coa-default-all-d553`  
**Commits:** `6540676` CoA chrome, `3d7be77` filter-row / column order, `5bd08ab` restore previous ATLAS sidebar, `ccb18f3` remove the CoA List/search/Statement/Show Main Account/LC row, `a17410b` real CoA filters; Bonds and Depart removed, `611704a` restore statement column search and restyle CoA bars to the ATLAS palette, `f0e96a1` restore statement global search, `a8face9` open Chart of Accounts on All  
**Base checkout:** dirty tree on `cursor/atlas-si-sync-lines-accounts-836d` (`105dcda`) — `master` was not checked out  
**Remote:** pushed to `fork` (`aliosayle/ledgerline-erp`). Compare: https://github.com/aliosayle/ledgerline-erp/compare/cursor/atlas-si-sync-lines-accounts-836d...cursor/atlas-minerva-coa-nav-d553  
**Production 192.168.10.85:** not touched

## What stayed

The previous ATLAS sidebar is unchanged. The Chart of Accounts row with List, the long search box, Statement, Show Main Account, and LC stays removed.

When Chart of Accounts opens, the **All** category tab is selected and List shows every account. Customers is no longer the default.

The statement toolbar still has **Search statement…**, the same global search used on the stock statement. Column filter row, header filters, and Create Filter stay on the statement grid.

Typing `SI100003` in the 4110002 statement global search leaves that one invoice line and hides the other five movements.

Category tabs and the List / Statement / Monthly / … filter row use the ATLAS palette: ink `#141820` category bar (same as the sidebar), mist `#e6e9ee` filter bar, steel `#3a6d9b` selected accent, white/ink selected filter buttons.

Account selection: **List** grid click, category tabs, double-click a row to open Statement.

## Filters that now do real work

Select an account on List first for Statement, Monthly, Dues, Items, Audit, Graph, Orders, and Open Invoices.

| Control | Real ATLAS source |
|---------|-------------------|
| Category tabs | Account codes (`41*`, `40*`, `53*`, `51*`/`52*`, `2*`/`3*`, `7*`, `6*`, `42*`/`43*`, `1*`, All). Default is All. |
| List | CoA account grid with debit/credit |
| Statement | `account_movements` for the selected account |
| Monthly | Same ledger, current calendar month only |
| Dues | `sales_orders.due_date` / `purchase_orders.due_date` for that party, with days past due |
| Items | `sales_order_lines` / `purchase_order_lines` qty, price, and totals |
| Audit | `audit_logs` rows for that account id or code |
| Graph | Monthly debit, credit, and running balance from `account_movements` |
| Orders | sales orders and purchase orders |
| Open Invoices | FIFO remaining unpaid invoices on the customer/supplier ledger |

## Removed

| Control | Why |
|---------|-----|
| Bonds | No bonds table, no cheque numbers, no delivery orders in this ATLAS database |
| Depart column | Movements have no department; sales orders, vouchers, and account default department are empty |
| CoA List / search / Statement / Show Main Account / LC row | Ali asked to remove that Chart of Accounts line |

## Local URLs (left running)

- UI: http://127.0.0.1:5174/ and http://192.168.10.75:5174/
- API health: http://127.0.0.1:3010/health
- DB: MariaDB Windows service on `:3306`

Login: usual ATLAS admin user.

## Proof

| Shot | Path |
|------|------|
| Chart of Accounts opens on All, List shows every account | Project store `media/atlas-erp/atlas-coa-default-all.png` |
| Statement global search `SI100003` on 4110002 | Project store `media/atlas-erp/atlas-coa-statement-global-search.png` |
| ATLAS palette category + filter bars, statement column filters | Project store `media/atlas-erp/atlas-coa-palette-bars.png` |
| Statement No. column filter `SI100003` on 4110002 | Project store `media/atlas-erp/atlas-coa-statement-search.png` |
| Dues for 4115074 | Project store `media/atlas-erp/atlas-coa-real-filters.png` |
| Restored ATLAS sidebar | Project store `media/atlas-erp/atlas-coa-old-sidebar.png` |

Browser check (2026-12-30 ~10:22 Africa/Lagos): fresh Chart of Accounts open selects All, List starts at capital accounts (`1010001`) and shows 12,727 rows, Customers is not selected, old sidebar, no CoA search row, statement global search still filters 4110002 to SI100003.
