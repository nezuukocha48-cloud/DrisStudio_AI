from __future__ import annotations

from app.providers.custom import CustomOpenAICompatibleProvider


class OpenRouterProvider(CustomOpenAICompatibleProvider):
    id = "openrouter"
    _default_base_url = "https://openrouter.ai/api/v1"
    _supports_text = True
    _supports_image = False
    _supports_tts = False
