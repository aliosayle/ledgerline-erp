import hashlib
import mimetypes

from django.conf import settings
from django.shortcuts import get_object_or_404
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
from .models import AiChatThread, AiSuggestion
from .serializers import AiChatThreadSerializer, AiSuggestionSerializer


class AiSuggestionViewSet(CompanyViewSet):
    """Pending AI suggestions awaiting human review. `accept` is the only endpoint anywhere in
    this app that creates a real ledger/document record from an AI output -- see
    apps.ai.services.accept_suggestion."""
    serializer_class = AiSuggestionSerializer
    queryset = AiSuggestion.objects.all()
    # Deliberately no module_code gate here (unlike ExtractDocumentView/AiChatThreadViewSet,
    # which actually call Claude): apps.ai.anomaly.run() creates anomaly-flag suggestions for
    # every active company regardless of the "ai" module, so reviewing/escalating/dismissing one
    # must work the same way -- these actions never call Claude themselves, so there is nothing
    # here for the module opt-in to gate.
    http_method_names = ["get", "post", "head", "options"]
    filterset_fields = {"status": ["exact"], "kind": ["exact"]}
    perms = {"list": "ai.suggestion.view", "retrieve": "ai.suggestion.view",
            "accept": "ai.suggestion.review", "reject": "ai.suggestion.review",
            "escalate": "ai.suggestion.review"}

    @action(detail=True, methods=["post"])
    def accept(self, request, pk=None):
        suggestion = self.get_object()
        if suggestion.status != AiSuggestion.Status.PENDING:
            raise BusinessError(f"This suggestion is already {suggestion.status}.", "not_pending")
        # accept_suggestion raises ValueError for any kind other than document_extraction (see its
        # docstring) -- this is also the anomaly-flag guard: an anomaly flag is escalated or
        # dismissed (below/reject), never "accepted into the books", since it already points at a
        # real transaction rather than proposing a new one.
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

    @action(detail=True, methods=["post"])
    def escalate(self, request, pk=None):
        """Anomaly-flag-only: marks the flag as a confirmed real issue needing follow-up. Unlike
        accept(), this never creates a record -- the real record an anomaly flag points at
        (suggested_data.object_type/object_id) already exists; escalating just changes who's
        responsible for chasing it. ACCEPTED here means "confirmed", not "became a ledger
        record" -- see AiSuggestion.Kind.ANOMALY_FLAG."""
        suggestion = self.get_object()
        if suggestion.kind != AiSuggestion.Kind.ANOMALY_FLAG:
            raise BusinessError("escalate is only for anomaly flags; use accept for document extraction.",
                                "wrong_kind")
        if suggestion.status != AiSuggestion.Status.PENDING:
            raise BusinessError(f"This suggestion is already {suggestion.status}.", "not_pending")
        suggestion.status = AiSuggestion.Status.ACCEPTED
        suggestion.reviewed_by = request.user
        suggestion.reviewed_at = timezone.now()
        suggestion.save(update_fields=["status", "reviewed_by", "reviewed_at"])
        audit.record("ai_escalate", suggestion)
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


class SendChatSerializer(serializers.Serializer):
    thread_id = serializers.IntegerField(required=False, allow_null=True)
    message = serializers.CharField(allow_blank=False)
    mode = serializers.ChoiceField(choices=["qa", "commentary"], default="qa")


class AiChatThreadViewSet(CompanyViewSet):
    """Financial Q&A / commentary chat threads -- see apps.ai.services.chat. Purely read-only:
    nothing a thread's messages say ever writes a ledger/document record, so there is no
    review/accept step here, unlike AiSuggestionViewSet above."""
    serializer_class = AiChatThreadSerializer
    queryset = AiChatThread.objects.prefetch_related("messages")
    module_code = "ai"
    http_method_names = ["get", "post", "head", "options"]
    perms = {"list": "ai.chat.use", "retrieve": "ai.chat.use", "send": "ai.chat.use"}

    def get_queryset(self):
        # A chat thread is a personal working conversation (see AiChatThread's docstring) -- not
        # shared across users in the same company, unlike AiSuggestion's review queue.
        return super().get_queryset().filter(created_by=self.request.user)

    @action(detail=False, methods=["post"])
    def send(self, request):
        s = SendChatSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        company = resolve_company(request)
        thread_id = s.validated_data.get("thread_id")
        if thread_id:
            thread = get_object_or_404(self.get_queryset(), pk=thread_id)
        else:
            thread = AiChatThread.objects.create(company=company, created_by=request.user,
                                                 mode=s.validated_data["mode"],
                                                 title=s.validated_data["message"][:140])
        services.chat(company, request.user, thread=thread, user_message=s.validated_data["message"],
                      mode=s.validated_data["mode"])
        return Response(self.get_serializer(thread).data)
