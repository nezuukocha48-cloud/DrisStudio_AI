from __future__ import annotations

from app.providers.custom import CustomOpenAICompatibleProvider


class XAIProvider(CustomOpenAICompatibleProvider):
    """xAI Grok chat completions (OpenAI-compatible)."""

    id = "xai"
    _default_base_url = "https://api.x.ai/v1"
    _supports_text = True
    _supports_image = False
    _supports_tts = False
