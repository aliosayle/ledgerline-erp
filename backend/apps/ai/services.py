"""Business logic for the two AI features. Kept out of views.py so the request/response
plumbing doesn't obscure what's actually happening to company data.

Human-in-the-loop is enforced here, not just documented: `suggest_coding` never writes
anything -- it only returns a proposal for the caller's own form fields. `extract_document`
only ever creates a *pending* AiSuggestion. `accept_suggestion` is the sole function in this
whole app that creates a real ledger/document record, and it's only ever called from the one
accept endpoint, gated on `ai.suggestion.review`.
"""
import base64
import json

from apps.core import audit
from apps.ledger.models import Account, CostCenter, JournalLine, Tax

from . import tools as ai_tools
from .client import AiNotConfigured, call_claude
from .models import AiChatMessage, AiSuggestion

HISTORY_LIMIT = 20
MAX_TOOL_ROUNDS = 6  # hard cap so a confused tool-use loop can't run away on cost/latency


def _line_result(line, source, confidence):
    return {
        "account_id": line.account_id, "account_code": line.account.code, "account_name": line.account.name,
        "cost_center_id": line.cost_center_id, "cost_center_code": line.cost_center.code if line.cost_center_id else None,
        "tax_id": line.tax_id, "tax_code": line.tax.code if line.tax_id else None,
        "confidence": confidence, "source": source,
    }


def _history_match(company, description, partner_id):
    qs = (JournalLine.objects.filter(entry__company=company, posted=True)
          .exclude(account__is_control=True).select_related("account", "cost_center", "tax")
          .order_by("-entry__date"))
    if partner_id:
        line = qs.filter(partner_id=partner_id).first()
        if line:
            return _line_result(line, "history", 0.9)
    description = (description or "").strip()
    if description:
        line = qs.filter(description__iexact=description).first()
        if line:
            return _line_result(line, "history", 0.75)
        first_word = description.split()[0] if description.split() else ""
        if len(first_word) >= 3:
            line = qs.filter(description__icontains=first_word).first()
            if line:
                return _line_result(line, "history", 0.4)
    return None


def _recent_postings_context(company, partner_id, limit=HISTORY_LIMIT):
    qs = (JournalLine.objects.filter(entry__company=company, posted=True)
          .exclude(account__is_control=True).select_related("account", "cost_center")
          .order_by("-entry__date"))
    if partner_id:
        qs = qs.filter(partner_id=partner_id)
    lines = list(qs[:limit])
    return "\n".join(f"- \"{l.description}\" -> {l.account.code} {l.account.name}"
                     f"{f' / cost center {l.cost_center.code}' if l.cost_center_id else ''}" for l in lines)


def suggest_coding(company, user, *, description, amount=None, partner_id=None):
    """Returns a suggestion dict, or None if neither history nor the AI could produce one.
    Never writes anything -- the caller fills form fields with the result and the user still
    has to save the line themselves."""
    match = _history_match(company, description, partner_id)
    if match:
        return match

    accounts = list(Account.objects.filter(company=company, active=True, is_control=False, reconcilable=False)
                      .exclude(account_type="group"))
    if not accounts:
        return None
    allowed_codes = {a.code for a in accounts}
    cost_centers = list(CostCenter.objects.filter(company=company, active=True))
    account_lines = "\n".join(f"{a.code}\t{a.name}\t({a.get_account_type_display()})" for a in accounts)
    cc_lines = "\n".join(f"{c.code}\t{c.name}" for c in cost_centers)
    history = _recent_postings_context(company, partner_id)

    system = ("You help code a transaction line to the correct account in a company's own chart "
              "of accounts. Only ever choose an account_code from the allowed list given -- never "
              "invent one. If nothing fits well, set confidence low rather than guessing.")
    prompt = (f"Allowed accounts (code, name, type):\n{account_lines}\n\n"
             f"Allowed cost centers (code, name), optional:\n{cc_lines or '(none)'}\n\n"
             f"This company's own recent postings, for context:\n{history or '(none yet)'}\n\n"
             f"Transaction to code:\ndescription: {description!r}\namount: {amount!r}")
    tools = [{
        "name": "suggest_coding",
        "description": "Propose the account (and optionally cost center) for this transaction line.",
        "input_schema": {
            "type": "object",
            "properties": {
                "account_code": {"type": "string"},
                "cost_center_code": {"type": "string"},
                "confidence": {"type": "number", "minimum": 0, "maximum": 1},
            },
            "required": ["account_code", "confidence"],
        },
    }]
    try:
        resp = call_claude("coding_suggestion", company, user, system=system,
                          messages=[{"role": "user", "content": prompt}],
                          tools=tools, tool_choice={"type": "tool", "name": "suggest_coding"}, max_tokens=400)
    except AiNotConfigured:
        # No API key, or the company hasn't opted in to "ai" -- that's fine here: this feature
        # has a real fallback (the company's own history) and degrades to "no suggestion" rather
        # than failing the request, unlike extract_document below which has no such fallback.
        return None
    block = next((b for b in resp.content if b.type == "tool_use"), None)
    if not block:
        return None
    data = block.input
    code = data.get("account_code")
    if code not in allowed_codes:
        return None
    account = next(a for a in accounts if a.code == code)
    cc = next((c for c in cost_centers if c.code == data.get("cost_center_code")), None)
    return {
        "account_id": account.id, "account_code": account.code, "account_name": account.name,
        "cost_center_id": cc.id if cc else None, "cost_center_code": cc.code if cc else None,
        "tax_id": None, "tax_code": None,
        "confidence": float(data.get("confidence", 0.5)), "source": "ai",
    }


