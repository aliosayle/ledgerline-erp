from rest_framework import serializers

from apps.core.serializers_base import CompanyScopedSerializer

from .models import AiSuggestion


class AiSuggestionSerializer(CompanyScopedSerializer):
    reviewed_by_name = serializers.CharField(source="reviewed_by.username", read_only=True, default=None)

    class Meta:
        model = AiSuggestion
        fields = ["id", "kind", "suggested_data", "source_attachment", "status", "reviewed_by",
                  "reviewed_by_name", "reviewed_at", "result_object_type", "result_object_id", "created_at"]
        read_only_fields = fields
