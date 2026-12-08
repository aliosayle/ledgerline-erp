"""Wipe ATLAS business data for a Minerva clean-slate reimport.

KEEP (ATLAS-specific auth / prefs / audit):
  users, permissions, roles, role_permissions, role_entity_scopes, role_time_windows,
  user_roles, user_permissions, user_entity_scopes, user_time_windows,
  user_preferences, user_grid_layouts, audit_logs
  (+ sessions / login tables if present)
  minerva_atype_map, minerva_ftype_map (static maps)

WIPE: accounts, movements, stock*, sales*, purchase*, vouchers*, journals*,
  masters (currencies/jobs/depts/contacts/scopes), categories, company_info,
  delivery_*, currency_rate_history, etc.

Never writes Minerva. Default is dry-run; pass --apply to execute.
"""
from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(Path(__file__).resolve().parent))

for env_path in (ROOT / "backend" / ".env", ROOT / ".env"):
    if not env_path.is_file():
        continue
    for line in env_path.read_text(encoding="utf-8", errors="replace").splitlines():
        s = line.strip()
        if not s or s.startswith("#") or "=" not in s:
            continue
        k, v = s.split("=", 1)
        k, v = k.strip(), v.strip().strip('"').strip("'")
        if k and k not in os.environ:
            os.environ[k] = v

import mysql.connector

KEEP = {
    "users",
    "permissions",
    "roles",
    "role_permissions",
    "role_entity_scopes",
    "role_time_windows",
    "user_roles",
    "user_permissions",
    "user_entity_scopes",
    "user_time_windows",
    "user_preferences",
    "user_grid_layouts",
    "audit_logs",
    "sessions",
    "user_sessions",
    "login_logs",
    "minerva_atype_map",
    "minerva_ftype_map",
    # schema_migrations / knex if present
    "schema_migrations",
    "migrations",
    "knex_migrations",
    "knex_migrations_lock",
}

# Preferred wipe order (children before parents). FK checks disabled anyway.
WIPE_ORDER = [
    "delivery_order_lines",
    "delivery_orders",
    "sales_order_lines",
    "sales_orders",
    "purchase_order_lines",
    "purchase_orders",
    "voucher_lines",
    "vouchers",
    "gl_journal_lines",
    "gl_journals",
    "account_movements",
    "stock_document_lines",
    "stock_documents",
    "stock_movements",
    "stock_site_price_history",
    "stock_site_prices",
    "stock_item_sites",
    "stock_intprice_sites",
    "stock_items",
    "stock_sites",
    "subcategories",
    "categories",
    "contacts",
    "jobs",
    "departments",
    "transaction_scopes",
    "currency_rate_history",
    "currencies",
    "accounts",
    "company_info",
    "sales_doc_types",
]


def connect():
    return mysql.connector.connect(
        host=os.environ.get("DB_HOST", "localhost"),
        user=os.environ["DB_USER"],
        password=os.environ.get("DB_PASSWORD", ""),
        database=os.environ["DB_NAME"],
        port=int(os.environ.get("DB_PORT", "3306")),
        buffered=True,
        autocommit=False,
    )


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    args = ap.parse_args()

    cn = connect()
    cur = cn.cursor()
    cur.execute(
        "SELECT TABLE_NAME FROM information_schema.TABLES "
        "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'"
    )
    existing = {r[0] for r in cur.fetchall()}

    print("=== KEEP (counts) ===")
    for t in sorted(KEEP & existing):
        cur.execute(f"SELECT COUNT(*) FROM `{t}`")
        print(f"  {t}: {cur.fetchone()[0]}")

    wipe = [t for t in WIPE_ORDER if t in existing]
    extras = sorted(
        t
        for t in existing
        if t not in KEEP and t not in wipe and not t.startswith("sqlite")
    )
    if extras:
        print("=== EXTRA business-ish tables (also wipe) ===")
        for t in extras:
            cur.execute(f"SELECT COUNT(*) FROM `{t}`")
            print(f"  {t}: {cur.fetchone()[0]}")
            wipe.append(t)

    print("=== WIPE plan ===")
    for t in wipe:
        cur.execute(f"SELECT COUNT(*) FROM `{t}`")
        print(f"  TRUNCATE {t}: {cur.fetchone()[0]}")

    if not args.apply:
        print("dry-run only; pass --apply to wipe")
        cn.close()
        return 0

    cur.execute("SET FOREIGN_KEY_CHECKS=0")
    for t in wipe:
        cur.execute(f"TRUNCATE TABLE `{t}`")
        print(f"  truncated {t}")
    cur.execute("SET FOREIGN_KEY_CHECKS=1")
    cn.commit()

    print("=== KEEP after ===")
    for t in sorted(KEEP & existing):
        cur.execute(f"SELECT COUNT(*) FROM `{t}`")
        print(f"  {t}: {cur.fetchone()[0]}")

    # Reset sync watermarks so full reimport starts clean
    state = ROOT / "python" / ".minerva_atlas_sync_state.json"
    if state.is_file():
        state.write_text(
            '{\n  "saccount_id": 0,\n  "saccount_journal_id": 0,\n  "stmove_id2": 0\n}\n',
            encoding="utf-8",
        )
        print(f"reset {state}")

    cn.close()
    print("done")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
