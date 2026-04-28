from __future__ import annotations

import asyncio
from collections.abc import Callable
from typing import Any

import httpx

from app.providers.custom import CustomOpenAICompatibleProvider
from app.schemas import ProviderConfig


def _make_provider(
    base_url: str = "https://api.example.com/v1",
    capabilities: list[str] | None = None,
) -> CustomOpenAICompatibleProvider:
    return CustomOpenAICompatibleProvider(
        ProviderConfig(
            provider="custom",
            api_key="sk-test",
            base_url=base_url,
            capabilities=capabilities,  # type: ignore[arg-type]
        )
    )


def _patch_client(
    provider: CustomOpenAICompatibleProvider,
    handler: Callable[[httpx.Request], httpx.Response],
) -> None:
    def factory(timeout: float = 120.0) -> httpx.AsyncClient:
        return httpx.AsyncClient(transport=httpx.MockTransport(handler), timeout=timeout)

    provider._client = factory  # type: ignore[method-assign]


def _run(coro: Any) -> Any:
    return asyncio.run(coro)


def test_probe_active_all_supported() -> None:
    """When all three OpenAI-compatible routes return 200, probe_active marks
    text / image / tts as supported and surfaces the models list."""
    provider = _make_provider()

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/models"):
            return httpx.Response(200, json={"data": [{"id": "gpt-test"}]})
        if request.url.path.endswith("/chat/completions"):
            return httpx.Response(200, json={"choices": [{"message": {"content": "ok"}}]})
        if request.url.path.endswith("/images/generations"):
            return httpx.Response(200, json={"data": [{"b64_json": "aGVsbG8="}]})
        if request.url.path.endswith("/audio/speech"):
            return httpx.Response(200, content=b"fake-mp3-bytes")
        return httpx.Response(404)

    _patch_client(provider, handler)
    result = _run(provider.probe_active())

    assert result["text"].supported is True
    assert result["image"].supported is True
    assert result["tts"].supported is True
    assert result["text"].models == ["gpt-test"]


def test_probe_active_text_only() -> None:
    """vLLM-style endpoint exposes only /chat/completions; image + tts 404."""
    provider = _make_provider()

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/models"):
            return httpx.Response(200, json={"data": [{"id": "llama-3"}]})
        if request.url.path.endswith("/chat/completions"):
            return httpx.Response(200, json={"choices": [{"message": {"content": "ok"}}]})
        return httpx.Response(404, text="Not Found")

    _patch_client(provider, handler)
    result = _run(provider.probe_active())

    assert result["text"].supported is True
    assert result["image"].supported is False
    assert result["tts"].supported is False
    assert "No /images/generations endpoint" in (result["image"].note or "")
    assert "No /audio/speech endpoint" in (result["tts"].note or "")


def test_probe_active_auth_failure() -> None:
    """401 on /chat/completions surfaces as supported=False with the error snippet."""
    provider = _make_provider()

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, text="invalid api key")

    _patch_client(provider, handler)
    result = _run(provider.probe_active())

    assert result["text"].supported is False
    assert "401" in (result["text"].note or "")


def test_probe_active_respects_hints() -> None:
    """When the user explicitly hints only ``text``, skip image + tts probes."""
    provider = _make_provider(capabilities=["text"])
    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request.url.path)
        if request.url.path.endswith("/models"):
            return httpx.Response(200, json={"data": []})
        if request.url.path.endswith("/chat/completions"):
            return httpx.Response(200, json={"choices": [{"message": {"content": "ok"}}]})
        return httpx.Response(500)

    _patch_client(provider, handler)
    result = _run(provider.probe_active())

    assert result["text"].supported is True
    assert result["image"].supported is False
    assert result["tts"].supported is False
    assert result["image"].note == "Skipped (not in hints)"
    assert not any(p.endswith("/images/generations") for p in calls)
    assert not any(p.endswith("/audio/speech") for p in calls)
