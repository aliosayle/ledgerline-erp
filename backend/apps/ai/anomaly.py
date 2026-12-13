"""Anomaly/fraud detection: plain statistics against a company's own transaction history, same
spirit as the free history-match in apps.ai.services._history_match. No API key is needed for any
of this -- `run()` below works completely without one. Claude is used only afterward, optionally,
to turn a raw flag's numbers into a one-sentence plain-English explanation for the reviewer; that
step degrades silently (see `_narrate`) if AI isn't configured or the call fails, and detection
itself never depends on it.

Each `detect_*` function returns an iterable of (anomaly_type, object_type, object_id, stats)
tuples. `run()` dedups against AiSuggestion rows already created for the same (object_type,
object_id, anomaly_type) regardless of status, so a dismissed flag is never re-raised, and creates
one AiSuggestion(kind=ANOMALY_FLAG) per new flag -- feeding the same AI Review queue as document
extraction (see apps.ai.views.AiSuggestionViewSet)."""
import json
import statistics
from datetime import timedelta
from decimal import Decimal

from apps.approvals.models import ApprovalRule, DocumentType
from apps.billing.models import DocState, Invoice, InvoiceType, Payment
from apps.partners.models import Partner

from .client import AiNotConfigured, call_claude
from .models import AiSuggestion

SCAN_WINDOW_DAYS = 7
MIN_HISTORY_POINTS = 5
OUTLIER_STDEV_MULTIPLE = 3
NEAR_THRESHOLD_PCT = 5  # within this % below an approval rule's min_amount counts as "suspiciously close"
DUPLICATE_WINDOW_DAYS = 3
NEW_VENDOR_FAST_PAYMENT_DAYS = 3


def detect_amount_outliers(company, today):
    window_start = today - timedelta(days=SCAN_WINDOW_DAYS)
    recent = (Invoice.objects.filter(company=company, move_type=InvoiceType.IN_INVOICE, state=DocState.POSTED,
                                     date__gte=window_start, date__lte=today)
              .select_related("partner"))
    for inv in recent:
        history = list(Invoice.objects.filter(company=company, move_type=InvoiceType.IN_INVOICE,
                                               state=DocState.POSTED, partner=inv.partner, date__lt=window_start)
                        .values_list("amount_total_base", flat=True))
        if len(history) < MIN_HISTORY_POINTS:
            continue
        mean = statistics.mean(history)
        stdev = statistics.stdev(history)
        if stdev <= 0:
            continue
        amount = inv.amount_total_base
        if abs(amount - mean) > OUTLIER_STDEV_MULTIPLE * stdev:
            yield ("amount_outlier", "billing.invoice", inv.pk, {
                "vendor": inv.partner.name, "amount": str(amount), "vendor_average": str(round(mean, 2)),
                "vendor_history_count": len(history),
            })


def detect_duplicate_invoices(company, today):
    window_start = today - timedelta(days=SCAN_WINDOW_DAYS)
    recent = (Invoice.objects.filter(company=company, move_type=InvoiceType.IN_INVOICE, state=DocState.POSTED,
                                     date__gte=window_start, date__lte=today)
              .select_related("partner").order_by("partner_id", "date"))
    for inv in recent:
        dupe = (Invoice.objects.filter(company=company, move_type=InvoiceType.IN_INVOICE, state=DocState.POSTED,
                                       partner=inv.partner, amount_total=inv.amount_total,
                                       date__gte=inv.date - timedelta(days=DUPLICATE_WINDOW_DAYS),
                                       date__lte=inv.date + timedelta(days=DUPLICATE_WINDOW_DAYS))
                .exclude(pk=inv.pk).first())
        if dupe:
            yield ("duplicate_invoice", "billing.invoice", inv.pk, {
                "vendor": inv.partner.name, "amount": str(inv.amount_total),
                "other_invoice_id": dupe.pk, "other_invoice_number": dupe.number, "days_apart": abs((inv.date - dupe.date).days),
            })


