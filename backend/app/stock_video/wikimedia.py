"""Wikimedia Commons adapter.

Uses the MediaWiki action API to search for ``File:`` pages in the Commons
``filetype:video`` namespace, then fetches ``imageinfo`` to get the direct
download URL, dimensions, and duration. Everything on Commons is under a
free license (CC-BY, CC-BY-SA, CC0, or public domain) — the license varies
per file, so we surface ``source_page_url`` for attribution.
"""

from __future__ import annotations

from typing import Any

import httpx

from app.stock_video.types import StockVideoClip, StockVideoSearchQuery

API_URL = "https://commons.wikimedia.org/w/api.php"


async def search(
    query: StockVideoSearchQuery, *, client: httpx.AsyncClient | None = None
) -> list[StockVideoClip]:
    params: dict[str, Any] = {
        "action": "query",
        "format": "json",
        "generator": "search",
        "gsrsearch": f"{query.query} filetype:video",
        "gsrnamespace": 6,  # File:
        "gsrlimit": max(1, min(50, query.per_page)),
        "prop": "imageinfo",
        "iiprop": "url|size|mime|mediatype|metadata",
        "iiurlwidth": 640,
    }
    created_client = client is None
    client = client or httpx.AsyncClient(
        timeout=15.0, headers={"User-Agent": "DrisStudioAI/0.1 (+stock-video-search)"}
    )
    try:
        resp = await client.get(API_URL, params=params)
    finally:
        if created_client:
            await client.aclose()
    resp.raise_for_status()
    data = resp.json()
    pages = ((data.get("query") or {}).get("pages") or {})

    out: list[StockVideoClip] = []
    for page in pages.values():
        infos = page.get("imageinfo") or []
        if not infos:
            continue
        info = infos[0]
        mime = (info.get("mime") or "").lower()
        # Only keep things ffmpeg will likely decode without transcoding
        # gymnastics — .webm and .mp4 cover ~all of Commons' modern uploads.
        if not (mime.endswith("webm") or mime.endswith("mp4") or mime == "video/ogg"):
            continue
        duration = _duration_from_metadata(info.get("metadata") or [])
        if query.min_duration and duration and duration < query.min_duration:
            continue
        width = int(info.get("width") or 0)
        height = int(info.get("height") or 0)
        if query.orientation == "portrait" and width and height and width >= height:
            continue
        if query.orientation == "landscape" and width and height and height >= width:
            continue
        if query.orientation == "square" and width and height and abs(width - height) > 40:
            continue
        title = str(page.get("title") or "")
        out.append(
            StockVideoClip(
                source="wikimedia",
                id=str(page.get("pageid") or title),
                title=title.removeprefix("File:"),
                author="",  # Commons credits are on the file page; not worth scraping here.
                download_url=info.get("url") or "",
                thumb_url=info.get("thumburl") or info.get("url") or "",
                preview_url=info.get("url") or "",
                width=width,
                height=height,
                duration_seconds=duration,
                source_page_url=info.get("descriptionurl") or "",
            )
        )
    return [c for c in out if c.download_url]


def _duration_from_metadata(items: list[dict[str, Any]]) -> float:
    """Dig ``length``/``playtime_seconds`` out of MediaWiki's metadata list."""
    if not items:
        return 0.0
    for entry in items:
        name = (entry.get("name") or "").lower()
        if name in {"length", "playtime_seconds", "duration"}:
            try:
                return float(entry.get("value"))
            except (TypeError, ValueError):
                continue
    return 0.0
