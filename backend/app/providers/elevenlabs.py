from __future__ import annotations

from app.providers.base import BaseProvider, ProviderError
from app.schemas import CapabilityInfo

DEFAULT_BASE_URL = "https://api.elevenlabs.io/v1"
DEFAULT_MODEL = "eleven_multilingual_v2"
DEFAULT_VOICE_ID = "21m00Tcm4TlvDq8ikWAM"  # Rachel


class ElevenLabsProvider(BaseProvider):
    """ElevenLabs TTS."""

    id = "elevenlabs"

    @property
    def _base_url(self) -> str:
        return (self.config.base_url or DEFAULT_BASE_URL).rstrip("/")

    @property
    def _headers(self) -> dict[str, str]:
        return {"xi-api-key": self.config.api_key, "Content-Type": "application/json"}

    async def probe(self) -> dict[str, CapabilityInfo]:
        async with self._client(timeout=20) as client:
            try:
                r_user = await client.get(f"{self._base_url}/user", headers=self._headers)
                r_voices = await client.get(f"{self._base_url}/voices", headers=self._headers)
                r_models = await client.get(f"{self._base_url}/models", headers=self._headers)
            except Exception as exc:
                return {
                    "text": CapabilityInfo(supported=False),
                    "image": CapabilityInfo(supported=False),
                    "tts": CapabilityInfo(supported=False, note=str(exc)),
                }
        if r_user.status_code != 200:
            return {
                "text": CapabilityInfo(supported=False),
                "image": CapabilityInfo(supported=False),
                "tts": CapabilityInfo(supported=False, note=f"HTTP {r_user.status_code}"),
            }
        voices = []
        if r_voices.status_code == 200:
            voices = [v.get("voice_id", "") for v in r_voices.json().get("voices", [])]
        models = []
        if r_models.status_code == 200:
            models = [m.get("model_id", "") for m in r_models.json()]
        return {
            "text": CapabilityInfo(supported=False),
            "image": CapabilityInfo(supported=False),
            "tts": CapabilityInfo(
                supported=True,
                models=sorted(m for m in models if m),
                voices=[v for v in voices if v],
            ),
        }

    async def generate_tts(
        self,
        text: str,
        voice: str | None = None,
        language: str = "id",
        model: str | None = None,
    ) -> tuple[bytes, str]:
        voice_id = voice or DEFAULT_VOICE_ID
        payload = {
            "text": text,
            "model_id": model or self.config.model or DEFAULT_MODEL,
        }
        async with self._client(timeout=180) as client:
            r = await client.post(
                f"{self._base_url}/text-to-speech/{voice_id}",
                headers=self._headers,
                json=payload,
            )
        if r.status_code != 200:
            raise ProviderError(f"ElevenLabs TTS error {r.status_code}: {r.text[:400]}")
        return r.content, "audio/mpeg"
