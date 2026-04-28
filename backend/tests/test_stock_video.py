from __future__ import annotations

import asyncio
from collections.abc import Callable
from typing import Any

import httpx
import pytest

from app.routers.compose import _validate_stock_video_url
from app.stock_video import archive_org, nasa, pexels, pixabay, wikimedia
from app.stock_video.search import search_stock_videos
from app.stock_video.types import StockVideoSearchQuery, StockVideoSourceKeys


def _client(handler: Callable[[httpx.Request], httpx.Response]) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.MockTransport(handler), timeout=5.0)


def _run(coro: Any) -> Any:
    return asyncio.run(coro)


# ---------------------------------------------------------------------------
# Pexels
# ---------------------------------------------------------------------------


def test_pexels_picks_highest_resolution_mp4() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert "api.pexels.com" in request.url.host
        assert request.headers["Authorization"] == "pex-key"
        assert request.url.params["query"] == "sunset"
        return httpx.Response(
            200,
            json={
                "videos": [
                    {
                        "id": 1,
                        "duration": 7,
                        "url": "https://pexels.com/video/1",
                        "user": {"name": "Alice"},
                        "video_pictures": [{"picture": "https://thumb/1.jpg"}],
                        "video_files": [
                            {
                                "file_type": "video/mp4",
                                "link": "https://cdn/low.mp4",
                                "width": 640,
                                "height": 1136,
                            },
                            {
                                "file_type": "video/mp4",
                                "link": "https://cdn/hi.mp4",
                                "width": 1080,
                                "height": 1920,
                            },
                        ],
                    }
                ]
            },
        )

    query = StockVideoSearchQuery(query="sunset", orientation="portrait")
    async def run() -> list:
        async with _client(handler) as c:
            return await pexels.search(query, "pex-key", client=c)

    clips = _run(run())
    assert len(clips) == 1
    clip = clips[0]
    assert clip.source == "pexels"
    # picked the 1080x1920 variant, not the 640 one
    assert clip.download_url == "https://cdn/hi.mp4"
    assert clip.width == 1080
    assert clip.height == 1920
    assert clip.duration_seconds == 7.0
    assert clip.author == "Alice"
    assert clip.thumb_url == "https://thumb/1.jpg"


def test_pexels_min_duration_filter() -> None:
    def handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "videos": [
                    {
                        "id": 1,
                        "duration": 2,
                        "video_files": [
                            {
                                "file_type": "video/mp4",
                                "link": "https://cdn/short.mp4",
                                "width": 1920,
                                "height": 1080,
                            }
                        ],
                    },
                    {
                        "id": 2,
                        "duration": 10,
                        "video_files": [
                            {
                                "file_type": "video/mp4",
                                "link": "https://cdn/long.mp4",
                                "width": 1920,
                                "height": 1080,
                            }
                        ],
                    },
                ]
            },
        )

    query = StockVideoSearchQuery(query="x", min_duration=5.0)
    async def run() -> list:
        async with _client(handler) as c:
            return await pexels.search(query, "k", client=c)

    clips = _run(run())
    assert [c.id for c in clips] == ["2"]


# ---------------------------------------------------------------------------
# Pixabay
# ---------------------------------------------------------------------------


def test_pixabay_picks_first_available_size() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert "pixabay.com" in request.url.host
        assert request.url.params["key"] == "pix-key"
        # We requested a vertical orientation; make sure the mapping is right.
        assert request.url.params["orientation"] == "vertical"
        return httpx.Response(
            200,
            json={
                "hits": [
                    {
                        "id": 42,
                        "tags": "beach, ocean",
                        "duration": 8,
                        "user": "Bob",
                        "picture_id": "abc",
                        "pageURL": "https://pixabay.com/videos/42",
                        "videos": {
                            # Caller should skip ``large`` (empty URL) and pick ``medium``.
                            "large": {"url": "", "width": 0, "height": 0},
                            "medium": {
                                "url": "https://cdn/med.mp4",
                                "width": 720,
                                "height": 1280,
                                "thumbnail": "https://cdn/m.jpg",
                            },
                            "small": {"url": "https://cdn/small.mp4"},
                        },
                    }
                ]
            },
        )

    query = StockVideoSearchQuery(query="beach", orientation="portrait")
    async def run() -> list:
        async with _client(handler) as c:
            return await pixabay.search(query, "pix-key", client=c)

    clips = _run(run())
    assert len(clips) == 1
    clip = clips[0]
    assert clip.download_url == "https://cdn/med.mp4"
    assert clip.author == "Bob"
    assert "vimeocdn.com/video/abc_" in clip.thumb_url


# ---------------------------------------------------------------------------
# Archive.org
# ---------------------------------------------------------------------------


