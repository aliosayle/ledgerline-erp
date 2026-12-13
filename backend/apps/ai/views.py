import hashlib
import mimetypes

from django.conf import settings
from django.utils import timezone
from rest_framework import serializers
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.parsers import MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core import audit
from apps.core.api import CompanyViewSet
from apps.core.attachments import SIGNATURES
from apps.core.exceptions import BusinessError
from apps.core.models import Attachment
from apps.iam.access import ErpPermission, resolve_company

from . import services
from .models import AiSuggestion
from .serializers import AiSuggestionSerializer


class AiSuggestionViewSet(CompanyViewSet):
    """Pending AI suggestions awaiting human review. `accept` is the only endpoint anywhere in
    this app that creates a real ledger/document record from an AI output -- see
    apps.ai.services.accept_suggestion."""
    serializer_class = AiSuggestionSerializer
    queryset = AiSuggestion.objects.all()
    module_code = "ai"
    http_method_names = ["get", "post", "head", "options"]
    filterset_fields = {"status": ["exact"], "kind": ["exact"]}
    perms = {"list": "ai.suggestion.view", "retrieve": "ai.suggestion.view",
            "accept": "ai.suggestion.review", "reject": "ai.suggestion.review"}

    @action(detail=True, methods=["post"])
    def accept(self, request, pk=None):
        suggestion = self.get_object()
        if suggestion.status != AiSuggestion.Status.PENDING:
            raise BusinessError(f"This suggestion is already {suggestion.status}.", "not_pending")
        try:
            invoice = services.accept_suggestion(suggestion, request.user, edited_data=request.data.get("data"))
        except ValueError as e:
            raise ValidationError({"data": str(e)})
        from apps.billing.serializers import InvoiceSerializer
        return Response({"suggestion": self.get_serializer(suggestion).data,
                         "invoice": InvoiceSerializer(invoice).data})

    @action(detail=True, methods=["post"])
    def reject(self, request, pk=None):
        suggestion = self.get_object()
        if suggestion.status != AiSuggestion.Status.PENDING:
            raise BusinessError(f"This suggestion is already {suggestion.status}.", "not_pending")
        suggestion.status = AiSuggestion.Status.REJECTED
        suggestion.reviewed_by = request.user
        suggestion.reviewed_at = timezone.now()
        suggestion.save(update_fields=["status", "reviewed_by", "reviewed_at"])
        audit.record("ai_reject", suggestion)
        return Response(self.get_serializer(suggestion).data)


class SuggestCodingSerializer(serializers.Serializer):
    description = serializers.CharField(allow_blank=True, required=False, default="")
    amount = serializers.DecimalField(max_digits=20, decimal_places=4, required=False, allow_null=True)
    partner_id = serializers.IntegerField(required=False, allow_null=True)


class SuggestCodingView(APIView):
    """Fills form fields on a line the caller is still editing. Never writes anything -- saving
    the line (through the page's own existing Save/Post action) is the human approval.

    Deliberately has no module_code gate: a match against the company's own posting history
    (apps.ai.services._history_match) sends no data anywhere and works whether or not the
    company has opted in to the "ai" module. Only the AI-fallback path inside
    apps.ai.services.suggest_coding touches call_claude, and that path degrades to "no
    suggestion" rather than erroring when AI isn't configured/enabled -- see its docstring."""
    permission_classes = [ErpPermission]
    perms = {"*": "ai.suggestion.use"}

    def post(self, request):
        s = SuggestCodingSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        company = resolve_company(request)
        result = services.suggest_coding(company, request.user, description=s.validated_data.get("description", ""),
                                         amount=s.validated_data.get("amount"),
                                         partner_id=s.validated_data.get("partner_id"))
        return Response(result or {})


class ExtractDocumentView(APIView):
    """Accepts a receipt/bill upload, stores it as an Attachment, and creates a pending
    AiSuggestion for review -- see apps.ai.services.extract_document. Never creates a real
    bill/ledger record itself."""
    permission_classes = [ErpPermission]
    perms = {"*": "ai.suggestion.use"}
    module_code = "ai"
    parser_classes = [MultiPartParser]

    def post(self, request):
        f = request.FILES.get("file")
        if not f:
            raise ValidationError({"file": "Choose a file."})
        if f.size > settings.ERP_MAX_UPLOAD_MB * 1024 * 1024:
            raise ValidationError({"file": f"Maximum size is {settings.ERP_MAX_UPLOAD_MB} MB."})
        ext = f.name.rsplit(".", 1)[-1].lower() if "." in f.name else ""
        allowed = {k: v for k, v in SIGNATURES.items() if k in ("pdf", "png", "jpg", "jpeg")}
        if ext not in allowed:
            raise ValidationError({"file": f"Allowed types: {', '.join(allowed)}."})
        head = f.read(8)
        f.seek(0)
        if not any(head.startswith(sig) for sig in allowed[ext]):
            raise ValidationError({"file": "File content does not match its extension."})
        h = hashlib.sha256()
        for chunk in f.chunks():
            h.update(chunk)
        f.seek(0)

        company = resolve_company(request)
        attachment = Attachment.objects.create(
            company=company, object_type="ai.aisuggestion", object_id=0, file=f, original_name=f.name[:255],
            size=f.size, sha256=h.hexdigest(), content_type=mimetypes.guess_type(f.name)[0] or "application/octet-stream",
            uploaded_by=request.user,
        )
        suggestion = services.extract_document(company, request.user, attachment=attachment)
        attachment.object_id = suggestion.pk
        attachment.save(update_fields=["object_id"])
        from .serializers import AiSuggestionSerializer as Ser
        return Response(Ser(suggestion).data, status=201)
