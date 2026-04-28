"""Pixabay Videos adapter.

Docs: https://pixabay.com/api/docs/#api_video_search

Pixabay returns one top-level ``videos`` object per hit with multiple size
variants (``large``/``medium``/``small``/``tiny``). We prefer the largest
variant whose URL is actually populated.
"""

from __future__ import annotations

from typing import Any

import httpx

from app.stock_video.types import StockVideoClip, StockVideoSearchQuery

API_URL = "https://pixabay.com/api/videos/"

_SIZE_ORDER = ("large", "medium", "small", "tiny")


def _best_variant(variants: dict[str, Any]) -> dict[str, Any] | None:
    for size in _SIZE_ORDER:
        v = variants.get(size) or {}
        if v.get("url"):
            return v
    return None


async def search(
    query: StockVideoSearchQuery, api_key: str, *, client: httpx.AsyncClient | None = None
) -> list[StockVideoClip]:
    params: dict[str, Any] = {
        "key": api_key,
        "q": query.query,
        "per_page": max(3, min(200, query.per_page)),
        "safesearch": "true",
    }
    # Pixabay only exposes horizontal/vertical via orientation
    if query.orientation == "portrait":
        params["orientation"] = "vertical"
    elif query.orientation == "landscape":
        params["orientation"] = "horizontal"
    # "square" not supported directly; we'll post-filter if needed.

    created_client = client is None
    client = client or httpx.AsyncClient(timeout=15.0)
    try:
        resp = await client.get(API_URL, params=params)
    finally:
        if created_client:
            await client.aclose()
    resp.raise_for_status()
    data = resp.json()

    out: list[StockVideoClip] = []
    for hit in data.get("hits", []):
        duration = float(hit.get("duration") or 0.0)
        if duration and query.min_duration and duration < query.min_duration:
            continue
        videos = hit.get("videos") or {}
        best = _best_variant(videos)
        if not best:
            continue
        width = int(best.get("width") or 0)
        height = int(best.get("height") or 0)
        if query.orientation == "square" and width and height and abs(width - height) > 40:
            # Drop clearly non-square results when caller asked for square.
            continue
        picture_id = hit.get("picture_id") or ""
        thumb_url = (
            f"https://i.vimeocdn.com/video/{picture_id}_295x166.jpg"
            if picture_id
            else (best.get("thumbnail") or "")
        )
        out.append(
            StockVideoClip(
                source="pixabay",
                id=str(hit.get("id") or ""),
                title=hit.get("tags") or "",
                author=hit.get("user") or "",
                download_url=best["url"],
                thumb_url=thumb_url,
                preview_url=best["url"],
                width=width,
                height=height,
                duration_seconds=duration,
                source_page_url=hit.get("pageURL") or "",
            )
        )
    return out
