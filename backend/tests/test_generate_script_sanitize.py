"""Integration test: generate_script retries + sanitizes foreign-script leaks.

Uses a fake provider so we can control exactly what the LLM "returns" across
attempts, without hitting a real API.
"""
from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.providers import base as provider_base
from app.routers import generate as generate_router


class _FakeProvider:
    """Queue-backed fake: each call to generate_text pops the next response."""

    def __init__(self, responses: list[str]) -> None:
        self._responses = list(responses)
        self.calls = 0

    async def generate_text(self, system: str, prompt: str) -> str:
        self.calls += 1
        if not self._responses:
            raise provider_base.ProviderError("queue exhausted")
        return self._responses.pop(0)

    async def generate_image(self, *a, **kw):  # pragma: no cover
        raise NotImplementedError

    async def generate_tts(self, *a, **kw):  # pragma: no cover
        raise NotImplementedError


def _install_fake(monkeypatch, responses: list[str]) -> _FakeProvider:
    fake = _FakeProvider(responses)
    monkeypatch.setattr(generate_router, "get_provider", lambda _req: fake)
    return fake


def _script_request() -> dict:
    return {
        "provider": {"provider": "openai", "api_key": "x", "model": "gpt-x"},
        "topic": "misteri MH370",
        "language": "id",
        "style": "dokumenter",
        "num_scenes": 2,
    }


def test_retries_when_first_response_has_mandarin(monkeypatch) -> None:
    """Regression: the exact 找了 leak from the user report must trigger a retry."""
    dirty = json.dumps(
        {
            "title": "MH370",
            "scenes": [
                {
                    "scene_number": 1,
                    "narration": (
                        "Lebih dari 40.000 kilometer persegi dasar laut telah dicari."
                        "找了7 tahun. Miliaran dolar dihabiskan."
                    ),
                    "image_prompt": "aerial shot of ocean search area",
                    "duration_seconds": 6,
                },
                {
                    "scene_number": 2,
                    "narration": "Tapi tidak ada black box yang ditemukan.",
                    "image_prompt": "dark ocean floor",
                    "duration_seconds": 5,
                },
            ],
        }
    )
    clean = json.dumps(
        {
            "title": "MH370",
            "scenes": [
                {
                    "scene_number": 1,
                    "narration": (
                        "Lebih dari 40.000 kilometer persegi dasar laut telah dicari "
                        "selama 7 tahun. Miliaran dolar dihabiskan."
                    ),
                    "image_prompt": "aerial shot of ocean search area",
                    "duration_seconds": 6,
                },
                {
                    "scene_number": 2,
                    "narration": "Tapi tidak ada black box yang ditemukan.",
                    "image_prompt": "dark ocean floor",
                    "duration_seconds": 5,
                },
            ],
        }
    )
    fake = _install_fake(monkeypatch, [dirty, clean])

    client = TestClient(app)
    r = client.post("/api/generate/script", json=_script_request())
    assert r.status_code == 200, r.text
    assert fake.calls == 2, "expected a retry when first response leaked Mandarin"

    body = r.json()
    for sc in body["scenes"]:
        assert "找" not in sc["narration"]
        assert "了" not in sc["narration"]


def test_sanitizes_when_retry_still_contaminated(monkeypatch) -> None:
    """If both attempts leak, we strip the contamination rather than 502."""
    dirty = json.dumps(
        {
            "title": "test",
            "scenes": [
                {
                    "scene_number": 1,
                    "narration": "Halo 你好 dunia.",
                    "image_prompt": "image",
                    "duration_seconds": 4,
                }
            ],
        }
    )
    fake = _install_fake(monkeypatch, [dirty, dirty])

    client = TestClient(app)
    r = client.post("/api/generate/script", json=_script_request())
    assert r.status_code == 200
    assert fake.calls == 2

    scenes = r.json()["scenes"]
    assert "你好" not in scenes[0]["narration"]
    assert "你" not in scenes[0]["narration"] and "好" not in scenes[0]["narration"]
    assert "Halo" in scenes[0]["narration"]
    assert "dunia" in scenes[0]["narration"]


