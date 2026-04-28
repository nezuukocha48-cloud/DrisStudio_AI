from __future__ import annotations

from app.providers.custom import CustomOpenAICompatibleProvider


class MistralProvider(CustomOpenAICompatibleProvider):
    """Mistral AI chat completions (OpenAI-compatible).

    ``https://api.mistral.ai/v1`` speaks the OpenAI chat-completions dialect
    for Mistral Small/Medium/Large/Codestral. No image or TTS support.
    """

    id = "mistral"
    _default_base_url = "https://api.mistral.ai/v1"
    _supports_text = True
    _supports_image = False
    _supports_tts = False