def extract_document(company, user, *, attachment):
    """Sends the attached image/PDF to Claude and creates a pending AiSuggestion with the
    extracted fields. Does not touch any real bill/invoice/ledger record."""
    accounts = list(Account.objects.filter(company=company, active=True, is_control=False, reconcilable=False)
                      .exclude(account_type="group"))
    # VAT only: InvoiceLineSerializer's plain `tax` field requires kind="vat" -- withholding/other
    # tax codes go in their own fields on the invoice line, which a human adds during review.
    taxes = list(Tax.objects.filter(company=company, active=True, scope="purchase", kind=Tax.Kind.VAT))
    account_lines = "\n".join(f"{a.code}\t{a.name}" for a in accounts)
    tax_lines = "\n".join(f"{x.code}\t{x.name}\t{x.rate}%" for x in taxes)

    attachment.file.open("rb")
    try:
        raw = attachment.file.read()
    finally:
        attachment.file.close()
    is_pdf = attachment.content_type == "application/pdf"
    # The Anthropic API takes a PDF as a "document" content block, not an "image" one.
    content_block = {"type": "document" if is_pdf else "image",
                     "source": {"type": "base64", "media_type": attachment.content_type,
                                "data": base64.b64encode(raw).decode()}}

    system = ("You extract structured data from a photo or scan of a vendor bill or receipt for "
              "an accounting system. Only choose account_code/tax_code values from the allowed "
              "lists given -- never invent one. If you can't read a field, omit it rather than "
              "guessing. Amounts are in the document's own currency as printed.")
    tools = [{
        "name": "extract_bill",
        "description": "Report the extracted fields of this vendor bill/receipt.",
        "input_schema": {
            "type": "object",
            "properties": {
                "vendor_name": {"type": "string"},
                "document_date": {"type": "string", "description": "YYYY-MM-DD"},
                "currency": {"type": "string", "description": "ISO 4217, e.g. EGP, USD"},
                "reference": {"type": "string", "description": "The bill/receipt number as printed"},
                "lines": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "description": {"type": "string"},
                            "quantity": {"type": "number"},
                            "unit_price": {"type": "number"},
                            "account_code": {"type": "string"},
                            "tax_code": {"type": "string"},
                        },
                        "required": ["description", "quantity", "unit_price"],
                    },
                },
            },
            "required": ["lines"],
        },
    }]
    messages = [{"role": "user", "content": [
        content_block,
        {"type": "text", "text": f"Allowed expense/AP accounts (code, name):\n{account_lines}\n\n"
                                 f"Allowed purchase tax codes (code, name, rate):\n{tax_lines or '(none)'}\n\n"
                                 "Extract this bill/receipt."},
    ]}]
    resp = call_claude("document_extraction", company, user, system=system, messages=messages,
                      tools=tools, tool_choice={"type": "tool", "name": "extract_bill"}, max_tokens=1500)
    block = next((b for b in resp.content if b.type == "tool_use"), None)
    data = block.input if block else {"lines": []}

    suggestion = AiSuggestion.objects.create(
        company=company, created_by=user, kind=AiSuggestion.Kind.DOCUMENT_EXTRACTION,
        suggested_data=data, source_attachment=attachment, status=AiSuggestion.Status.PENDING,
    )
    audit.record("ai_extract", suggestion, {"vendor": data.get("vendor_name"), "lines": len(data.get("lines", []))})
    return suggestion


