from __future__ import annotations

import asyncio

from app.providers.base import BaseProvider, ProviderError
from app.schemas import CapabilityInfo

DEFAULT_BASE_URL = "https://api.replicate.com/v1"
DEFAULT_IMAGE_MODEL = "black-forest-labs/flux-schnell"


class ReplicateProvider(BaseProvider):
    """Replicate API. Used here primarily for image generation (Flux, SDXL, etc.)."""

    id = "replicate"

    @property
    def _base_url(self) -> str:
        return (self.config.base_url or DEFAULT_BASE_URL).rstrip("/")

    @property
    def _headers(self) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {self.config.api_key}",
            "Content-Type": "application/json",
        }

    async def probe(self) -> dict[str, CapabilityInfo]:
        async with self._client(timeout=20) as client:
            try:
                r = await client.get(f"{self._base_url}/account", headers=self._headers)
            except Exception as exc:
                return {
                    "text": CapabilityInfo(supported=False),
                    "image": CapabilityInfo(supported=False, note=str(exc)),
                    "tts": CapabilityInfo(supported=False),
                }
        ok = r.status_code == 200
        note = None if ok else f"HTTP {r.status_code}"
        return {
            "text": CapabilityInfo(supported=False),
            "image": CapabilityInfo(
                supported=ok,
                models=[DEFAULT_IMAGE_MODEL] if ok else [],
                note=note,
            ),
            "tts": CapabilityInfo(supported=False),
        }

    async def generate_image(
        self, prompt: str, aspect_ratio: str = "9:16", model: str | None = None
    ) -> tuple[bytes, str]:
        model_ref = model or self.config.model or DEFAULT_IMAGE_MODEL
        payload = {
            "input": {"prompt": prompt, "aspect_ratio": aspect_ratio},
        }
        url = f"{self._base_url}/models/{model_ref}/predictions"
        headers = {**self._headers, "Prefer": "wait"}

        async with self._client(timeout=180) as client:
            r = await client.post(url, headers=headers, json=payload)
            if r.status_code not in (200, 201):
                raise ProviderError(f"Replicate error {r.status_code}: {r.text[:400]}")
            pred = r.json()

            # Poll if not already completed (Prefer: wait may not be respected).
            for _ in range(60):
                status = pred.get("status")
                if status == "succeeded":
                    break
                if status in {"failed", "canceled"}:
                    raise ProviderError(f"Replicate prediction {status}: {pred.get('error')}")
                await asyncio.sleep(2)
                get_url = pred.get("urls", {}).get("get")
                if not get_url:
                    raise ProviderError("Replicate prediction missing poll URL")
                r = await client.get(get_url, headers=self._headers)
                pred = r.json()

            output = pred.get("output")
            image_url = output[0] if isinstance(output, list) and output else output
            if not image_url:
                raise ProviderError("Replicate returned no output URL")
            img = await client.get(image_url)
        return img.content, img.headers.get("content-type", "image/webp")
