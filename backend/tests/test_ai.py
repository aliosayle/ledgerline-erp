"""AI features (apps.ai): the company opt-in gate, the AiNotConfigured failure modes, the
coding-suggestion history-vs-AI split, and -- most importantly -- that accept_suggestion is the
only code path anywhere in this app that turns an AI output into a real record. Every test here
mocks the Claude call; none of them ever hit the real Anthropic API."""
from datetime import date

import pytest
from django.core.files.base import ContentFile
from django.core.files.uploadedfile import SimpleUploadedFile
from rest_framework.test import APIClient

from apps.ai import services
from apps.ai.client import AiNotConfigured, call_claude
from apps.ai.models import AiSuggestion, AiUsageLog
from apps.billing.models import Invoice
from apps.core.models import Attachment, CompanyModule
from apps.ledger import services as gl

from .conftest import D

# A 1x1 PNG, just enough to pass the attachment signature check.
TINY_PNG = (b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00"
           b"\x1f\x15\xc4\x89\x00\x00\x00\nIDATx\x9cc\x00\x01\x00\x00\x05\x00\x01\r\n-\xb4\x00\x00\x00\x00IEND\xaeB`\x82")


def client(env, user):
    c = APIClient()
    c.force_authenticate(user)
    c.credentials(HTTP_X_COMPANY=str(env.c.pk))
    return c


def enable_ai(env):
    CompanyModule.objects.update_or_create(company=env.c, module_code="ai", defaults={"enabled": True})


class FakeMessages:
    def __init__(self, responder):
        self.responder = responder

    def create(self, **kwargs):
        return self.responder(kwargs)


class FakeAnthropic:
    """Stands in for anthropic.Anthropic -- monkeypatched onto apps.ai.client.Anthropic so no
    test ever reaches the real API."""
    last_responder = None

    def __init__(self, **kwargs):
        self.messages = FakeMessages(FakeAnthropic.last_responder)


class Usage:
    def __init__(self, i=10, o=5):
        self.input_tokens, self.output_tokens = i, o


class Block:
    def __init__(self, type, input=None):
        self.type, self.input = type, input


class Resp:
    def __init__(self, content, usage=None):
        self.content, self.usage = content, usage or Usage()


def mock_claude(monkeypatch, responder):
    FakeAnthropic.last_responder = responder
    monkeypatch.setattr("apps.ai.client.Anthropic", FakeAnthropic)


# --- call_claude: the company opt-in gate -----------------------------------------------------

def test_call_claude_refuses_when_no_api_key_configured(env, settings):
    settings.ANTHROPIC_API_KEY = ""
    enable_ai(env)
    with pytest.raises(AiNotConfigured):
        call_claude("test", env.c, env.accountant, system="x", messages=[{"role": "user", "content": "hi"}])
    assert not AiUsageLog.objects.exists()


def test_call_claude_refuses_when_company_has_not_enabled_the_module(env, settings):
    settings.ANTHROPIC_API_KEY = "sk-test"
    # ai module is off by default (see apps.core.modules.MODULE_REGISTRY) -- never enabled here.
    with pytest.raises(AiNotConfigured):
        call_claude("test", env.c, env.accountant, system="x", messages=[{"role": "user", "content": "hi"}])
    assert not AiUsageLog.objects.exists()


def test_call_claude_logs_usage_on_success(env, settings, monkeypatch):
    settings.ANTHROPIC_API_KEY = "sk-test"
    enable_ai(env)
    mock_claude(monkeypatch, lambda kwargs: Resp([Block("text", None)], Usage(42, 7)))
    call_claude("my_feature", env.c, env.accountant, system="x", messages=[{"role": "user", "content": "hi"}])
    log = AiUsageLog.objects.get()
    assert log.success and log.feature == "my_feature" and log.input_tokens == 42 and log.output_tokens == 7


def test_call_claude_logs_usage_on_api_failure(env, settings, monkeypatch):
    settings.ANTHROPIC_API_KEY = "sk-test"
    enable_ai(env)

    def boom(kwargs):
        raise RuntimeError("upstream exploded")
    mock_claude(monkeypatch, boom)
    with pytest.raises(RuntimeError):
        call_claude("my_feature", env.c, env.accountant, system="x", messages=[{"role": "user", "content": "hi"}])
    log = AiUsageLog.objects.get()
    assert not log.success and "upstream exploded" in log.error


# --- suggest_coding: history first, AI only as a fallback -------------------------------------

