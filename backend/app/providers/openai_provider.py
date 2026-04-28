from __future__ import annotations

import base64

from app.providers.base import BaseProvider, ProviderError
from app.schemas import CapabilityInfo

DEFAULT_BASE_URL = "https://api.openai.com/v1"
DEFAULT_TEXT_MODEL = "gpt-4o-mini"
DEFAULT_IMAGE_MODEL = "gpt-image-1"
DEFAULT_TTS_MODEL = "gpt-4o-mini-tts"
DEFAULT_TTS_VOICE = "alloy"


def _aspect_ratio_to_size(aspect_ratio: str) -> str:
    return {
        "1:1": "1024x1024",
        "16:9": "1536x1024",
        "9:16": "1024x1536",
    }.get(aspect_ratio, "1024x1024")


class OpenAIProvider(BaseProvider):
    """OpenAI REST API (Chat Completions, Images, Audio/speech)."""

    id = "openai"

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
                r = await client.get(f"{self._base_url}/models", headers=self._headers)
                if r.status_code != 200:
                    return {
                        "text": CapabilityInfo(supported=False, note=f"HTTP {r.status_code}"),
                        "image": CapabilityInfo(supported=False),
                        "tts": CapabilityInfo(supported=False),
                    }
                models = [m["id"] for m in r.json().get("data", [])]
            except Exception as exc:
                return {
                    "text": CapabilityInfo(supported=False, note=str(exc)),
                    "image": CapabilityInfo(supported=False),
                    "tts": CapabilityInfo(supported=False),
                }

        text_models = sorted(
            [m for m in models if m.startswith(("gpt-", "o1", "o3", "o4", "chatgpt-"))]
        )
        image_models = sorted([m for m in models if "image" in m or m.startswith("dall-e")])
        tts_models = sorted([m for m in models if "tts" in m])

        voices = [
            "alloy",
            "ash",
            "ballad",
            "coral",
            "echo",
            "fable",
            "nova",
            "onyx",
            "sage",
            "shimmer",
            "verse",
        ]

        return {
            "text": CapabilityInfo(supported=bool(text_models), models=text_models),
            "image": CapabilityInfo(supported=bool(image_models), models=image_models),
            "tts": CapabilityInfo(supported=bool(tts_models), models=tts_models, voices=voices),
        }

    async def generate_text(self, system: str, user: str, model: str | None = None) -> str:
        payload: dict = {
            "model": model or self.config.model or DEFAULT_TEXT_MODEL,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": user},
            ],
            "stream": False,
            "response_format": {"type": "json_object"},
        }
        async with self._client() as client:
            r = await client.post(
                f"{self._base_url}/chat/completions", headers=self._headers, json=payload
            )
            # Some proxies reject response_format; retry without it.
            if r.status_code == 400 and "response_format" in r.text:
                payload.pop("response_format", None)
                r = await client.post(
                    f"{self._base_url}/chat/completions", headers=self._headers, json=payload
                )
        if r.status_code != 200:
            raise ProviderError(f"OpenAI text error {r.status_code}: {r.text[:400]}")
        return r.json()["choices"][0]["message"]["content"]

    async def generate_image(
        self, prompt: str, aspect_ratio: str = "9:16", model: str | None = None
    ) -> tuple[bytes, str]:
        payload = {
            "model": model or self.config.model or DEFAULT_IMAGE_MODEL,
            "prompt": prompt,
            "size": _aspect_ratio_to_size(aspect_ratio),
            "n": 1,
        }
        async with self._client(timeout=180) as client:
            r = await client.post(
                f"{self._base_url}/images/generations", headers=self._headers, json=payload
            )
        if r.status_code != 200:
            raise ProviderError(f"OpenAI image error {r.status_code}: {r.text[:400]}")
        data = r.json()["data"][0]
        if "b64_json" in data:
            return base64.b64decode(data["b64_json"]), "image/png"
        if "url" in data:
            async with self._client(timeout=60) as client:
                img = await client.get(data["url"])
            return img.content, img.headers.get("content-type", "image/png")
        raise ProviderError("OpenAI image response missing b64_json and url")

    async def generate_tts(
        self,
        text: str,
        voice: str | None = None,
        language: str = "id",
        model: str | None = None,
    ) -> tuple[bytes, str]:
        payload = {
            "model": model or self.config.model or DEFAULT_TTS_MODEL,
            "input": text,
            "voice": voice or DEFAULT_TTS_VOICE,
            "response_format": "mp3",
        }
        async with self._client(timeout=120) as client:
            r = await client.post(
                f"{self._base_url}/audio/speech", headers=self._headers, json=payload
            )
        if r.status_code != 200:
            raise ProviderError(f"OpenAI TTS error {r.status_code}: {r.text[:400]}")
        return r.content, "audio/mpeg"
