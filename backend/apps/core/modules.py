"""Optional modules a company can be provisioned with. `module_code` on a ViewSet (checked by
ErpPermission.has_permission) gates the whole endpoint behind CompanyModule.enabled -- a trading
company provisioned without "manufacturing" simply gets PermissionDenied from those endpoints."""
from .models import CompanyType

MODULE_REGISTRY = {
    "ledger": "General ledger, chart of accounts, journals",
    "billing": "Customer invoices, vendor bills, payments",
    "partners": "Customers and vendors",
    "inventory": "Products, stock, warehouses",
    "sales": "Quotations and sales orders",
    "purchasing": "Purchase orders",
    "manufacturing": "Bills of materials, work centers, manufacturing orders",
    "assets": "Fixed-asset register and depreciation",
    "banking": "Bank statements and reconciliation",
    "einvoice": "Egyptian Tax Authority e-invoicing",
    "planning": "Budgets and recurring entries",
    # Deliberately absent from every DEFAULT_MODULES_BY_TYPE list below -- this is the one module
    # that sends company data to a third party (the Anthropic API), so it's opt-in only: a
    # Controller/CFO enables it explicitly via POST /companies/{id}/modules/, same endpoint as
    # any other module. See apps.ai.client.call_claude.
    "ai": "AI-assisted document capture, coding suggestions, and financial Q&A chat "
          "(sends data to Anthropic's API)",
}

CORE_MODULES = ["ledger", "billing", "partners", "inventory", "banking", "einvoice", "planning"]

DEFAULT_MODULES_BY_TYPE = {
    CompanyType.MANUFACTURING: CORE_MODULES + ["sales", "purchasing", "manufacturing", "assets"],
    CompanyType.TRADING: CORE_MODULES + ["sales", "purchasing", "assets"],
    CompanyType.SERVICES: CORE_MODULES + ["sales", "assets"],
    CompanyType.AGRICULTURE: CORE_MODULES + ["sales", "purchasing", "manufacturing", "assets"],
    CompanyType.OTHER: CORE_MODULES + ["sales", "purchasing", "assets"],
}