def test_suggest_coding_answers_from_history_without_calling_the_api(env, settings):
    # No ANTHROPIC_API_KEY, no "ai" module enabled -- a history match must still work, since it
    # never calls call_claude at all.
    settings.ANTHROPIC_API_KEY = ""
    entry = gl.create_entry(env.c, env.J["GEN"], env.d(3, 1), [
        gl.LineSpec(account=env.A["520201"], debit=D(100), partner=env.vendor, description="Office rent"),
        gl.LineSpec(account=env.A["110110"], credit=D(100)),
    ], user=env.accountant)
    gl.post_entry(entry, env.accountant)

    result = services.suggest_coding(env.c, env.accountant, description="Office rent", partner_id=env.vendor.pk)
    assert result["source"] == "history"
    assert result["account_code"] == "520201"
    assert not AiUsageLog.objects.exists()


def test_suggest_coding_falls_back_to_ai_when_no_history_match(env, settings, monkeypatch):
    settings.ANTHROPIC_API_KEY = "sk-test"
    enable_ai(env)
    mock_claude(monkeypatch, lambda kwargs: Resp([Block("tool_use", {"account_code": "520201", "confidence": 0.8})]))

    result = services.suggest_coding(env.c, env.accountant, description="Something never seen before")
    assert result["source"] == "ai"
    assert result["account_code"] == "520201"
    assert AiUsageLog.objects.get().feature == "coding_suggestion"


def test_suggest_coding_ignores_an_account_code_the_ai_invented(env, settings, monkeypatch):
    settings.ANTHROPIC_API_KEY = "sk-test"
    enable_ai(env)
    mock_claude(monkeypatch, lambda kwargs: Resp([Block("tool_use", {"account_code": "NOT-A-REAL-CODE", "confidence": 0.9})]))
    assert services.suggest_coding(env.c, env.accountant, description="Something never seen before") is None


# --- document extraction: always ends in a pending suggestion, never a real bill --------------

def make_attachment(env):
    return Attachment.objects.create(
        company=env.c, object_type="ai.aisuggestion", object_id=0, file=ContentFile(TINY_PNG, name="bill.png"),
        original_name="bill.png", size=len(TINY_PNG), sha256="x" * 64, content_type="image/png",
        uploaded_by=env.accountant,
    )


def test_extract_document_creates_a_pending_suggestion_never_a_real_bill(env, settings, monkeypatch):
    settings.ANTHROPIC_API_KEY = "sk-test"
    enable_ai(env)
    mock_claude(monkeypatch, lambda kwargs: Resp([Block("tool_use", {
        "vendor_name": "Acme Supplies", "document_date": "2026-03-01", "currency": "USD",
        "lines": [{"description": "Paper", "quantity": 2, "unit_price": 50, "account_code": "520201"}],
    })]))
    attachment = make_attachment(env)

    suggestion = services.extract_document(env.c, env.accountant, attachment=attachment)
    assert suggestion.status == AiSuggestion.Status.PENDING
    assert suggestion.suggested_data["vendor_name"] == "Acme Supplies"
    assert Invoice.objects.count() == 0  # nothing real exists yet


def test_accept_is_the_only_path_that_creates_the_real_bill(env):
    suggestion = AiSuggestion.objects.create(
        company=env.c, created_by=env.accountant, kind=AiSuggestion.Kind.DOCUMENT_EXTRACTION,
        status=AiSuggestion.Status.PENDING,
        suggested_data={"vendor_name": "Acme Supplies",
                        "lines": [{"description": "Paper", "quantity": 2, "unit_price": 50,
                                  "account_code": "520201", "tax_code": env.vat0_s.code}]},
    )
    invoice = services.accept_suggestion(suggestion, env.accountant, edited_data={
        **suggestion.suggested_data, "partner_id": env.vendor.pk, "document_date": str(date(2026, 3, 1)),
    })
    suggestion.refresh_from_db()
    assert invoice.state == "draft" and invoice.move_type == "in_invoice"
    assert invoice.lines.count() == 1
    assert suggestion.status == AiSuggestion.Status.ACCEPTED
    assert suggestion.reviewed_by_id == env.accountant.pk
    assert suggestion.result_object_type == "billing.invoice" and suggestion.result_object_id == invoice.pk


def test_accept_requires_a_vendor_to_be_chosen(env):
    suggestion = AiSuggestion.objects.create(
        company=env.c, created_by=env.accountant, kind=AiSuggestion.Kind.DOCUMENT_EXTRACTION,
        status=AiSuggestion.Status.PENDING, suggested_data={"lines": []},
    )
    with pytest.raises(ValueError):
        services.accept_suggestion(suggestion, env.accountant, edited_data={"lines": [], "document_date": "2026-03-01"})
    assert Invoice.objects.count() == 0


