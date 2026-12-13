"""Scheduled job (hourly, alongside run_recurring/send_ceo_digest -- see docker-compose.yml's
scheduler service): python manage.py detect_anomalies

Runs for every active company regardless of whether it has opted in to the "ai" CompanyModule --
the detectors themselves never call call_claude, only the optional narrative sentence does (see
apps.ai.anomaly._narrate), and that already degrades gracefully on its own."""
from django.core.management.base import BaseCommand
from django.utils import timezone

from apps.ai.anomaly import run
from apps.core.models import Company


class Command(BaseCommand):
    def handle(self, *a, **o):
        today = timezone.localdate()
        for c in Company.objects.filter(active=True):
            n = run(c, today)
            if n:
                self.stdout.write(f"{c.code}: {n} anomaly flag(s) created")