def test_no_retry_when_first_response_is_clean(monkeypatch) -> None:
    """Latin-only output must pass through on the first call — no wasted tokens."""
    clean = json.dumps(
        {
            "title": "ok",
            "scenes": [
                {
                    "scene_number": 1,
                    "narration": "Kalimat Indonesia yang bersih tanpa karakter asing.",
                    "image_prompt": "a calm scene",
                    "duration_seconds": 5,
                }
            ],
        }
    )
    fake = _install_fake(monkeypatch, [clean])

    client = TestClient(app)
    r = client.post("/api/generate/script", json=_script_request())
    assert r.status_code == 200
    assert fake.calls == 1, "clean first response should not trigger a retry"


def test_chinese_target_language_never_retries_or_strips(monkeypatch) -> None:
    """If the user asks for Chinese, Chinese characters are the correct answer."""
    payload = json.dumps(
        {
            "title": "测试",
            "scenes": [
                {
                    "scene_number": 1,
                    "narration": "你好世界，这是一个测试。",
                    "image_prompt": "hello world illustration",
                    "duration_seconds": 4,
                }
            ],
        }
    )
    fake = _install_fake(monkeypatch, [payload])

    req = _script_request()
    req["language"] = "zh"
    client = TestClient(app)
    r = client.post("/api/generate/script", json=req)
    assert r.status_code == 200
    assert fake.calls == 1
    assert r.json()["scenes"][0]["narration"] == "你好世界，这是一个测试。"


def test_contaminated_first_attempt_survives_garbage_retry(monkeypatch) -> None:
    """Regression (Devin Review PR #6): a valid-but-contaminated first response
    must not be discarded if the retry returns garbage.

    Before this fix the loop unconditionally overwrote ``parsed`` on every
    iteration, so the trace was: attempt 0 = valid+dirty → retry; attempt 1 =
    junk → ``parsed = None`` → 502. That reverted hika's original report to
    an error page even though the sanitizer at the bottom of the handler was
    specifically designed to clean exactly this input.
    """
    dirty_valid = json.dumps(
        {
            "title": "MH370",
            "scenes": [
                {
                    "scene_number": 1,
                    "narration": "Halo 你好 dunia.",
                    "image_prompt": "hello world",
                    "duration_seconds": 5,
                }
            ],
        }
    )
    garbage = "i'm sorry, i can't help with that request."
    fake = _install_fake(monkeypatch, [dirty_valid, garbage])

    client = TestClient(app)
    r = client.post("/api/generate/script", json=_script_request())
    assert r.status_code == 200, r.text
    assert fake.calls == 2, "must attempt retry when first response is contaminated"

    scenes = r.json()["scenes"]
    assert len(scenes) == 1
    narration = scenes[0]["narration"]
    assert "你" not in narration and "好" not in narration
    assert "Halo" in narration and "dunia" in narration


def test_clean_retry_beats_dirty_first(monkeypatch) -> None:
    """When the retry returns a clean JSON, that clean result must win."""
    dirty_valid = json.dumps(
        {
            "title": "t",
            "scenes": [
                {
                    "scene_number": 1,
                    "narration": "Kontaminasi 中文 di sini.",
                    "image_prompt": "p",
                    "duration_seconds": 5,
                }
            ],
        }
    )
    clean = json.dumps(
        {
            "title": "t",
            "scenes": [
                {
                    "scene_number": 1,
                    "narration": "Narasi bersih tanpa aksara asing.",
                    "image_prompt": "p",
                    "duration_seconds": 5,
                }
            ],
        }
    )
    _install_fake(monkeypatch, [dirty_valid, clean])

    client = TestClient(app)
    r = client.post("/api/generate/script", json=_script_request())
    assert r.status_code == 200
    assert r.json()["scenes"][0]["narration"].startswith("Narasi bersih")


@pytest.mark.parametrize("lang", ["id", "en", "pt", "ms"])
def test_latin_script_languages_all_sanitize(monkeypatch, lang: str) -> None:
    payload = json.dumps(
        {
            "title": "t",
            "scenes": [
                {
                    "scene_number": 1,
                    "narration": "Text with 外语 tokens.",
                    "image_prompt": "p",
                    "duration_seconds": 4,
                }
            ],
        }
    )
    _install_fake(monkeypatch, [payload, payload])

    client = TestClient(app)
    req = _script_request()
    req["language"] = lang
    r = client.post("/api/generate/script", json=req)
    assert r.status_code == 200
    narration = r.json()["scenes"][0]["narration"]
    assert "外" not in narration and "语" not in narration
