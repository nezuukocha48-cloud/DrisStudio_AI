from __future__ import annotations

from app.providers.anthropic import AnthropicProvider
from app.providers.base import BaseProvider
from app.providers.custom import CustomOpenAICompatibleProvider
from app.providers.deepseek import DeepSeekProvider
from app.providers.elevenlabs import ElevenLabsProvider
from app.providers.fal import FalProvider
from app.providers.gemini import GeminiProvider
from app.providers.groq import GroqProvider
from app.providers.minimax import MiniMaxProvider
from app.providers.mistral import MistralProvider
from app.providers.openai_provider import OpenAIProvider
from app.providers.openrouter import OpenRouterProvider
from app.providers.replicate import ReplicateProvider
from app.providers.together import TogetherProvider
from app.providers.xai import XAIProvider
from app.schemas import ProviderConfig, ProviderId

_REGISTRY: dict[ProviderId, type[BaseProvider]] = {
    "openai": OpenAIProvider,
    "anthropic": AnthropicProvider,
    "gemini": GeminiProvider,
    "groq": GroqProvider,
    "deepseek": DeepSeekProvider,
    "openrouter": OpenRouterProvider,
    "elevenlabs": ElevenLabsProvider,
    "replicate": ReplicateProvider,
    "minimax": MiniMaxProvider,
    "xai": XAIProvider,
    "mistral": MistralProvider,
    "together": TogetherProvider,
    "fal": FalProvider,
    "custom": CustomOpenAICompatibleProvider,
}


def get_provider(config: ProviderConfig) -> BaseProvider:
    cls = _REGISTRY.get(config.provider)
    if cls is None:
        raise ValueError(f"Unknown provider: {config.provider}")
    return cls(config)


__all__ = ["BaseProvider", "get_provider"]
