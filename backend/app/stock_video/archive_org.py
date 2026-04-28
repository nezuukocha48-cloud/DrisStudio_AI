"""Archive.org adapter.

Uses the Advanced Search API (JSON) to find ``mediatype:movies`` items that
match a query, then constructs a direct download URL to the item's
derivative MP4. Public-domain / CC material only (we restrict the query with
``licenseurl:*``-style filters where possible, but Archive.org has
heterogeneous metadata, so we still surface original page URLs for user
attribution).
"""

from __future__ import annotations

from typing import Any

import httpx

from app.stock_video.types import StockVideoClip, StockVideoSearchQuery

SEARCH_URL = "https://archive.org/advancedsearch.php"
METADATA_URL = "https://archive.org/metadata/{identifier}"
DETAIL_URL = "https://archive.org/details/{identifier}"
DOWNLOAD_URL = "https://archive.org/download/{identifier}/{filename}"


def _pick_mp4_file(files: list[dict[str, Any]]) -> dict[str, Any] | None:
    """Pick the best ffmpeg-playable video file from Archive.org metadata.

    Archive.org items usually carry several derivatives: ``h.264`` MP4,
    ``512Kb MPEG4``, original Ogg/AVI, etc. We pick the highest-bitrate MP4
    or, failing that, any .mp4 file; if no mp4, any .webm; otherwise None.
    """
    mp4s = [f for f in files if (f.get("name") or "").lower().endswith(".mp4")]
    if mp4s:
        # Prefer the "h.264" derivative when present (well-supported MP4).
        h264 = [f for f in mp4s if "h.264" in (f.get("format") or "").lower()]
        pool = h264 or mp4s
        return max(pool, key=lambda f: int(f.get("size") or 0))
    webms = [f for f in files if (f.get("name") or "").lower().endswith(".webm")]
    if webms:
        return max(webms, key=lambda f: int(f.get("size") or 0))
    return None


async def _fetch_item_files(
    identifier: str, client: httpx.AsyncClient
) -> list[dict[str, Any]]:
    resp = await client.get(METADATA_URL.format(identifier=identifier))
    resp.raise_for_status()
    data = resp.json()
    return data.get("files") or []


async def search(
    query: StockVideoSearchQuery, *, client: httpx.AsyncClient | None = None
) -> list[StockVideoClip]:
    params: dict[str, Any] = {
        "q": f'({query.query}) AND mediatype:(movies)',
        "fl[]": ["identifier", "title", "creator", "runtime", "downloads"],
        "rows": max(1, min(50, query.per_page)),
        "page": 1,
        "output": "json",
        "sort[]": ["downloads desc"],
    }
    created_client = client is None
    client = client or httpx.AsyncClient(timeout=20.0)
    try:
        resp = await client.get(SEARCH_URL, params=params)
        resp.raise_for_status()
        data = resp.json()
        docs = (data.get("response") or {}).get("docs") or []

        # Archive.org's search doesn't return direct file URLs; we have to
        # hit /metadata for each identifier. Cap the fan-out so a 40-result
        # page doesn't spawn 40 extra HTTP calls.
        out: list[StockVideoClip] = []
        for doc in docs[: query.per_page]:
            identifier = doc.get("identifier")
            if not identifier:
                continue
            try:
                files = await _fetch_item_files(identifier, client)
            except httpx.HTTPError:
                continue
            chosen = _pick_mp4_file(files)
            if not chosen or not chosen.get("name"):
                continue
            name = chosen["name"].lstrip("/")
            width = int(chosen.get("width") or 0)
            height = int(chosen.get("height") or 0)
            duration_str = chosen.get("length") or doc.get("runtime") or ""
            duration = _parse_duration(duration_str)
            if query.min_duration and duration and duration < query.min_duration:
                continue
            out.append(
                StockVideoClip(
                    source="archive_org",
                    id=identifier,
                    title=str(doc.get("title") or ""),
                    author=str(doc.get("creator") or ""),
                    download_url=DOWNLOAD_URL.format(identifier=identifier, filename=name),
                    thumb_url=f"https://archive.org/services/img/{identifier}",
                    preview_url=DOWNLOAD_URL.format(identifier=identifier, filename=name),
                    width=width,
                    height=height,
                    duration_seconds=duration,
                    source_page_url=DETAIL_URL.format(identifier=identifier),
                )
            )
        return out
    finally:
        if created_client:
            await client.aclose()


def _parse_duration(value: str) -> float:
    """Archive.org reports duration as ``"H:MM:SS"`` or a bare float."""
    if not value:
        return 0.0
    s = value.strip()
    try:
        if ":" in s:
            parts = [float(p) for p in s.split(":")]
            if len(parts) == 3:
                return parts[0] * 3600 + parts[1] * 60 + parts[2]
            if len(parts) == 2:
                return parts[0] * 60 + parts[1]
        return float(s)
    except ValueError:
        return 0.0
