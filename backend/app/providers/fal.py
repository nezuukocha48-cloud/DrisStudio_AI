from __future__ import annotations

import asyncio

from app.providers.base import BaseProvider, ProviderError
from app.schemas import CapabilityInfo

DEFAULT_BASE_URL = "https://queue.fal.run"
DEFAULT_IMAGE_MODEL = "fal-ai/flux/schnell"

# A small well-known set of fal model slugs surfaced as defaults in the
# Settings dropdown. Users can always type any other slug via the assignment
# UI; this is just a convenience so the picker isn't empty.
KNOWN_IMAGE_MODELS = [
    "fal-ai/flux/schnell",
    "fal-ai/flux/dev",
    "fal-ai/flux-pro",
    "fal-ai/flux-pro/v1.1",
    "fal-ai/flux-pro/v1.1-ultra",
    "fal-ai/fast-sdxl",
    "fal-ai/stable-diffusion-v3-medium",
    "fal-ai/ideogram/v2",
    "fal-ai/recraft-v3",
]

_ASPECT_RATIO_MAP = {
    "1:1": "square",
    "16:9": "landscape_16_9",
    "9:16": "portrait_16_9",
    "4:3": "landscape_4_3",
    "3:4": "portrait_4_3",
}


class FalProvider(BaseProvider):
    """fal.ai image generation via the queue API.

    Auth is ``Authorization: Key <api_key>`` (not ``Bearer``). Requests go to
    ``https://queue.fal.run/<model>`` which returns a request id; we then
    poll ``/requests/<id>/status`` until the job completes and fetch the
    result from ``/requests/<id>``. Image bytes are downloaded from the
    signed URL returned in ``images[0].url``.
    """

    id = "fal"

    @property
    def _base_url(self) -> str:
        return (self.config.base_url or DEFAULT_BASE_URL).rstrip("/")

    @property
    def _headers(self) -> dict[str, str]:
        return {
            "Authorization": f"Key {self.config.api_key}",
            "Content-Type": "application/json",
        }

    async def probe(self) -> dict[str, CapabilityInfo]:
        # fal has no generic /account or /models endpoint. Validate the key by
        # hitting a cheap queue status route — 404 on an unknown request id is
        # fine (it still requires auth), 401/403 means the key is bad.
        url = f"{self._base_url}/fal-ai/flux/schnell/requests/_probe/status"
        try:
            async with self._client(timeout=15) as client:
                r = await client.get(url, headers=self._headers)
        except Exception as exc:
            return {
                "text": CapabilityInfo(supported=False),
                "image": CapabilityInfo(supported=False, note=f"connection error: {exc}"),
                "tts": CapabilityInfo(supported=False),
            }
        ok = r.status_code not in (401, 403)
        return {
            "text": CapabilityInfo(supported=False),
            "image": CapabilityInfo(
                supported=ok,
                models=KNOWN_IMAGE_MODELS if ok else [],
                note=None if ok else f"HTTP {r.status_code}: {r.text[:200]}",
            ),
            "tts": CapabilityInfo(supported=False),
        }

    async def generate_image(
        self, prompt: str, aspect_ratio: str = "9:16", model: str | None = None
    ) -> tuple[bytes, str]:
        model_ref = model or self.config.model or DEFAULT_IMAGE_MODEL
        payload: dict = {
            "prompt": prompt,
            "image_size": _ASPECT_RATIO_MAP.get(aspect_ratio, "portrait_16_9"),
            "num_images": 1,
        }
        submit_url = f"{self._base_url}/{model_ref}"
        async with self._client(timeout=180) as client:
            r = await client.post(submit_url, headers=self._headers, json=payload)
            if r.status_code not in (200, 201):
                raise ProviderError(f"fal submit error {r.status_code}: {r.text[:400]}")
            job = r.json()

            # Fast models (schnell) may return the result inline.
            if "images" in job:
                return await self._download_first_image(client, job)

            status_url = job.get("status_url")
            response_url = job.get("response_url")
            if not status_url or not response_url:
                raise ProviderError("fal response missing status_url/response_url")

            # Poll up to ~3 minutes at 2 s intervals for slower FLUX-dev / pro.
            for _ in range(90):
                s = await client.get(status_url, headers=self._headers)
                if s.status_code != 200:
                    raise ProviderError(f"fal status error {s.status_code}: {s.text[:400]}")
                state = s.json().get("status")
                if state == "COMPLETED":
                    break
                if state in {"FAILED", "CANCELLED"}:
                    raise ProviderError(f"fal job {state}: {s.text[:400]}")
                await asyncio.sleep(2)
            else:
                raise ProviderError("fal job timed out after 3 minutes")

            final = await client.get(response_url, headers=self._headers)
            if final.status_code != 200:
                raise ProviderError(f"fal fetch error {final.status_code}: {final.text[:400]}")
            return await self._download_first_image(client, final.json())

    @staticmethod
    async def _download_first_image(client, result: dict) -> tuple[bytes, str]:
        images = result.get("images") or []
        if not images:
            raise ProviderError("fal result has no images")
        url = images[0].get("url")
        if not url:
            raise ProviderError("fal result image missing url")
        img = await client.get(url)
        if img.status_code != 200:
            raise ProviderError(f"fal image download error {img.status_code}")
        return img.content, img.headers.get("content-type", "image/jpeg")
