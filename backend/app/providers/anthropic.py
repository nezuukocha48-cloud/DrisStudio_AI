from __future__ import annotations

from app.providers.base import BaseProvider, ProviderError
from app.schemas import CapabilityInfo

DEFAULT_BASE_URL = "https://api.anthropic.com/v1"
DEFAULT_MODEL = "claude-sonnet-4-5-20250929"
ANTHROPIC_VERSION = "2023-06-01"


class AnthropicProvider(BaseProvider):
    """Anthropic Messages API. Text-only."""

    id = "anthropic"

    @property
    def _base_url(self) -> str:
        return (self.config.base_url or DEFAULT_BASE_URL).rstrip("/")

    @property
    def _headers(self) -> dict[str, str]:
        return {
            "x-api-key": self.config.api_key,
            "anthropic-version": ANTHROPIC_VERSION,
            "content-type": "application/json",
        }

    async def probe(self) -> dict[str, CapabilityInfo]:
        async with self._client(timeout=20) as client:
            try:
                r = await client.get(f"{self._base_url}/models", headers=self._headers)
            except Exception as exc:
                return {
                    "text": CapabilityInfo(supported=False, note=str(exc)),
                    "image": CapabilityInfo(supported=False),
                    "tts": CapabilityInfo(supported=False),
                }
        if r.status_code != 200:
            return {
                "text": CapabilityInfo(supported=False, note=f"HTTP {r.status_code}"),
                "image": CapabilityInfo(supported=False),
                "tts": CapabilityInfo(supported=False),
            }
        models = sorted(m["id"] for m in r.json().get("data", []))
        return {
            "text": CapabilityInfo(supported=True, models=models),
            "image": CapabilityInfo(supported=False),
            "tts": CapabilityInfo(supported=False),
        }

    async def generate_text(self, system: str, user: str, model: str | None = None) -> str:
        payload = {
            "model": model or self.config.model or DEFAULT_MODEL,
            "max_tokens": 4096,
            "system": system,
            "messages": [{"role": "user", "content": user}],
        }
        async with self._client() as client:
            r = await client.post(f"{self._base_url}/messages", headers=self._headers, json=payload)
        if r.status_code != 200:
            raise ProviderError(f"Anthropic error {r.status_code}: {r.text[:400]}")
        blocks = r.json().get("content", [])
        return "".join(b.get("text", "") for b in blocks if b.get("type") == "text")
