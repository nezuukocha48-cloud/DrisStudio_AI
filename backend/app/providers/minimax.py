from __future__ import annotations

import asyncio
import base64
import binascii
import re

from app.providers.base import BaseProvider, ProviderError
from app.schemas import CapabilityInfo

# MiniMax reasoning models (M2+, M2.5, M2.7, …) prepend their chain-of-thought
# inside `<think>…</think>` tags before the actual answer. Strip them so the
# downstream JSON parser only sees the structured output.
_THINK_RE = re.compile(r"<think>[\s\S]*?</think>", re.IGNORECASE)


def _strip_thinking(text: str) -> str:
    cleaned = _THINK_RE.sub("", text)
    # In case the opening tag is absent but a dangling closing tag exists.
    cleaned = cleaned.split("</think>")[-1]
    return cleaned.strip()


def _friendly_text_error(status: int, body: str) -> str:
    if status in (429, 529):
        return (
            "MiniMax sedang sibuk (High traffic / rate-limited). "
            "Sudah dicoba ulang beberapa kali tapi gagal — coba lagi 1-2 menit, "
            "atau upgrade ke Plus plan (highspeed model) di platform.minimax.io."
        )
        # NB: the raw `body` is intentionally dropped here because MiniMax sends
        # a very long subscription upsell message that is not actionable.
    return f"MiniMax text error {status}: {body[:300]}"

# Global (international) base URL. The older `api.minimaxi.chat` host is still
# accepted if the user supplies it explicitly via base_url.
DEFAULT_BASE_URL = "https://api.minimax.io/v1"

DEFAULT_TEXT_MODEL = "MiniMax-M2.7"
DEFAULT_IMAGE_MODEL = "image-01"
DEFAULT_TTS_MODEL = "speech-2.8-hd"
DEFAULT_VOICE_ID = "male-qn-qingse"

KNOWN_TEXT_MODELS = [
    "MiniMax-M2.7",
    "MiniMax-M2.7-highspeed",
    "MiniMax-M2.5",
    "MiniMax-M2.5-highspeed",
    "MiniMax-M2.1",
    "MiniMax-M2",
    "MiniMax-M1",
    "MiniMax-Text-01",
    "abab6.5s-chat",
    "abab6.5-chat",
    "abab5.5-chat",
]
KNOWN_IMAGE_MODELS = ["image-01", "image-01-live"]
KNOWN_TTS_MODELS = [
    "speech-2.8-hd",
    "speech-2.8-turbo",
    "speech-2.6-hd",
    "speech-2.6-turbo",
    "speech-02-hd",
    "speech-02-turbo",
    "speech-01-hd",
    "speech-01-turbo",
]
KNOWN_VOICES = [
    "male-qn-qingse",
    "male-qn-jingying",
    "male-qn-badao",
    "male-qn-daxuesheng",
    "female-shaonv",
    "female-yujie",
    "female-chengshu",
    "female-tianmei",
    "presenter_male",
    "presenter_female",
    "audiobook_male_1",
    "audiobook_female_1",
]
LANGUAGE_BOOST = {
    "id": "Indonesian",
    "en": "English",
    "zh": "Chinese",
    "ja": "Japanese",
    "ko": "Korean",
    "es": "Spanish",
    "fr": "French",
    "de": "German",
    "pt": "Portuguese",
    "ru": "Russian",
    "ar": "Arabic",
    "it": "Italian",
    "tr": "Turkish",
    "nl": "Dutch",
    "vi": "Vietnamese",
    "th": "Thai",
}

# image-01 supports a fixed set of aspect ratios.
_IMAGE_ASPECT = {"9:16", "16:9", "1:1", "4:3", "3:4", "2:3", "3:2"}


