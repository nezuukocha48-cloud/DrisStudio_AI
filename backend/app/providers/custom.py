from __future__ import annotations

import base64

from app.providers.base import BaseProvider, ProviderError
from app.schemas import CapabilityInfo


def _aspect_ratio_to_size(aspect_ratio: str) -> str:
    return {
        "1:1": "1024x1024",
        "16:9": "1536x1024",
        "9:16": "1024x1536",
        "4:3": "1152x896",
        "3:4": "896x1152",
    }.get(aspect_ratio, "1024x1024")


class CustomOpenAICompatibleProvider(BaseProvider):
    """Generic OpenAI-compatible provider for self-hosted / third-party endpoints.

    Text is always supported if the endpoint implements /chat/completions.
    Image and TTS are opt-in via capabilities_hint or subclass overrides.
    """

    id = "custom"
    _default_base_url: str | None = None
    _supports_text = True
    _supports_image = False
    _supports_tts = False

    @property
    def _base_url(self) -> str:
        url = self.config.base_url or self._default_base_url
        if not url:
            raise ProviderError("Custom provider requires base_url")
        return url.rstrip("/")

    @property
    def _headers(self) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {self.config.api_key}",
            "Content-Type": "application/json",
        }

    async def _list_models(self) -> list[str]:
        try:
            async with self._client(timeout=15) as client:
                r = await client.get(f"{self._base_url}/models", headers=self._headers)
        except Exception:
            return []
        if r.status_code != 200:
            return []
        try:
            payload = r.json()
        except Exception:
            return []
        raw = payload.get("data") or payload.get("models") or []
        models = sorted(
            m.get("id") or m.get("name") or "" for m in raw if isinstance(m, dict)
        )
        return [m for m in models if m]

    async def probe(self) -> dict[str, CapabilityInfo]:
        hints = set(self.config.capabilities or [])
        models = await self._list_models()

        def cap(flag: bool, hint_key: str) -> CapabilityInfo:
            # When the user provided explicit capability hints, treat them as the
            # source of truth; otherwise fall back to the class-level defaults.
            enabled = (hint_key in hints) if hints else flag
            return CapabilityInfo(supported=enabled, models=models if enabled else [])

        return {
            "text": cap(self._supports_text, "text"),
            "image": cap(self._supports_image, "image"),
            "tts": cap(self._supports_tts, "tts"),
        }

    async def probe_active(self) -> dict[str, CapabilityInfo]:
        """Actively probe each capability by issuing a tiny real request.

        The custom endpoint is a total unknown — the user points it at vLLM,
        LM Studio, Together, Fireworks, OpenRouter-style proxies, etc. So we
        send the smallest-possible payload to each OpenAI-compatible route
        and report which ones return 2xx. Models list from ``/models`` is
        attached so the downstream Settings UI can populate the dropdown.

        Hard capability hints passed by the user are still respected — if
        they explicitly un-tick a capability we won't probe it. That keeps
        the auto-detect cheap when the user already knows their endpoint.
        """
        hints = self.config.capabilities
        models = await self._list_models()
        should_probe = lambda cap: (cap in hints) if hints else True  # noqa: E731

        text = (
            await self._probe_text(models)
            if should_probe("text")
            else CapabilityInfo(supported=False, note="Skipped (not in hints)")
        )
        image = (
            await self._probe_image(models)
            if should_probe("image")
            else CapabilityInfo(supported=False, note="Skipped (not in hints)")
        )
        tts = (
            await self._probe_tts(models)
            if should_probe("tts")
            else CapabilityInfo(supported=False, note="Skipped (not in hints)")
        )

        return {"text": text, "image": image, "tts": tts}

    async def _probe_text(self, models: list[str]) -> CapabilityInfo:
        model = (
            self.config.model
            or next(
                (
                    m
                    for m in models
                    if any(k in m.lower() for k in ("gpt", "llama", "qwen", "chat", "mistral"))
                ),
                None,
            )
            or (models[0] if models else "gpt-3.5-turbo")
        )
        payload = {
            "model": model,
            "messages": [{"role": "user", "content": "ping"}],
            "max_tokens": 1,
            "stream": False,
        }
        try:
            async with self._client(timeout=20) as client:
                r = await client.post(
                    f"{self._base_url}/chat/completions",
                    headers=self._headers,
                    json=payload,
                )
        except Exception as exc:
            return CapabilityInfo(supported=False, note=f"text probe failed: {exc}")
        if r.status_code == 200:
            return CapabilityInfo(
                supported=True, models=models, note=f"/chat/completions OK ({model})"
            )
        return CapabilityInfo(
            supported=False,
            models=models,
            note=f"/chat/completions → HTTP {r.status_code}: {r.text[:160]}",
        )

    async def _probe_image(self, models: list[str]) -> CapabilityInfo:
        # Best-effort model selection: prefer anything that looks image-ish.
        model = (
            self.config.model
            or next(
                (
                    m
                    for m in models
                    if any(
                        k in m.lower()
                        for k in ("image", "dall", "flux", "sd", "stable", "sdxl")
                    )
                ),
                None,
            )
            or (models[0] if models else "dall-e-2")
        )
        payload = {
            "model": model,
            "prompt": "a tiny red dot on a black background",
            "n": 1,
            "size": "256x256",
        }
        try:
            async with self._client(timeout=30) as client:
                r = await client.post(
                    f"{self._base_url}/images/generations",
                    headers=self._headers,
                    json=payload,
                )
        except Exception as exc:
            return CapabilityInfo(supported=False, note=f"image probe failed: {exc}")
        if r.status_code == 200:
            return CapabilityInfo(
                supported=True, models=models, note=f"/images/generations OK ({model})"
            )
        if r.status_code == 404:
            return CapabilityInfo(
                supported=False, models=models, note="No /images/generations endpoint"
            )
        return CapabilityInfo(
            supported=False,
            models=models,
            note=f"/images/generations → HTTP {r.status_code}: {r.text[:160]}",
        )

    async def _probe_tts(self, models: list[str]) -> CapabilityInfo:
        model = (
            self.config.model
            or next(
                (
                    m
                    for m in models
                    if any(k in m.lower() for k in ("tts", "speech", "voice", "audio"))
                ),
                None,
            )
            or (models[0] if models else "tts-1")
        )
        payload = {
            "model": model,
            "input": "hi",
            "voice": "alloy",
            "response_format": "mp3",
        }
        try:
            async with self._client(timeout=30) as client:
                r = await client.post(
                    f"{self._base_url}/audio/speech",
                    headers=self._headers,
                    json=payload,
                )
        except Exception as exc:
            return CapabilityInfo(supported=False, note=f"tts probe failed: {exc}")
        if r.status_code == 200:
            return CapabilityInfo(
                supported=True, models=models, note=f"/audio/speech OK ({model})"
            )
        if r.status_code == 404:
            return CapabilityInfo(
                supported=False, models=models, note="No /audio/speech endpoint"
            )
        return CapabilityInfo(
            supported=False,
            models=models,
            note=f"/audio/speech → HTTP {r.status_code}: {r.text[:160]}",
        )

    async def generate_text(self, system: str, user: str, model: str | None = None) -> str:
        if not model and not self.config.model:
            raise ProviderError("model is required for custom provider text generation")
        payload: dict = {
            "model": model or self.config.model,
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
            if r.status_code == 400 and "response_format" in r.text:
                payload.pop("response_format", None)
                r = await client.post(
                    f"{self._base_url}/chat/completions", headers=self._headers, json=payload
                )
        if r.status_code != 200:
            raise ProviderError(f"{self.id} text error {r.status_code}: {r.text[:400]}")
        return r.json()["choices"][0]["message"]["content"]

    async def generate_image(
        self, prompt: str, aspect_ratio: str = "9:16", model: str | None = None
    ) -> tuple[bytes, str]:
        if not self._supports_image:
            raise NotImplementedError(f"{self.id} does not support image generation")
        payload: dict = {
            "model": model or self.config.model or "dall-e-3",
            "prompt": prompt,
            "n": 1,
            "size": _aspect_ratio_to_size(aspect_ratio),
        }
        async with self._client(timeout=180) as client:
            r = await client.post(
                f"{self._base_url}/images/generations", headers=self._headers, json=payload
            )
        if r.status_code != 200:
            raise ProviderError(f"{self.id} image error {r.status_code}: {r.text[:400]}")
        data = r.json().get("data") or []
        if not data:
            raise ProviderError(f"{self.id} image response missing data")
        entry = data[0]
        if "b64_json" in entry:
            return base64.b64decode(entry["b64_json"]), "image/png"
        if "url" in entry:
            async with self._client(timeout=60) as client:
                img = await client.get(entry["url"])
            return img.content, img.headers.get("content-type", "image/png")
        raise ProviderError(f"{self.id} image response missing b64_json and url")

    async def generate_tts(
        self,
        text: str,
        voice: str | None = None,
        language: str = "id",
        model: str | None = None,
    ) -> tuple[bytes, str]:
        if not self._supports_tts:
            raise NotImplementedError(f"{self.id} does not support TTS")
        payload = {
            "model": model or self.config.model or "tts-1",
            "input": text,
            "voice": voice or "alloy",
            "response_format": "mp3",
        }
        async with self._client(timeout=120) as client:
            r = await client.post(
                f"{self._base_url}/audio/speech", headers=self._headers, json=payload
            )
        if r.status_code != 200:
            raise ProviderError(f"{self.id} TTS error {r.status_code}: {r.text[:400]}")
        return r.content, "audio/mpeg"
