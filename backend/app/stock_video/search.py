"""Unified search across every stock-video source.

The frontend calls into this module via ``/api/stock-video/search``. Callers
pick one source (``pexels``/``pixabay``/``archive_org``/``wikimedia``/``nasa``)
or ``auto`` — in which case we fan out across every source the caller has
credentials for, merge the results in a stable interleave so the picker grid
isn't dominated by a single source, and return.

Individual source failures never bubble up: if one API is down or rate-
limited, its results are dropped from the merged list and the caller gets a
warning in ``StockSourceStatus`` but still sees whatever other sources
returned.
"""

from __future__ import annotations

import asyncio
from typing import Literal

import httpx
from pydantic import BaseModel

from app.stock_video import archive_org, nasa, pexels, pixabay, wikimedia
from app.stock_video.types import (
    StockSource,
    StockVideoClip,
    StockVideoSearchQuery,
    StockVideoSourceKeys,
)

Selection = Literal["auto", "pexels", "pixabay", "archive_org", "wikimedia", "nasa"]


class StockSourceStatus(BaseModel):
    """Per-source status line for the UI.

    ``ok`` is ``True`` if the source ran and returned at least zero results
    without raising. ``note`` explains why a source was skipped or failed.
    """

    source: StockSource
    available: bool  # could the source even be attempted (has key if needed)
    ok: bool = False
    count: int = 0
    note: str | None = None


def available_sources(keys: StockVideoSourceKeys) -> list[StockSourceStatus]:
    """Return one status per source describing whether it's usable right now."""
    return [
        StockSourceStatus(
            source="pexels",
            available=bool(keys.pexels),
            note=None if keys.pexels else "Belum ada API key Pexels di Settings.",
        ),
        StockSourceStatus(
            source="pixabay",
            available=bool(keys.pixabay),
            note=None if keys.pixabay else "Belum ada API key Pixabay di Settings.",
        ),
        StockSourceStatus(source="archive_org", available=True),
        StockSourceStatus(source="wikimedia", available=True),
        StockSourceStatus(source="nasa", available=True),
    ]


async def _run_pexels(
    query: StockVideoSearchQuery, keys: StockVideoSourceKeys, client: httpx.AsyncClient
) -> list[StockVideoClip]:
    if not keys.pexels:
        return []
    return await pexels.search(query, keys.pexels, client=client)


async def _run_pixabay(
    query: StockVideoSearchQuery, keys: StockVideoSourceKeys, client: httpx.AsyncClient
) -> list[StockVideoClip]:
    if not keys.pixabay:
        return []
    return await pixabay.search(query, keys.pixabay, client=client)


_RUNNERS = {
    "pexels": _run_pexels,
    "pixabay": _run_pixabay,
    "archive_org": lambda q, _k, c: archive_org.search(q, client=c),
    "wikimedia": lambda q, _k, c: wikimedia.search(q, client=c),
    "nasa": lambda q, _k, c: nasa.search(q, client=c),
}


def _interleave(buckets: list[list[StockVideoClip]]) -> list[StockVideoClip]:
    """Round-robin merge so the first page of 'auto' shows something from
    each source rather than, say, 30 Pexels clips before the first NASA hit.
    """
    out: list[StockVideoClip] = []
    idx = 0
    while True:
        progressed = False
        for bucket in buckets:
            if idx < len(bucket):
                out.append(bucket[idx])
                progressed = True
        if not progressed:
            break
        idx += 1
    return out


async def search_stock_videos(
    *,
    query: StockVideoSearchQuery,
    selection: Selection,
    keys: StockVideoSourceKeys,
    client: httpx.AsyncClient | None = None,
) -> tuple[list[StockVideoClip], list[StockSourceStatus]]:
    """Run the requested sources in parallel and merge their results.

    Returns ``(clips, statuses)`` — clips are in interleaved source order
    for ``auto``, or single-source order otherwise. ``statuses`` always
    contains one entry per canonical source so the frontend can show a
    "Wikimedia: 0 hasil" chip even when wikimedia returned nothing.
    """
    targets: list[StockSource]
    if selection == "auto":
        targets = ["pexels", "pixabay", "archive_org", "wikimedia", "nasa"]
    else:
        targets = [selection]

    created_client = client is None
    client = client or httpx.AsyncClient(
        timeout=20.0, headers={"User-Agent": "DrisStudioAI/0.1 (+stock-video-search)"}
    )
    statuses_by_source: dict[StockSource, StockSourceStatus] = {
        s.source: s for s in available_sources(keys)
    }
    try:
        tasks: dict[StockSource, asyncio.Task[list[StockVideoClip]]] = {}
        for src in targets:
            if not statuses_by_source[src].available:
                continue
            runner = _RUNNERS[src]
            tasks[src] = asyncio.create_task(runner(query, keys, client))

        buckets: dict[StockSource, list[StockVideoClip]] = {}
        for src, task in tasks.items():
            try:
                buckets[src] = await task
            except Exception as exc:  # noqa: BLE001
                statuses_by_source[src].ok = False
                statuses_by_source[src].note = str(exc)[:200]
                buckets[src] = []
            else:
                statuses_by_source[src].ok = True
                statuses_by_source[src].count = len(buckets[src])
    finally:
        if created_client:
            await client.aclose()

    ordered = targets if selection == "auto" else [selection]
    merged = _interleave([buckets.get(s, []) for s in ordered])
    # Trim to the caller's per_page limit so 'auto' doesn't return 5x per_page.
    merged = merged[: query.per_page]
    return merged, list(statuses_by_source.values())