def test_archive_org_picks_h264_mp4_derivative() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path.endswith("/advancedsearch.php"):
            return httpx.Response(
                200,
                json={
                    "response": {
                        "docs": [
                            {
                                "identifier": "cool-film",
                                "title": "Cool Film",
                                "creator": "Archivist",
                                "runtime": "00:00:15",
                            }
                        ]
                    }
                },
            )
        if path.startswith("/metadata/"):
            return httpx.Response(
                200,
                json={
                    "files": [
                        {"name": "orig.avi", "size": "9999"},
                        {
                            "name": "derivative.mp4",
                            "format": "512Kb MPEG4",
                            "size": "500000",
                            "length": "15",
                        },
                        {
                            "name": "hd.mp4",
                            "format": "h.264",
                            "size": "1500000",
                            "length": "15",
                            "width": "1280",
                            "height": "720",
                        },
                    ]
                },
            )
        return httpx.Response(404)

    query = StockVideoSearchQuery(query="archive", per_page=1)
    async def run() -> list:
        async with _client(handler) as c:
            return await archive_org.search(query, client=c)

    clips = _run(run())
    assert len(clips) == 1
    assert clips[0].download_url.endswith("/hd.mp4")
    assert clips[0].source == "archive_org"
    assert clips[0].duration_seconds == 15.0


# ---------------------------------------------------------------------------
# Wikimedia
# ---------------------------------------------------------------------------


def test_wikimedia_filters_by_orientation() -> None:
    def handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "query": {
                    "pages": {
                        "1": {
                            "pageid": 1,
                            "title": "File:Landscape.webm",
                            "imageinfo": [
                                {
                                    "mime": "video/webm",
                                    "url": "https://upload.wiki/L.webm",
                                    "thumburl": "https://thumb/L.jpg",
                                    "descriptionurl": "https://commons.wiki/L",
                                    "width": 1920,
                                    "height": 1080,
                                    "metadata": [{"name": "length", "value": "12"}],
                                }
                            ],
                        },
                        "2": {
                            "pageid": 2,
                            "title": "File:Portrait.mp4",
                            "imageinfo": [
                                {
                                    "mime": "video/mp4",
                                    "url": "https://upload.wiki/P.mp4",
                                    "width": 720,
                                    "height": 1280,
                                    "metadata": [{"name": "length", "value": "8"}],
                                }
                            ],
                        },
                    }
                }
            },
        )

    query = StockVideoSearchQuery(query="city", orientation="portrait")
    async def run() -> list:
        async with _client(handler) as c:
            return await wikimedia.search(query, client=c)

    clips = _run(run())
    # Only the portrait page should survive the orientation filter.
    assert [c.id for c in clips] == ["2"]


# ---------------------------------------------------------------------------
# NASA
# ---------------------------------------------------------------------------


def test_nasa_resolves_asset_manifest() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path.endswith("/search"):
            return httpx.Response(
                200,
                json={
                    "collection": {
                        "items": [
                            {
                                "data": [
                                    {
                                        "nasa_id": "apollo-11",
                                        "title": "Moon landing",
                                        "center": "KSC",
                                    }
                                ],
                                "links": [
                                    {
                                        "rel": "preview",
                                        "href": "https://nasa/thumb.jpg",
                                    }
                                ],
                            }
                        ]
                    }
                },
            )
        if path.startswith("/asset/"):
            return httpx.Response(
                200,
                json={
                    "collection": {
                        "items": [
                            {"href": "https://nasa/apollo-11~small.mp4"},
                            {"href": "https://nasa/apollo-11~orig.mp4"},
                            {"href": "https://nasa/apollo-11~medium.mp4"},
                        ]
                    }
                },
            )
        return httpx.Response(404)

    query = StockVideoSearchQuery(query="moon", per_page=1)
    async def run() -> list:
        async with _client(handler) as c:
            return await nasa.search(query, client=c)

    clips = _run(run())
    assert len(clips) == 1
    # Should prefer the ``~orig`` variant over smaller ones.
    assert clips[0].download_url.endswith("~orig.mp4")


# ---------------------------------------------------------------------------
# Unified search
# ---------------------------------------------------------------------------