def detect_near_threshold(company, today):
    window_start = today - timedelta(days=SCAN_WINDOW_DAYS)
    rules = list(ApprovalRule.objects.filter(company=company, document_type=DocumentType.VENDOR_BILL, active=True)
                 .order_by("min_amount"))
    if not rules:
        return
    recent = (Invoice.objects.filter(company=company, move_type=InvoiceType.IN_INVOICE, state=DocState.POSTED,
                                     date__gte=window_start, date__lte=today)
              .select_related("partner"))
    for inv in recent:
        amount = inv.amount_total_base
        for rule in rules:
            lower = rule.min_amount * (1 - Decimal(NEAR_THRESHOLD_PCT) / 100)
            if lower <= amount < rule.min_amount:
                yield ("near_approval_threshold", "billing.invoice", inv.pk, {
                    "vendor": inv.partner.name, "amount": str(amount), "threshold": str(rule.min_amount),
                    "rule": rule.name,
                })
                break


def detect_weekend_postings(company, today):
    window_start = today - timedelta(days=SCAN_WINDOW_DAYS)
    recent = (Invoice.objects.filter(company=company, move_type=InvoiceType.IN_INVOICE, state=DocState.POSTED,
                                     date__gte=window_start, date__lte=today)
              .select_related("partner"))
    for inv in recent:
        if inv.date.weekday() >= 5:
            yield ("weekend_posting", "billing.invoice", inv.pk, {
                "vendor": inv.partner.name, "amount": str(inv.amount_total_base), "date": inv.date.isoformat(),
                "weekday": inv.date.strftime("%A"),
            })


def detect_fast_new_vendor_payment(company, today):
    window_start = today - timedelta(days=SCAN_WINDOW_DAYS)
    recent_payments = (Payment.objects.filter(company=company, direction=Payment.Direction.OUTBOUND,
                                              state=DocState.POSTED, date__gte=window_start, date__lte=today)
                       .select_related("partner"))
    for pay in recent_payments:
        vendor = pay.partner
        if not vendor.is_vendor or not vendor.created_at:
            continue
        age_days = (pay.date - vendor.created_at.date()).days
        if 0 <= age_days <= NEW_VENDOR_FAST_PAYMENT_DAYS:
            yield ("fast_new_vendor_payment", "billing.payment", pay.pk, {
                "vendor": vendor.name, "amount": str(pay.amount), "vendor_age_days": age_days,
            })


NARRATIVE_SYSTEM = ("You explain, in one plain-English sentence, why a transaction was flagged by an "
                    "automated anomaly check -- for a human reviewer who will decide whether to "
                    "escalate or dismiss it. State only what the given numbers show; don't speculate "
                    "about intent or wrongdoing.")


def _narrate(company, anomaly_type, stats):
    """Optional, additive-only -- see module docstring. Never raises outward: detection must never
    fail because narration did."""
    try:
        resp = call_claude("anomaly_narrative", company, None, system=NARRATIVE_SYSTEM,
                           messages=[{"role": "user", "content": json.dumps({"type": anomaly_type, **stats})}],
                           max_tokens=150)
    except AiNotConfigured:
        return None
    except Exception:
        return None
    text = "".join(b.text for b in resp.content if b.type == "text")
    return text or None


def run(company, today):
    """Runs every detector for `company` and creates one AiSuggestion per new flag. Returns the
    count created. Safe to run as often as desired (e.g. hourly, alongside the existing scheduler
    loop) -- already-flagged (object_type, object_id, anomaly_type) combinations are skipped
    regardless of their current review status."""
    created = 0
    detectors = (detect_amount_outliers, detect_duplicate_invoices, detect_near_threshold,
                detect_weekend_postings, detect_fast_new_vendor_payment)
    for detector in detectors:
        for anomaly_type, object_type, object_id, stats in detector(company, today):
            exists = AiSuggestion.objects.filter(
                company=company, kind=AiSuggestion.Kind.ANOMALY_FLAG,
                suggested_data__object_type=object_type, suggested_data__object_id=object_id,
                suggested_data__anomaly_type=anomaly_type,
            ).exists()
            if exists:
                continue
            data = {"anomaly_type": anomaly_type, "object_type": object_type, "object_id": object_id, "stats": stats}
            data["narrative"] = _narrate(company, anomaly_type, stats)
            AiSuggestion.objects.create(company=company, kind=AiSuggestion.Kind.ANOMALY_FLAG, suggested_data=data)
            created += 1
    return created
