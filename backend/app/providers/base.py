from __future__ import annotations

import httpx

from app.schemas import CapabilityInfo, ProviderConfig


class ProviderError(Exception):
    """Raised when a provider call fails."""


class BaseProvider:
    """Interface each LLM/image/TTS backend implements.

    Methods raise NotImplementedError when a capability is not supported; callers
    should consult `probe()` before dispatching a request.
    """

    id: str = "base"

    def __init__(self, config: ProviderConfig) -> None:
        self.config = config

    # --- capability discovery -------------------------------------------------

    async def probe(self) -> dict[str, CapabilityInfo]:
        """Return which capabilities this provider supports for the given key."""
        return {
            "text": CapabilityInfo(supported=False),
            "image": CapabilityInfo(supported=False),
            "tts": CapabilityInfo(supported=False),
        }

    async def probe_active(self) -> dict[str, CapabilityInfo]:
        """Actively test each capability by issuing a tiny real request.

        Most providers have well-known capability sets so the default
        implementation just falls back to ``probe()``. The Custom
        (OpenAI-compatible) provider overrides this to hit
        ``/chat/completions``, ``/images/generations`` and ``/audio/speech``
        and report what actually works — because the user can point it at an
        arbitrary third-party endpoint.
        """
        return await self.probe()

    # --- generation -----------------------------------------------------------

    async def generate_text(self, system: str, user: str, model: str | None = None) -> str:
        raise NotImplementedError(f"{self.id} does not support text generation")

    async def generate_image(
        self, prompt: str, aspect_ratio: str = "9:16", model: str | None = None
    ) -> tuple[bytes, str]:
        """Return (bytes, mime_type)."""
        raise NotImplementedError(f"{self.id} does not support image generation")

    async def generate_tts(
        self,
        text: str,
        voice: str | None = None,
        language: str = "id",
        model: str | None = None,
    ) -> tuple[bytes, str]:
        """Return (bytes, mime_type)."""
        raise NotImplementedError(f"{self.id} does not support TTS")

    # --- shared helpers -------------------------------------------------------

    def _client(self, timeout: float = 120.0) -> httpx.AsyncClient:
        return httpx.AsyncClient(timeout=timeout)
