from django.conf import settings
from django.db import models

from apps.core.models import Attachment, CompanyScoped


class AiSuggestion(CompanyScoped):
    """A pending AI-generated proposal awaiting human review.

    This is never itself a real ledger/document record. `apps.ai.views.AiSuggestionViewSet.accept`
    is the only code path allowed to turn one into one -- see that view's docstring. Everywhere
    else in this app, an AI output either stays ephemeral (the coding-suggestion endpoint, which
    only fills form fields the user still has to save themselves) or lands here as `pending`.
    """

    class Kind(models.TextChoices):
        DOCUMENT_EXTRACTION = "document_extraction", "Document extraction (bill/receipt)"
        ANOMALY_FLAG = "anomaly_flag", "Anomaly flag"

    class Status(models.TextChoices):
        PENDING = "pending", "Pending review"
        ACCEPTED = "accepted", "Accepted"
        REJECTED = "rejected", "Rejected"

    kind = models.CharField(max_length=30, choices=Kind.choices)
    suggested_data = models.JSONField(default=dict)
    source_attachment = models.ForeignKey(Attachment, null=True, blank=True, on_delete=models.PROTECT,
                                          related_name="+")
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING, db_index=True)
    reviewed_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT,
                                    related_name="+")
    reviewed_at = models.DateTimeField(null=True, blank=True)
    # Set only by accept(), pointing at the real record it created.
    result_object_type = models.CharField(max_length=60, blank=True)
    result_object_id = models.BigIntegerField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]


class AiChatThread(CompanyScoped):
    """One conversation with the financial Q&A / commentary chat (apps.ai.chat). A personal
    working conversation -- only `created_by` can see or continue it (see
    AiChatThreadViewSet.get_queryset) -- though every exchange is still visible company-wide via
    the audit log for oversight, same as any other user action."""

    class Mode(models.TextChoices):
        QA = "qa", "Q&A"
        COMMENTARY = "commentary", "Commentary"

    title = models.CharField(max_length=140, blank=True)
    mode = models.CharField(max_length=12, choices=Mode.choices, default=Mode.QA)

    class Meta:
        ordering = ["-updated_at"]


class AiChatMessage(CompanyScoped):
    class Role(models.TextChoices):
        USER = "user", "User"
        ASSISTANT = "assistant", "Assistant"

    thread = models.ForeignKey(AiChatThread, on_delete=models.CASCADE, related_name="messages")
    role = models.CharField(max_length=10, choices=Role.choices)
    content = models.TextField()
    # Assistant messages only: which report tools were called and with what (sanitized) input,
    # for audit -- e.g. [{"tool": "trial_balance", "input": {...}}]. Never includes the raw
    # tool_result payload (that's the report data itself, already visible wherever the report
    # screen that reuses the same function shows it) -- just what was *asked for*.
    tool_calls = models.JSONField(default=list, blank=True)

    class Meta:
        ordering = ["created_at"]


class AiUsageLog(CompanyScoped):
    """One row per Claude API call, for cost/usage visibility. Separate from AiSuggestion so a
    call that fails -- or a coding-suggestion request answered from the company's own history,
    with no API call at all -- still shows up here, or correctly doesn't."""
    feature = models.CharField(max_length=40)
    model = models.CharField(max_length=60)
    input_tokens = models.PositiveIntegerField(default=0)
    output_tokens = models.PositiveIntegerField(default=0)
    latency_ms = models.PositiveIntegerField(default=0)
    success = models.BooleanField(default=True)
    error = models.TextField(blank=True)

    class Meta:
        ordering = ["-created_at"]
