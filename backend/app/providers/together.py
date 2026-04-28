from __future__ import annotations

from app.providers.custom import CustomOpenAICompatibleProvider


class TogetherProvider(CustomOpenAICompatibleProvider):
    """Together AI — OpenAI-compatible for both chat and image generation.

    Chat: ``/v1/chat/completions`` (Llama 3, Qwen, DeepSeek, Mixtral, etc.).
    Image: ``/v1/images/generations`` (FLUX.1-schnell, FLUX.1-dev, SDXL).
    No TTS today.
    """

    id = "together"
    _default_base_url = "https://api.together.xyz/v1"
    _supports_text = True
    _supports_image = True
    _supports_tts = False
