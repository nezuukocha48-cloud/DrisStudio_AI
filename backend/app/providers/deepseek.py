from __future__ import annotations

from app.providers.custom import CustomOpenAICompatibleProvider


class DeepSeekProvider(CustomOpenAICompatibleProvider):
    id = "deepseek"
    _default_base_url = "https://api.deepseek.com/v1"
    _supports_text = True
    _supports_image = False
    _supports_tts = False
