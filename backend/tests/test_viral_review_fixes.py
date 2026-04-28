"""Regression tests for the three Devin Review findings on PR #19.

1. SSRF in ``fetch_article`` — private IPs must be rejected.
2. Reddit ``lstrip("r/")`` corrupts subreddit names starting with ``r``.
3. Google News ``technology`` topic code was a duplicate of ``headlines``.
"""

from __future__ import annotations

import asyncio
from collections.abc import Coroutine

import pytest

from app.net_safety import UnsafeUrlError, validate_public_url
from app.viral.article import fetch_article
from app.viral.sources import _GOOGLE_TOPIC_SECTIONS, _google_news_url


def _run[T](coro: Coroutine[object, object, T]) -> T:
    return asyncio.run(coro)


# ---------------------------------------------------------------------------
# #1: SSRF guard
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(
    "url",
    [
        "http://localhost/admin",
        "http://127.0.0.1:8000/",
        "http://169.254.169.254/latest/meta-data/",  # AWS metadata
        "http://100.100.100.200/",  # Alibaba metadata
        "http://10.0.0.1/internal",
        "http://192.168.1.1/",
        "ftp://example.com/file",  # unsupported scheme
        "http:///no-host",  # missing netloc
    ],
)
def test_validate_public_url_rejects_unsafe(url: str) -> None:
    with pytest.raises(UnsafeUrlError):
        validate_public_url(url)


def test_fetch_article_rejects_private_ip() -> None:
    # The public ValueError wrapping is what routers/viral.py surfaces as
    # HTTP 400 to the client — confirm it fires before any network call.
    with pytest.raises(ValueError, match="tidak valid"):
        _run(fetch_article("http://127.0.0.1:8000/"))
    with pytest.raises(ValueError, match="tidak valid"):
        _run(fetch_article("http://169.254.169.254/latest/meta-data/"))


# ---------------------------------------------------------------------------
# #2: Reddit subreddit prefix stripping
# ---------------------------------------------------------------------------

def test_reddit_subreddit_name_not_corrupted() -> None:
    """Names starting with 'r' (the bug) and 'r/' (the intended stripping)
    must both round-trip to the correct subreddit.
    """
    import httpx

    from app.viral import sources as src
    from app.viral.types import ViralSearchQuery

    captured: list[str] = []

    class FakeClient:
        async def get(self, url: str, **kwargs: object) -> httpx.Response:
            captured.append(url)
            # Respond with an empty Reddit listing so the adapter exits cleanly.
            return httpx.Response(
                200,
                json={"data": {"children": []}},
                request=httpx.Request("GET", url),
            )

    _run(
        src.reddit(
            ViralSearchQuery(query="", topic="running", per_page=5),
            client=FakeClient(),  # type: ignore[arg-type]
        )
    )
    _run(
        src.reddit(
            ViralSearchQuery(query="", topic="r/running", per_page=5),
            client=FakeClient(),  # type: ignore[arg-type]
        )
    )
    _run(
        src.reddit(
            ViralSearchQuery(query="", topic="rust", per_page=5),
            client=FakeClient(),  # type: ignore[arg-type]
        )
    )

    # All three calls must hit /r/running (not /r/unning) and /r/rust
    # (not /r/ust). The adapter URL-encodes the subreddit name in the path.
    assert "/r/running/" in captured[0], (
        f"expected /r/running/ in first URL, got {captured[0]}"
    )
    assert "/r/running/" in captured[1], (
        f"expected /r/running/ in second URL, got {captured[1]}"
    )
    assert "/r/rust/" in captured[2], (
        f"expected /r/rust/ in third URL, got {captured[2]}"
    )


# ---------------------------------------------------------------------------
# #3: Google News topic codes
# ---------------------------------------------------------------------------

def test_google_news_topic_sections_are_unique() -> None:
    """Every named topic must map to a distinct section. The original bug
    duplicated ``headlines`` and ``technology`` to the same base64 code, so
    selecting "Technology" silently served the headlines feed. We switched
    to stable English section names; still assert uniqueness so a future
    edit can't re-introduce the collision.
    """
    non_empty = [v for v in _GOOGLE_TOPIC_SECTIONS.values() if v]
    assert len(non_empty) == len(set(non_empty)), (
        f"Google News topic sections contain duplicates: {_GOOGLE_TOPIC_SECTIONS}"
    )


def test_google_news_topic_url_routes_technology_correctly() -> None:
    url = _google_news_url(hl="id", gl="ID", ceid="ID:id", topic="technology")
    # Must hit the TECHNOLOGY section feed, not top headlines.
    assert "/headlines/section/topic/TECHNOLOGY" in url, url
    assert "BUSINESS" not in url, url


def test_google_news_unknown_topic_falls_back_to_headlines() -> None:
    """A free-form topic string that isn't in our section map should
    gracefully fall through to the plain top-stories feed rather than
    erroring or emitting ``/headlines/section/topic/``.
    """
    url = _google_news_url(hl="id", gl="ID", ceid="ID:id", topic="kuliner")
    assert "/headlines/section/topic/" not in url
    assert url.startswith("https://news.google.com/rss?")