def test_cannot_accept_a_suggestion_twice(env):
    enable_ai(env)
    suggestion = AiSuggestion.objects.create(
        company=env.c, created_by=env.accountant, kind=AiSuggestion.Kind.DOCUMENT_EXTRACTION,
        status=AiSuggestion.Status.ACCEPTED,
    )
    r = client(env, env.accountant).post(f"/api/ai-suggestions/{suggestion.pk}/accept/", {}, format="json")
    assert r.status_code == 422 and r.json()["error"] == "not_pending"


def test_reject_marks_rejected_and_creates_nothing(env):
    enable_ai(env)
    suggestion = AiSuggestion.objects.create(
        company=env.c, created_by=env.accountant, kind=AiSuggestion.Kind.DOCUMENT_EXTRACTION,
        status=AiSuggestion.Status.PENDING, suggested_data={"lines": []},
    )
    r = client(env, env.accountant).post(f"/api/ai-suggestions/{suggestion.pk}/reject/")
    assert r.status_code == 200
    suggestion.refresh_from_db()
    assert suggestion.status == AiSuggestion.Status.REJECTED
    assert Invoice.objects.count() == 0


# --- endpoints: module gate and the view/use/review permission split --------------------------

def test_suggest_coding_endpoint_degrades_to_no_suggestion_when_ai_not_enabled(env):
    # ai module is off by default, and there's no matching history either -- this must NOT be a
    # hard error (unlike extract-document, coding suggestions have a real local fallback and a
    # missing one is just "nothing to suggest"), so the user's typing is never interrupted.
    r = client(env, env.accountant).post("/api/ai/suggest-coding/", {"description": "never seen this before"}, format="json")
    assert r.status_code == 200
    assert r.json() == {}


def test_suggest_coding_endpoint_requires_ai_suggestion_use_permission(env, settings):
    settings.ANTHROPIC_API_KEY = "sk-test"
    enable_ai(env)
    # Accounting Clerk holds every .view permission but not ai.suggestion.use/.review.
    r = client(env, env.clerk).post("/api/ai/suggest-coding/", {"description": "x"}, format="json")
    assert r.status_code == 403


def test_ai_suggestions_list_requires_only_view_not_use_or_review(env):
    enable_ai(env)
    AiSuggestion.objects.create(company=env.c, created_by=env.accountant,
                                kind=AiSuggestion.Kind.DOCUMENT_EXTRACTION, suggested_data={})
    # Clerk has ai.suggestion.view (bundled into VIEW_ALL) but not .use/.review.
    r = client(env, env.clerk).get("/api/ai-suggestions/")
    assert r.status_code == 200
    assert r.json()["count"] == 1


def test_ai_suggestions_accept_requires_review_not_just_view(env):
    enable_ai(env)
    suggestion = AiSuggestion.objects.create(company=env.c, created_by=env.accountant,
                                             kind=AiSuggestion.Kind.DOCUMENT_EXTRACTION,
                                             status=AiSuggestion.Status.PENDING, suggested_data={"lines": []})
    r = client(env, env.clerk).post(f"/api/ai-suggestions/{suggestion.pk}/accept/", {}, format="json")
    assert r.status_code == 403


def test_extract_document_endpoint_links_the_upload_so_it_can_be_previewed(env, settings, monkeypatch):
    # The AI Review screen previews the source upload via the generic /attachments/{id}/download/
    # endpoint (apps.core.attachments), not a bespoke route -- this needs object_id updated from
    # the 0 placeholder to the real suggestion's pk, and "ai.aisuggestion" registered in that
    # endpoint's TYPES map (apps.core.attachments.TYPES), or the download 400s.
    settings.ANTHROPIC_API_KEY = "sk-test"
    enable_ai(env)
    mock_claude(monkeypatch, lambda kwargs: Resp([Block("tool_use", {
        "vendor_name": "Acme Supplies", "lines": [],
    })]))
    upload = SimpleUploadedFile("bill.png", TINY_PNG, content_type="image/png")
    r = client(env, env.accountant).post("/api/ai/extract-document/", {"file": upload}, format="multipart")
    assert r.status_code == 201
    suggestion_id = r.json()["id"]
    attachment = Attachment.objects.get(object_type="ai.aisuggestion")
    assert attachment.object_id == suggestion_id

    dl = client(env, env.accountant).get(f"/api/attachments/{attachment.pk}/download/")
    assert dl.status_code == 200

    # Clerk only has ai.suggestion.view (via VIEW_ALL), which is also enough -- previewing a
    # pending suggestion is read-only, same tier as listing it.
    dl2 = client(env, env.clerk).get(f"/api/attachments/{attachment.pk}/download/")
    assert dl2.status_code == 200