def test_search_auto_interleaves_sources_and_handles_missing_keys() -> None:
    """'auto' without Pexels/Pixabay keys should still return Wikimedia/NASA/
    Archive.org results and report 'unavailable' for the keyed sources."""

    def handler(request: httpx.Request) -> httpx.Response:
        host = request.url.host
        if host == "commons.wikimedia.org":
            return httpx.Response(
                200,
                json={
                    "query": {
                        "pages": {
                            "1": {
                                "pageid": 1,
                                "title": "File:W1.webm",
                                "imageinfo": [
                                    {
                                        "mime": "video/webm",
                                        "url": "https://w/1.webm",
                                        "width": 1920,
                                        "height": 1080,
                                        "metadata": [],
                                    }
                                ],
                            }
                        }
                    }
                },
            )
        if host == "archive.org":
            if request.url.path.endswith("/advancedsearch.php"):
                return httpx.Response(
                    200,
                    json={
                        "response": {
                            "docs": [
                                {
                                    "identifier": "A1",
                                    "title": "A1",
                                    "runtime": "0:30",
                                }
                            ]
                        }
                    },
                )
            return httpx.Response(
                200,
                json={
                    "files": [
                        {
                            "name": "A1.mp4",
                            "format": "h.264",
                            "size": "1000",
                            "length": "30",
                        }
                    ]
                },
            )
        if host == "images-api.nasa.gov":
            if request.url.path.endswith("/search"):
                return httpx.Response(
                    200,
                    json={
                        "collection": {
                            "items": [
                                {
                                    "data": [{"nasa_id": "N1", "title": "N1"}],
                                    "links": [],
                                }
                            ]
                        }
                    },
                )
            return httpx.Response(
                200,
                json={"collection": {"items": [{"href": "https://nasa/N1~orig.mp4"}]}},
            )
        return httpx.Response(404)

    query = StockVideoSearchQuery(query="earth", per_page=10)
    async def run() -> tuple:
        async with _client(handler) as c:
            return await search_stock_videos(
                query=query,
                selection="auto",
                keys=StockVideoSourceKeys(),  # no Pexels/Pixabay keys
                client=c,
            )

    clips, statuses = _run(run())
    # Merged results should contain one from each keyless source.
    sources = {c.source for c in clips}
    assert {"archive_org", "wikimedia", "nasa"} <= sources
    status_by = {s.source: s for s in statuses}
    assert status_by["pexels"].available is False
    assert status_by["pixabay"].available is False
    assert status_by["archive_org"].available is True
    assert status_by["archive_org"].ok is True
    assert status_by["wikimedia"].ok is True
    assert status_by["nasa"].ok is True


# ---------------------------------------------------------------------------
# SSRF guard on compose-time stock video download
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "bad_url",
    [
        "file:///etc/passwd",
        "gopher://127.0.0.1:25/",
        "ftp://example.com/video.mp4",
        "javascript:alert(1)",
        # Scheme only.
        "https://",
        # No scheme.
        "example.com/video.mp4",
    ],
)
def test_validate_stock_video_url_rejects_bad_schemes(bad_url: str) -> None:
    with pytest.raises(RuntimeError):
        _validate_stock_video_url(bad_url)


@pytest.mark.parametrize(
    "private_host_url",
    [
        "http://127.0.0.1/admin",
        "http://localhost:8000/",
        "http://169.254.169.254/latest/meta-data/",
        "http://10.0.0.5/internal",
        "http://192.168.1.1/router",
        "http://[::1]/",
    ],
)
def test_validate_stock_video_url_rejects_private_hosts(private_host_url: str) -> None:
    with pytest.raises(RuntimeError):
        _validate_stock_video_url(private_host_url)


def test_validate_stock_video_url_accepts_public_https() -> None:
    # Pexels CDN — a concrete address that should never be private.
    _validate_stock_video_url("https://videos.pexels.com/video-files/123/abc.mp4")


def test_search_single_source_errors_are_isolated() -> None:
    """If one source throws, other sources still return successfully."""

    def handler(request: httpx.Request) -> httpx.Response:
        host = request.url.host
        if host == "commons.wikimedia.org":
            return httpx.Response(500, text="boom")
        if host == "archive.org":
            if request.url.path.endswith("/advancedsearch.php"):
                return httpx.Response(
                    200,
                    json={
                        "response": {
                            "docs": [{"identifier": "A1", "title": "A1", "runtime": "0:30"}]
                        }
                    },
                )
            return httpx.Response(
                200,
                json={"files": [{"name": "A1.mp4", "format": "h.264", "size": "1"}]},
            )
        if host == "images-api.nasa.gov":
            if request.url.path.endswith("/search"):
                return httpx.Response(
                    200,
                    json={
                        "collection": {
                            "items": [
                                {"data": [{"nasa_id": "N1", "title": "N1"}], "links": []}
                            ]
                        }
                    },
                )
            return httpx.Response(
                200,
                json={"collection": {"items": [{"href": "https://nasa/N1.mp4"}]}},
            )
        return httpx.Response(404)

    async def run() -> tuple:
        async with _client(handler) as c:
            return await search_stock_videos(
                query=StockVideoSearchQuery(query="x"),
                selection="auto",
                keys=StockVideoSourceKeys(),
                client=c,
            )

    clips, statuses = _run(run())
    by_source = {s.source: s for s in statuses}
    assert by_source["wikimedia"].ok is False
    assert by_source["wikimedia"].note  # error message captured
    assert by_source["archive_org"].ok is True
    assert by_source["nasa"].ok is True
    # We still got results from the two healthy sources.
    assert any(c.source == "archive_org" for c in clips)
    assert any(c.source == "nasa" for c in clips)