def accept_suggestion(suggestion, user, *, edited_data=None):
    """The only place in this app that turns an AiSuggestion into a real record. Builds a
    standard draft-vendor-bill payload and saves it through the same InvoiceSerializer the
    normal "+ New bill" form uses, so every existing validation/posting rule still applies --
    the result is an ordinary draft bill, not a special AI-only kind of record."""
    from apps.billing.models import InvoiceType
    from apps.billing.serializers import InvoiceSerializer

    data = edited_data if edited_data is not None else suggestion.suggested_data
    if suggestion.kind != AiSuggestion.Kind.DOCUMENT_EXTRACTION:
        raise ValueError(f"Don't know how to accept a {suggestion.kind} suggestion.")

    # The AI only ever extracts a free-text vendor_name (never a Partner id) and may not read
    # the date reliably -- a reviewer must explicitly confirm/choose both before this can
    # become a real bill, same as every other required field a human edits in the review UI.
    partner_id = data.get("partner_id")
    if not partner_id:
        raise ValueError("Choose the vendor before accepting.")
    date = data.get("document_date") or data.get("date")
    if not date:
        raise ValueError("Enter a bill date before accepting.")

    accounts = {a.code: a.id for a in Account.objects.filter(company=suggestion.company)}
    taxes = {t.code: t.id for t in Tax.objects.filter(company=suggestion.company)}
    lines = []
    for ln in data.get("lines", []):
        account_id = accounts.get(ln.get("account_code"))
        if not account_id:
            raise ValueError(f"No such account code: {ln.get('account_code')!r}. Edit the line before accepting.")
        lines.append({
            "description": (ln.get("description") or "")[:255],
            "account": account_id,
            "quantity": ln.get("quantity") or 1,
            "unit_price": ln.get("unit_price") or 0,
            "tax": taxes.get(ln.get("tax_code")),
        })
    payload = {
        "move_type": InvoiceType.IN_INVOICE,
        "partner": partner_id,
        "date": date,
        "currency": data.get("currency") or suggestion.company.base_currency_id,
        "reference": (data.get("reference") or "")[:120],
        "lines": lines,
    }
    serializer = InvoiceSerializer(data=payload, context={"company": suggestion.company,
                                                           "allowed_types": (InvoiceType.IN_INVOICE,)})
    serializer.is_valid(raise_exception=True)
    invoice = serializer.save(company=suggestion.company, created_by=user)

    suggestion.status = AiSuggestion.Status.ACCEPTED
    suggestion.reviewed_by = user
    from django.utils import timezone
    suggestion.reviewed_at = timezone.now()
    suggestion.result_object_type = "billing.invoice"
    suggestion.result_object_id = invoice.pk
    suggestion.save(update_fields=["status", "reviewed_by", "reviewed_at", "result_object_type", "result_object_id"])
    audit.record("ai_accept", suggestion, {"result": f"billing.invoice:{invoice.pk}"})
    return invoice


QA_SYSTEM = (
    "You answer questions about this company's own real financial data by calling the report "
    "tools available to you -- never state a figure you haven't gotten from a tool call, and "
    "never guess or estimate one. If a tool call fails (a date, account code, or budget name you "
    "don't have), say so plainly and ask the user for a narrower or corrected question rather "
    "than making something up."
)

COMMENTARY_SYSTEM = (
    "You write a short, plain-English narrative explaining this company's real financial "
    "performance, suitable for a board report. Call the report tools available to you to get the "
    "real numbers first -- never state a figure you haven't gotten from a tool call -- then "
    "explain what moved and why, in a few short paragraphs."
)


def chat(company, user, *, thread, user_message, mode="qa"):
    """Runs the tool-use loop for one exchange in a chat thread: Claude may call any of
    apps.ai.tools.TOOLS, each scoped to `company` and gated on that data's own normal view
    permission (see apps.ai.tools's module docstring) -- never anything trusted from Claude's own
    tool-call arguments. Purely read-only end-to-end: nothing here ever writes a ledger/document
    record, so unlike AiSuggestion there is no review/accept step -- the answer is the feature.

    "commentary" mode (auto-drafted financial narrative) is the exact same loop and tool catalog
    as "qa", just with a different system prompt and AiUsageLog `feature` value -- there is
    nothing architecturally different between "answer a question" and "produce a narrative"."""
    AiChatMessage.objects.create(company=company, created_by=user, thread=thread,
                                 role=AiChatMessage.Role.USER, content=user_message)
    system = COMMENTARY_SYSTEM if mode == "commentary" else QA_SYSTEM
    feature = "ai_chat_commentary" if mode == "commentary" else "ai_chat"
    tool_specs = [spec for _, spec in ai_tools.TOOLS.values()]

    # Prior turns plus the user message just created above (already the latest by created_at) --
    # reconstructed as plain text per turn; only *this* turn's tool-use detail is persisted
    # (AiChatMessage.tool_calls), which keeps thread replay simple and robust across turns.
    messages = [{"role": "assistant" if m.role == AiChatMessage.Role.ASSISTANT else "user", "content": m.content}
                for m in thread.messages.order_by("created_at")]

    tool_log = []
    text = "I wasn't able to finish answering that within the allowed number of steps -- try a narrower question."
    for _ in range(MAX_TOOL_ROUNDS):
        resp = call_claude(feature, company, user, system=system, messages=messages, tools=tool_specs)
        tool_uses = [b for b in resp.content if b.type == "tool_use"]
        if not tool_uses:
            text = "".join(b.text for b in resp.content if b.type == "text")
            break
        messages.append({"role": "assistant", "content": [
            {"type": "text", "text": b.text} if b.type == "text" else
            {"type": "tool_use", "id": b.id, "name": b.name, "input": b.input}
            for b in resp.content
        ]})
        results = []
        for call in tool_uses:
            result, err = ai_tools.dispatch(call.name, call.input, company=company, user=user)
            tool_log.append({"tool": call.name, "input": call.input})
            results.append({"type": "tool_result", "tool_use_id": call.id,
                            "content": json.dumps(err or result, default=str), "is_error": bool(err)})
        messages.append({"role": "user", "content": results})

    msg = AiChatMessage.objects.create(company=company, created_by=user, thread=thread,
                                       role=AiChatMessage.Role.ASSISTANT, content=text, tool_calls=tool_log)
    thread.save(update_fields=["updated_at"])
    return msg
