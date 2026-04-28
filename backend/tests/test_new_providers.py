from __future__ import annotations

import asyncio
from collections.abc import Callable
from typing import Any

import httpx

from app.providers import get_provider
from app.providers.fal import FalProvider
from app.providers.mistral import MistralProvider
from app.providers.together import TogetherProvider
from app.providers.xai import XAIProvider
from app.schemas import ProviderConfig


def _run(coro: Any) -> Any:
    return asyncio.run(coro)


def _patch_client(
    provider: Any,
    handler: Callable[[httpx.Request], httpx.Response],
) -> None:
    def factory(timeout: float = 120.0) -> httpx.AsyncClient:
        return httpx.AsyncClient(transport=httpx.MockTransport(handler), timeout=timeout)

    provider._client = factory


def test_registry_has_new_providers() -> None:
    """Newly-registered providers resolve through the public get_provider()."""
    assert isinstance(
        get_provider(ProviderConfig(provider="xai", api_key="x")), XAIProvider
    )
    assert isinstance(
        get_provider(ProviderConfig(provider="mistral", api_key="x")), MistralProvider
    )
    assert isinstance(
        get_provider(ProviderConfig(provider="together", api_key="x")), TogetherProvider
    )
    assert isinstance(
        get_provider(ProviderConfig(provider="fal", api_key="x")), FalProvider
    )


def test_xai_defaults_to_x_ai_base_url() -> None:
    p = XAIProvider(ProviderConfig(provider="xai", api_key="sk"))
    assert p._base_url == "https://api.x.ai/v1"
    assert p._supports_text is True
    assert p._supports_image is False


def test_mistral_defaults() -> None:
    p = MistralProvider(ProviderConfig(provider="mistral", api_key="sk"))
    assert p._base_url == "https://api.mistral.ai/v1"
    assert p._supports_text is True


def test_together_supports_text_and_image() -> None:
    p = TogetherProvider(ProviderConfig(provider="together", api_key="sk"))
    assert p._base_url == "https://api.together.xyz/v1"
    assert p._supports_text is True
    assert p._supports_image is True


def test_custom_subclasses_inherit_generate_image() -> None:
    """Any CustomOpenAICompatibleProvider subclass with _supports_image=True
    hits /images/generations via the shared helper. Together AI exercises the
    full path end-to-end against a mock."""
    provider = TogetherProvider(ProviderConfig(provider="together", api_key="sk"))

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path.endswith("/images/generations")
        body = request.read()
        assert b"red dot" in body
        return httpx.Response(
            200,
            json={"data": [{"b64_json": "aGVsbG8="}]},
        )

    _patch_client(provider, handler)
    image_bytes, mime = _run(provider.generate_image("a red dot", aspect_ratio="9:16"))
    assert mime == "image/png"
    assert image_bytes == b"hello"


def test_custom_generate_image_refuses_when_unsupported() -> None:
    """Non-image CustomOpenAICompatible subclasses raise NotImplementedError
    (protects against accidental calls when capability flag is off)."""
    provider = MistralProvider(ProviderConfig(provider="mistral", api_key="sk"))

    try:
        _run(provider.generate_image("hi"))
    except NotImplementedError:
        pass
    else:
        raise AssertionError("MistralProvider should not support image generation")


def test_fal_probe_auth_failure() -> None:
    """Bad key → 401 on the probe status check → supported=False."""
    p = FalProvider(ProviderConfig(provider="fal", api_key="bad"))

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, text="unauthorized")

    _patch_client(p, handler)
    result = _run(p.probe())

    assert result["image"].supported is False
    assert "401" in (result["image"].note or "")


def test_fal_probe_accepts_404_as_ok() -> None:
    """fal returns 404 for unknown request ids; we treat that as auth-OK."""
    p = FalProvider(ProviderConfig(provider="fal", api_key="good"))

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(404, text="no such request")

    _patch_client(p, handler)
    result = _run(p.probe())

    assert result["image"].supported is True
    assert result["image"].models


def test_fal_generate_image_sync_inline() -> None:
    """Schnell-style responses return `images` inline on the submit call."""
    p = FalProvider(ProviderConfig(provider="fal", api_key="good"))

    def handler(request: httpx.Request) -> httpx.Response:
        if request.method == "POST":
            assert request.headers["Authorization"].startswith("Key ")
            return httpx.Response(
                200, json={"images": [{"url": "https://cdn.fal.ai/out.png"}]}
            )
        if request.url.host == "cdn.fal.ai":
            return httpx.Response(200, content=b"PNGDATA", headers={"content-type": "image/png"})
        return httpx.Response(404)

    _patch_client(p, handler)
    data, mime = _run(p.generate_image("a cat", aspect_ratio="9:16"))
    assert data == b"PNGDATA"
    assert mime == "image/png"


def test_fal_generate_image_queue_polling() -> None:
    """When the submit response contains status_url/response_url, the provider
    polls until COMPLETED and then fetches the final result."""
    p = FalProvider(ProviderConfig(provider="fal", api_key="good"))
    poll_count = {"n": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if request.method == "POST" and "requests" not in url:
            return httpx.Response(
                200,
                json={
                    "request_id": "abc",
                    "status_url": "https://queue.fal.run/fal-ai/flux/dev/requests/abc/status",
                    "response_url": "https://queue.fal.run/fal-ai/flux/dev/requests/abc",
                },
            )
        if url.endswith("/status"):
            poll_count["n"] += 1
            state = "IN_QUEUE" if poll_count["n"] < 2 else "COMPLETED"
            return httpx.Response(200, json={"status": state})
        if url.endswith("/abc"):
            return httpx.Response(
                200, json={"images": [{"url": "https://cdn.fal.ai/out.jpg"}]}
            )
        if request.url.host == "cdn.fal.ai":
            return httpx.Response(
                200, content=b"JPGDATA", headers={"content-type": "image/jpeg"}
            )
        return httpx.Response(404, text="unexpected")

    _patch_client(p, handler)
    data, mime = _run(p.generate_image("a dog", aspect_ratio="1:1"))
    assert data == b"JPGDATA"
    assert mime == "image/jpeg"
    assert poll_count["n"] >= 2
