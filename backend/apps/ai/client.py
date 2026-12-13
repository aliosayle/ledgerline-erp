"""Thin wrapper around the Anthropic API. Every AI feature funnels its calls through
`call_claude()` so the company's opt-in gate and the usage log can never be skipped by a new
call site added later."""
import time

from anthropic import Anthropic
from django.conf import settings

from apps.core.exceptions import BusinessError
from apps.core.models import CompanyModule

from .models import AiUsageLog


class AiNotConfigured(BusinessError):
    def __init__(self, message="AI features are not available."):
        super().__init__(message, "ai_not_configured")


def ai_enabled(company) -> bool:
    return bool(settings.ANTHROPIC_API_KEY) and \
        CompanyModule.objects.filter(company=company, module_code="ai", enabled=True).exists()


def call_claude(feature, company, user, *, system, messages, tools=None, tool_choice=None, max_tokens=2048):
    """Returns the raw Anthropic Message. Raises AiNotConfigured if no API key is set or the
    company hasn't enabled the "ai" module. Always writes an AiUsageLog row -- including on
    failure -- before returning or re-raising."""
    if not settings.ANTHROPIC_API_KEY:
        raise AiNotConfigured("AI features are not configured on this server.")
    if not CompanyModule.objects.filter(company=company, module_code="ai", enabled=True).exists():
        raise AiNotConfigured("AI features are not enabled for this company.")

    client = Anthropic(api_key=settings.ANTHROPIC_API_KEY)
    log = AiUsageLog(company=company, created_by=user if getattr(user, "is_authenticated", False) else None,
                     feature=feature, model=settings.AI_MODEL)
    started = time.monotonic()
    try:
        kwargs = {"model": settings.AI_MODEL, "max_tokens": max_tokens, "system": system, "messages": messages}
        if tools:
            kwargs["tools"] = tools
        if tool_choice:
            kwargs["tool_choice"] = tool_choice
        resp = client.messages.create(**kwargs)
        log.input_tokens = resp.usage.input_tokens
        log.output_tokens = resp.usage.output_tokens
        log.success = True
        return resp
    except Exception as e:
        log.success = False
        log.error = str(e)[:4000]
        raise
    finally:
        log.latency_ms = int((time.monotonic() - started) * 1000)
        log.save()
