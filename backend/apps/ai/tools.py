"""The fixed set of report "tools" the financial Q&A/commentary chat (apps.ai.chat) may call.

Every handler takes `(company, user, args)` and returns a plain JSON-able dict -- the real report
data, built by reusing the exact same report functions the ordinary Reports/Budgets screens call
(apps.ledger.reports, apps.billing.services.aging, apps.planning.services.budget_vs_actual), never
reimplemented. Two rules every handler follows, enforced here rather than trusted from Claude:

1. Scoping always comes from the server-resolved `company` object, never from anything in the
   tool-call arguments -- a code/name in `args` is only ever used to look something up *within*
   that company (`Account.objects.get(company=company, code=...)`), so a hallucinated or
   cross-company id can only ever raise DoesNotExist, never leak another company's data.
2. Each tool is gated on the exact same permission that already protects this data in the normal
   UI (see the `perm` entry in TOOLS) -- chat can never show a user data their role wouldn't
   already let them see on the Reports/Budgets screens themselves.

`dispatch()` never raises outward: a bad code, a bad date, or a missing permission all become a
tool_result error the model can see and recover from (e.g. apologize and ask a narrower question),
the same spirit as `suggest_coding` silently ignoring an invented account_code rather than 500ing.
"""
from datetime import date

from apps.billing.services import aging
from apps.ledger import reports as ledger_reports
from apps.ledger.models import Account, CostCenter
from apps.partners.models import Partner
from apps.planning.models import Budget
from apps.planning.services import budget_vs_actual


def _require(user, company, perm):
    if perm not in user.permissions_for(company.pk):
        raise PermissionError(f"Missing permission: {perm}")


def _date(args, key):
    try:
        return date.fromisoformat(args[key])
    except (KeyError, ValueError):
        raise ValueError(f"{key} must be given as YYYY-MM-DD")


DATE_FROM_TO = {
    "date_from": {"type": "string", "description": "YYYY-MM-DD"},
    "date_to": {"type": "string", "description": "YYYY-MM-DD"},
}


def _tool_trial_balance(company, user, args):
    _require(user, company, "ledger.report.view")
    return ledger_reports.trial_balance(company, _date(args, "date_from"), _date(args, "date_to"))


def _tool_income_statement(company, user, args):
    _require(user, company, "ledger.report.view")
    return ledger_reports.income_statement(company, _date(args, "date_from"), _date(args, "date_to"))


def _tool_balance_sheet(company, user, args):
    _require(user, company, "ledger.report.view")
    return ledger_reports.balance_sheet(company, _date(args, "as_of"))


def _tool_ar_aging(company, user, args):
    _require(user, company, "ledger.report.view")
    return aging(company, "receivable", _date(args, "as_of"))


def _tool_ap_aging(company, user, args):
    _require(user, company, "ledger.report.view")
    return aging(company, "payable", _date(args, "as_of"))


def _tool_general_ledger(company, user, args):
    _require(user, company, "ledger.report.view")
    # Never trust an account id from Claude -- resolve by code, scoped to this company only.
    account = Account.objects.get(company=company, code=args["account_code"])
    partner = None
    if args.get("partner_code"):
        partner = Partner.objects.get(company=company, code=args["partner_code"]).pk
    return ledger_reports.general_ledger(company, account, _date(args, "date_from"), _date(args, "date_to"),
                                         partner=partner, limit=200)


def _tool_budget_vs_actual(company, user, args):
    _require(user, company, "planning.budget.view")
    budget = Budget.objects.get(company=company, name=args["budget_name"])
    cost_center = None
    if args.get("cost_center_code"):
        cost_center = CostCenter.objects.get(company=company, code=args["cost_center_code"])
    rows = budget_vs_actual(budget, _date(args, "date_from"), _date(args, "date_to"), cost_center=cost_center)
    return {"budget": budget.name, "rows": rows}


# name -> (handler, Claude-facing tool spec)
TOOLS = {
    "trial_balance": (_tool_trial_balance, {
        "name": "trial_balance",
        "description": "This company's trial balance (opening/debit/credit/closing per account) for a period.",
        "input_schema": {"type": "object", "properties": DATE_FROM_TO, "required": ["date_from", "date_to"]},
    }),
    "income_statement": (_tool_income_statement, {
        "name": "income_statement",
        "description": "This company's income statement (P&L) for a period.",
        "input_schema": {"type": "object", "properties": DATE_FROM_TO, "required": ["date_from", "date_to"]},
    }),
    "balance_sheet": (_tool_balance_sheet, {
        "name": "balance_sheet",
        "description": "This company's balance sheet as of a date.",
        "input_schema": {"type": "object",
                         "properties": {"as_of": {"type": "string", "description": "YYYY-MM-DD"}},
                         "required": ["as_of"]},
    }),
    "ar_aging": (_tool_ar_aging, {
        "name": "ar_aging",
        "description": "Accounts receivable aging (open customer invoices by days overdue) as of a date.",
        "input_schema": {"type": "object",
                         "properties": {"as_of": {"type": "string", "description": "YYYY-MM-DD"}},
                         "required": ["as_of"]},
    }),
    "ap_aging": (_tool_ap_aging, {
        "name": "ap_aging",
        "description": "Accounts payable aging (open vendor bills by days overdue) as of a date.",
        "input_schema": {"type": "object",
                         "properties": {"as_of": {"type": "string", "description": "YYYY-MM-DD"}},
                         "required": ["as_of"]},
    }),
    "general_ledger": (_tool_general_ledger, {
        "name": "general_ledger",
        "description": "Posted journal lines for one account (optionally one partner) over a period.",
        "input_schema": {
            "type": "object",
            "properties": {
                "account_code": {"type": "string", "description": "This company's own chart-of-accounts code"},
                "partner_code": {"type": "string", "description": "Optional: restrict to one customer/vendor"},
                **DATE_FROM_TO,
            },
            "required": ["account_code", "date_from", "date_to"],
        },
    }),
    "budget_vs_actual": (_tool_budget_vs_actual, {
        "name": "budget_vs_actual",
        "description": "Budget vs. actual by account for a period, optionally for one cost center.",
        "input_schema": {
            "type": "object",
            "properties": {
                "budget_name": {"type": "string", "description": "This company's own budget name"},
                "cost_center_code": {"type": "string", "description": "Optional"},
                **DATE_FROM_TO,
            },
            "required": ["budget_name", "date_from", "date_to"],
        },
    }),
}


def dispatch(name, args, *, company, user):
    """Returns (result_dict, error_message) -- exactly one is None. Never raises outward."""
    entry = TOOLS.get(name)
    if not entry:
        return None, f"No such tool: {name}"
    handler, _ = entry
    try:
        return handler(company, user, args or {}), None
    except PermissionError as e:
        return None, str(e)
    except (ValueError, KeyError) as e:
        return None, f"Invalid input: {e}"
    except Exception as e:  # Account/Partner/Budget/CostCenter.DoesNotExist and similar
        return None, f"Couldn't find that: {e}"
