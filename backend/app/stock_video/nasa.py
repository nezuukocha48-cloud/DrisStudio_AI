"""NASA Image and Video Library adapter.

Docs: https://images.nasa.gov / https://api.nasa.gov/api.html#image-library

Everything hosted on images-api.nasa.gov is in the public domain (NASA is a
U.S. federal agency, images/videos produced by it are not copyrighted in the
United States). API is keyless and CORS-enabled.

Flow: call ``/search?media_type=video`` for candidate collections, then
``/asset/{nasa_id}`` to enumerate actual media URLs for each result.
"""

from __future__ import annotations

from typing import Any

import httpx

from app.stock_video.types import StockVideoClip, StockVideoSearchQuery

SEARCH_URL = "https://images-api.nasa.gov/search"
ASSET_URL = "https://images-api.nasa.gov/asset/{nasa_id}"
DETAIL_URL = "https://images.nasa.gov/details/{nasa_id}"

# Prefer the highest-bitrate variant NASA publishes; these are the patterns
# that show up in their asset manifests, in descending quality.
_VARIANT_PREFERENCE = ("~orig.mp4", "~large.mp4", "~medium.mp4", "~small.mp4", ".mp4")


def _pick_asset(items: list[dict[str, Any]]) -> str:
    urls = [it.get("href") for it in items if isinstance(it.get("href"), str)]
    mp4s = [u for u in urls if u and u.lower().endswith(".mp4")]
    if not mp4s:
        return ""
    for suffix in _VARIANT_PREFERENCE:
        for u in mp4s:
            if u.endswith(suffix):
                return u
    return mp4s[0]


async def search(
    query: StockVideoSearchQuery, *, client: httpx.AsyncClient | None = None
) -> list[StockVideoClip]:
    params: dict[str, Any] = {
        "q": query.query,
        "media_type": "video",
        "page_size": max(1, min(100, query.per_page)),
    }
    created_client = client is None
    client = client or httpx.AsyncClient(timeout=20.0)
    try:
        resp = await client.get(SEARCH_URL, params=params)
        resp.raise_for_status()
        data = resp.json()
        items = ((data.get("collection") or {}).get("items") or [])

        out: list[StockVideoClip] = []
        for item in items[: query.per_page]:
            meta_list = item.get("data") or []
            meta = meta_list[0] if meta_list else {}
            nasa_id = meta.get("nasa_id")
            if not nasa_id:
                continue

            try:
                asset_resp = await client.get(ASSET_URL.format(nasa_id=nasa_id))
                asset_resp.raise_for_status()
                asset_items = (
                    (asset_resp.json().get("collection") or {}).get("items") or []
                )
            except httpx.HTTPError:
                continue
            download_url = _pick_asset(asset_items)
            if not download_url:
                continue

            # A single 720p thumbnail comes back in the top-level search result.
            links = item.get("links") or []
            thumb_url = ""
            for link in links:
                if isinstance(link, dict) and link.get("rel") == "preview":
                    thumb_url = link.get("href") or ""
                    break

            out.append(
                StockVideoClip(
                    source="nasa",
                    id=str(nasa_id),
                    title=str(meta.get("title") or ""),
                    author=str(meta.get("center") or "NASA"),
                    download_url=download_url,
                    thumb_url=thumb_url,
                    preview_url=download_url,
                    width=0,  # NASA doesn't expose dimensions in manifest
                    height=0,
                    duration_seconds=0.0,
                    source_page_url=DETAIL_URL.format(nasa_id=nasa_id),
                )
            )
        # NASA asset manifests don't include duration; skip the min_duration
        # filter rather than drop every result.
        return out
    finally:
        if created_client:
            await client.aclose()
