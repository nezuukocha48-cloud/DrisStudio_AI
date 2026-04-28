from __future__ import annotations

from app.providers.custom import CustomOpenAICompatibleProvider


class GroqProvider(CustomOpenAICompatibleProvider):
    """Groq serves an OpenAI-compatible Chat Completions API."""

    id = "groq"
    _default_base_url = "https://api.groq.com/openai/v1"
    _supports_text = True
    _supports_image = False
    _supports_tts = False
