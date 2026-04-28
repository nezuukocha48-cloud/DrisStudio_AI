from __future__ import annotations

import base64
import io
import re
import wave

import httpx

from app.providers.base import BaseProvider, ProviderError
from app.schemas import CapabilityInfo


def _pcm_to_wav(pcm: bytes, sample_rate: int, channels: int = 1, sampwidth: int = 2) -> bytes:
    """Wrap raw little-endian PCM in a WAV container so downstream ffmpeg/browser
    can decode it. Gemini TTS returns headerless PCM (audio/L16;rate=24000)."""
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(channels)
        w.setsampwidth(sampwidth)
        w.setframerate(sample_rate)
        w.writeframes(pcm)
    return buf.getvalue()

DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com/v1beta"
DEFAULT_TEXT_MODEL = "gemini-2.5-flash"
DEFAULT_IMAGE_MODEL = "gemini-2.5-flash-image"
DEFAULT_TTS_MODEL = "gemini-2.5-flash-preview-tts"
DEFAULT_TTS_VOICE = "Kore"


class GeminiProvider(BaseProvider):
    """Google Gemini API. Supports text, image (generate), and TTS."""

    id = "gemini"

    @property
    def _base_url(self) -> str:
        return (self.config.base_url or DEFAULT_BASE_URL).rstrip("/")

    def _url(self, path: str) -> str:
        sep = "&" if "?" in path else "?"
        return f"{self._base_url}{path}{sep}key={self.config.api_key}"

    def _client(self, timeout: float = 120.0) -> httpx.AsyncClient:
        return httpx.AsyncClient(timeout=timeout)

    async def probe(self) -> dict[str, CapabilityInfo]:
        async with self._client(timeout=20) as client:
            try:
                r = await client.get(self._url("/models"))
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
        models = r.json().get("models", [])
        text_models, image_models, tts_models = [], [], []
        for m in models:
            name = m.get("name", "").removeprefix("models/")
            methods = set(m.get("supportedGenerationMethods", []))
            if "generateContent" not in methods:
                continue
            if "tts" in name.lower():
                tts_models.append(name)
            elif "image" in name.lower():
                image_models.append(name)
                text_models.append(name)
            else:
                text_models.append(name)
        return {
            "text": CapabilityInfo(supported=bool(text_models), models=sorted(text_models)),
            "image": CapabilityInfo(supported=bool(image_models), models=sorted(image_models)),
            "tts": CapabilityInfo(
                supported=bool(tts_models),
                models=sorted(tts_models),
                voices=[
                    "Zephyr",
                    "Puck",
                    "Charon",
                    "Kore",
                    "Fenrir",
                    "Leda",
                    "Orus",
                    "Aoede",
                    "Callirrhoe",
                    "Autonoe",
                ],
            ),
        }

    async def generate_text(self, system: str, user: str, model: str | None = None) -> str:
        model_id = model or self.config.model or DEFAULT_TEXT_MODEL
        payload = {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": [{"text": user}]}],
            "generationConfig": {"responseMimeType": "application/json"},
        }
        async with self._client() as client:
            r = await client.post(self._url(f"/models/{model_id}:generateContent"), json=payload)
        if r.status_code != 200:
            raise ProviderError(f"Gemini text error {r.status_code}: {r.text[:400]}")
        candidates = r.json().get("candidates", [])
        if not candidates:
            raise ProviderError("Gemini returned no candidates")
        parts = candidates[0].get("content", {}).get("parts", [])
        return "".join(p.get("text", "") for p in parts)

    async def generate_image(
        self, prompt: str, aspect_ratio: str = "9:16", model: str | None = None
    ) -> tuple[bytes, str]:
        model_id = model or self.config.model or DEFAULT_IMAGE_MODEL
        payload = {
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": {
                "responseModalities": ["IMAGE"],
                "imageGenerationConfig": {"aspectRatio": aspect_ratio},
            },
        }
        async with self._client(timeout=180) as client:
            r = await client.post(self._url(f"/models/{model_id}:generateContent"), json=payload)
        if r.status_code != 200:
            raise ProviderError(f"Gemini image error {r.status_code}: {r.text[:400]}")
        candidates = r.json().get("candidates", [])
        for c in candidates:
            for p in c.get("content", {}).get("parts", []):
                inline = p.get("inlineData") or p.get("inline_data")
                if inline and "data" in inline:
                    return base64.b64decode(inline["data"]), inline.get("mimeType", "image/png")
        raise ProviderError("Gemini image response contained no inline image data")

    async def generate_tts(
        self,
        text: str,
        voice: str | None = None,
        language: str = "id",
        model: str | None = None,
    ) -> tuple[bytes, str]:
        model_id = model or self.config.model or DEFAULT_TTS_MODEL
        payload = {
            "contents": [{"role": "user", "parts": [{"text": text}]}],
            "generationConfig": {
                "responseModalities": ["AUDIO"],
                "speechConfig": {
                    "voiceConfig": {
                        "prebuiltVoiceConfig": {"voiceName": voice or DEFAULT_TTS_VOICE}
                    }
                },
            },
        }
        async with self._client(timeout=180) as client:
            r = await client.post(self._url(f"/models/{model_id}:generateContent"), json=payload)
        if r.status_code != 200:
            raise ProviderError(f"Gemini TTS error {r.status_code}: {r.text[:400]}")
        candidates = r.json().get("candidates", [])
        for c in candidates:
            for p in c.get("content", {}).get("parts", []):
                inline = p.get("inlineData") or p.get("inline_data")
                if inline and "data" in inline:
                    raw = base64.b64decode(inline["data"])
                    mime = inline.get("mimeType", "audio/L16;rate=24000")
                    # Gemini returns headerless PCM (L16/LINEAR16). Wrap in a WAV
                    # container so ffmpeg compose + <audio> playback both work.
                    if "l16" in mime.lower() or "linear16" in mime.lower() or "pcm" in mime.lower():
                        m = re.search(r"rate=(\d+)", mime)
                        sr = int(m.group(1)) if m else 24000
                        return _pcm_to_wav(raw, sr), "audio/wav"
                    return raw, mime
        raise ProviderError("Gemini TTS response contained no inline audio data")
