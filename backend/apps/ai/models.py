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