class MiniMaxProvider(BaseProvider):
    """Native MiniMax API.

    Defaults to the newer international host `https://api.minimax.io/v1`
    (platform.minimax.io). The older `https://api.minimaxi.chat/v1` host is
    still supported if the caller sets `base_url` explicitly; on that host a
    Group ID (via `extra["group_id"]`) is required for the image and TTS
    endpoints.

    Supports:
    - text via /v1/text/chatcompletion_v2 (OpenAI-style)
    - image via /v1/image_generation (model: image-01)
    - TTS via /v1/t2a_v2 (speech-2.8-hd, natural Indonesian voice)
    """

    id = "minimax"

    @property
    def _base_url(self) -> str:
        return (self.config.base_url or DEFAULT_BASE_URL).rstrip("/")

    @property
    def _headers(self) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {self.config.api_key}",
            "Content-Type": "application/json",
        }

    def _group_id(self) -> str | None:
        # Only the legacy `api.minimaxi.chat` host requires GroupId as a query
        # parameter. The new `api.minimax.io` endpoint authenticates with the
        # bearer token alone.
        extra = self.config.extra or {}
        return extra.get("group_id") or extra.get("GroupId")

    def _requires_group_id(self) -> bool:
        return "minimaxi.chat" in self._base_url

    async def probe(self) -> dict[str, CapabilityInfo]:
        # MiniMax does not expose an OpenAI-style /models endpoint, so validate the
        # key with a minimal chatcompletion_v2 call and report the known model lists.
        url = f"{self._base_url}/text/chatcompletion_v2"
        payload = {
            "model": DEFAULT_TEXT_MODEL,
            "messages": [{"role": "user", "name": "user", "content": "ping"}],
            "max_tokens": 1,
            "stream": False,
        }
        try:
            async with self._client(timeout=20) as client:
                r = await client.post(url, headers=self._headers, json=payload)
        except Exception as exc:
            note = f"connection error: {exc}"
            return {
                "text": CapabilityInfo(supported=False, note=note),
                "image": CapabilityInfo(supported=False, note=note),
                "tts": CapabilityInfo(supported=False, note=note),
            }

        if r.status_code == 401:
            return {
                "text": CapabilityInfo(supported=False, note="Unauthorized — check API key"),
                "image": CapabilityInfo(supported=False),
                "tts": CapabilityInfo(supported=False),
            }
        # Even 400 (bad payload) means auth is OK.
        key_ok = r.status_code in (200, 400)
        group_ok = (not self._requires_group_id()) or bool(self._group_id())
        group_note = None if group_ok else "Legacy host detected — set Group ID to enable image/TTS"

        return {
            "text": CapabilityInfo(supported=key_ok, models=KNOWN_TEXT_MODELS if key_ok else []),
            "image": CapabilityInfo(
                supported=key_ok and group_ok,
                models=KNOWN_IMAGE_MODELS if key_ok else [],
                note=group_note if key_ok else None,
            ),
            "tts": CapabilityInfo(
                supported=key_ok and group_ok,
                models=KNOWN_TTS_MODELS if key_ok else [],
                voices=KNOWN_VOICES if key_ok else [],
                note=group_note if key_ok else None,
            ),
        }

    # --- generation ---------------------------------------------------------

    async def generate_text(self, system: str, user: str, model: str | None = None) -> str:
        payload: dict = {
            "model": model or self.config.model or DEFAULT_TEXT_MODEL,
            "messages": [
                {"role": "system", "name": "MM Intelligent Assistant", "content": system},
                {"role": "user", "name": "user", "content": user},
            ],
            "stream": False,
            "response_format": {"type": "json_object"},
        }
        url = f"{self._base_url}/text/chatcompletion_v2"
        # Retry transient overload (MiniMax returns 529 when the upstream model
        # is saturated, which is very common on the free tier) with backoff.
        attempts = 5
        last_status = 0
        last_err: str | None = None
        async with self._client(timeout=120) as client:
            for i in range(attempts):
                r = await client.post(url, headers=self._headers, json=payload)
                if r.status_code == 400 and "response_format" in r.text:
                    payload.pop("response_format", None)
                    r = await client.post(url, headers=self._headers, json=payload)
                last_status = r.status_code
                if r.status_code == 200:
                    break
                last_err = f"{r.status_code}: {r.text[:400]}"
                if r.status_code in (429, 502, 503, 504, 529) and i < attempts - 1:
                    # Exponential-ish backoff: 2, 4, 6, 8 s
                    await asyncio.sleep(2.0 * (i + 1))
                    continue
                raise ProviderError(_friendly_text_error(r.status_code, r.text))
        if last_status != 200:
            raise ProviderError(_friendly_text_error(last_status, last_err or ""))
        data = r.json()
        base = data.get("base_resp") or {}
        if base.get("status_code") not in (0, None):
            raise ProviderError(f"MiniMax text rejected: {base.get('status_msg')}")
        content = data["choices"][0]["message"]["content"] or ""
        cleaned = _strip_thinking(content)
        if not cleaned:
            raise ProviderError(
                "MiniMax returned an empty answer (model spent the budget on"
                " reasoning tokens). Try lowering num_scenes or rerunning."
            )
        return cleaned

    async def generate_image(
        self, prompt: str, aspect_ratio: str = "9:16", model: str | None = None
    ) -> tuple[bytes, str]:
        ar = aspect_ratio if aspect_ratio in _IMAGE_ASPECT else "9:16"
        payload = {
            "model": model or self.config.model or DEFAULT_IMAGE_MODEL,
            "prompt": prompt,
            "aspect_ratio": ar,
            "response_format": "base64",
            "n": 1,
            "prompt_optimizer": True,
        }
        url = f"{self._base_url}/image_generation"
        if self._requires_group_id():
            group_id = self._group_id()
            if not group_id:
                raise ProviderError(
                    "MiniMax legacy host requires group_id. Set it in Settings → Group ID."
                )
            url = f"{url}?GroupId={group_id}"
        async with self._client(timeout=180) as client:
            r = await client.post(url, headers=self._headers, json=payload)
        if r.status_code != 200:
            raise ProviderError(f"MiniMax image error {r.status_code}: {r.text[:400]}")
        data = r.json()
        base = data.get("base_resp") or {}
        if base.get("status_code") not in (0, None):
            raise ProviderError(f"MiniMax image rejected: {base.get('status_msg')}")
        payload_data = data.get("data") or {}
        b64_list = payload_data.get("image_base64") or []
        if b64_list:
            return base64.b64decode(b64_list[0]), "image/png"
        urls = payload_data.get("image_urls") or []
        if urls:
            async with self._client(timeout=60) as client:
                img = await client.get(urls[0])
            return img.content, img.headers.get("content-type", "image/png")
        raise ProviderError("MiniMax image response had no image data")

    async def generate_tts(
        self,
        text: str,
        voice: str | None = None,
        language: str = "id",
        model: str | None = None,
    ) -> tuple[bytes, str]:
        payload = {
            "model": model or self.config.model or DEFAULT_TTS_MODEL,
            "text": text,
            "stream": False,
            "output_format": "hex",
            "voice_setting": {
                "voice_id": voice or DEFAULT_VOICE_ID,
                "speed": 1.0,
                "vol": 1.0,
                "pitch": 0,
            },
            "audio_setting": {
                "sample_rate": 32000,
                "bitrate": 128000,
                "format": "mp3",
                "channel": 1,
            },
            "language_boost": LANGUAGE_BOOST.get(language, "auto"),
        }
        url = f"{self._base_url}/t2a_v2"
        if self._requires_group_id():
            group_id = self._group_id()
            if not group_id:
                raise ProviderError(
                    "MiniMax legacy host requires group_id. Set it in Settings → Group ID."
                )
            url = f"{url}?GroupId={group_id}"
        async with self._client(timeout=180) as client:
            r = await client.post(url, headers=self._headers, json=payload)
        if r.status_code != 200:
            raise ProviderError(f"MiniMax TTS error {r.status_code}: {r.text[:400]}")
        data = r.json()
        base = data.get("base_resp") or {}
        if base.get("status_code") not in (0, None):
            raise ProviderError(f"MiniMax TTS rejected: {base.get('status_msg')}")
        hex_audio = (data.get("data") or {}).get("audio")
        if not hex_audio:
            raise ProviderError("MiniMax TTS response missing audio")
        try:
            audio_bytes = binascii.unhexlify(hex_audio)
        except (binascii.Error, ValueError) as exc:
            raise ProviderError(f"MiniMax TTS audio decode failed: {exc}") from exc
        return audio_bytes, "audio/mpeg"
