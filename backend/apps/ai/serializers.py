from rest_framework import serializers

from apps.core.serializers_base import CompanyScopedSerializer

from .models import AiChatMessage, AiChatThread, AiSuggestion


class AiSuggestionSerializer(CompanyScopedSerializer):
    reviewed_by_name = serializers.CharField(source="reviewed_by.username", read_only=True, default=None)

    class Meta:
        model = AiSuggestion
        fields = ["id", "kind", "suggested_data", "source_attachment", "status", "reviewed_by",
                  "reviewed_by_name", "reviewed_at", "result_object_type", "result_object_id", "created_at"]
        read_only_fields = fields


class AiChatMessageSerializer(CompanyScopedSerializer):
    class Meta:
        model = AiChatMessage
        fields = ["id", "role", "content", "tool_calls", "created_at"]
        read_only_fields = fields


class AiChatThreadSerializer(CompanyScopedSerializer):
    messages = AiChatMessageSerializer(many=True, read_only=True)

    class Meta:
        model = AiChatThread
        fields = ["id", "title", "mode", "messages", "created_at", "updated_at"]
        read_only_fields = fields
