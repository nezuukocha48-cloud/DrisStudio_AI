"""Pexels Videos adapter.

Docs: https://www.pexels.com/api/documentation/#videos

Needs a user-supplied API key (free). We request up to ``per_page`` videos,
filter by orientation when asked, and pick the largest file for download so
the compose step doesn't waste time re-downscaling mobile-quality clips.
"""

from __future__ import annotations

from typing import Any

import httpx

from app.stock_video.types import StockVideoClip, StockVideoSearchQuery

API_URL = "https://api.pexels.com/videos/search"


def _best_video_file(files: list[dict[str, Any]]) -> dict[str, Any] | None:
    """Pick the highest-resolution MP4 from a Pexels ``video_files`` array."""
    mp4s = [f for f in files if (f.get("file_type") or "").lower() == "video/mp4"]
    if not mp4s:
        mp4s = files  # last-resort fallback
    if not mp4s:
        return None
    return max(mp4s, key=lambda f: int(f.get("width") or 0) * int(f.get("height") or 0))


def _best_thumb(pictures: list[dict[str, Any]], video_url_fallback: str) -> str:
    if pictures:
        # `picture` entries are already CDN-hosted JPEGs; Pexels sorts by ID
        # so just pick the first.
        return pictures[0].get("picture") or video_url_fallback
    return video_url_fallback


async def search(
    query: StockVideoSearchQuery, api_key: str, *, client: httpx.AsyncClient | None = None
) -> list[StockVideoClip]:
    params: dict[str, Any] = {
        "query": query.query,
        "per_page": max(1, min(80, query.per_page)),
    }
    if query.orientation in ("portrait", "landscape", "square"):
        params["orientation"] = query.orientation

    headers = {"Authorization": api_key}
    created_client = client is None
    client = client or httpx.AsyncClient(timeout=15.0)
    try:
        resp = await client.get(API_URL, params=params, headers=headers)
    finally:
        if created_client:
            await client.aclose()
    resp.raise_for_status()
    data = resp.json()

    out: list[StockVideoClip] = []
    for v in data.get("videos", []):
        duration = float(v.get("duration") or 0.0)
        if duration and query.min_duration and duration < query.min_duration:
            continue
        files = v.get("video_files") or []
        best = _best_video_file(files)
        if not best or not best.get("link"):
            continue
        pictures = v.get("video_pictures") or []
        thumb = _best_thumb(pictures, best["link"])
        out.append(
            StockVideoClip(
                source="pexels",
                id=str(v.get("id") or ""),
                title="",  # Pexels doesn't carry per-video titles
                author=(v.get("user") or {}).get("name") or "",
                download_url=best["link"],
                thumb_url=thumb,
                preview_url=best["link"],
                width=int(best.get("width") or 0),
                height=int(best.get("height") or 0),
                duration_seconds=duration,
                source_page_url=v.get("url") or "",
            )
        )
    return out
