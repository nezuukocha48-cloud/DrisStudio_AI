"""Unified fan-out search across every viral source.

Mirrors :mod:`app.stock_video.search`: the frontend calls a single
endpoint, passes a list of sources (empty = all), and we run them in
parallel. Per-source failures are swallowed into :class:`ViralSourceStatus`
so one flaky feed doesn't break the whole search.
"""

from __future__ import annotations

import asyncio

import httpx

from app.viral.sources import ALL_SOURCES, RUNNERS
from app.viral.types import (
    ViralArticle,
    ViralSearchQuery,
    ViralSource,
    ViralSourceStatus,
)


def _interleave(buckets: list[list[ViralArticle]]) -> list[ViralArticle]:
    """Round-robin merge so the list shows something from each source first.

    Identical to the stock-video interleave: column 0 then column 1, etc.
    Sources with fewer results naturally drop out of later rounds.
    """
    out: list[ViralArticle] = []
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


async def search_viral(
    *,
    query: ViralSearchQuery,
    sources: list[ViralSource],
    client: httpx.AsyncClient | None = None,
) -> tuple[list[ViralArticle], list[ViralSourceStatus]]:
    """Run the requested sources in parallel, return ``(articles, statuses)``.

    :param sources: empty list means "every supported source".
    :param client: optional shared httpx client. If absent, we build a
        short-lived one and clean it up before returning.
    """
    targets: list[ViralSource] = list(sources) if sources else list(ALL_SOURCES)

    created_client = client is None
    client = client or httpx.AsyncClient(
        timeout=15.0,
        headers={"User-Agent": "DrisStudioAI/0.1 (+viral-mode-search)"},
    )
    statuses: dict[ViralSource, ViralSourceStatus] = {
        s: ViralSourceStatus(source=s) for s in targets
    }
    try:
        tasks: dict[ViralSource, asyncio.Task[list[ViralArticle]]] = {}
        for src in targets:
            runner = RUNNERS.get(src)
            if runner is None:
                statuses[src] = ViralSourceStatus(
                    source=src, available=False, note="Sumber tidak dikenal."
                )
                continue
            tasks[src] = asyncio.create_task(runner(query, client=client))

        buckets: dict[ViralSource, list[ViralArticle]] = {}
        for src, task in tasks.items():
            try:
                result = await task
            except Exception as exc:  # noqa: BLE001 — per-source failures are non-fatal
                statuses[src] = ViralSourceStatus(
                    source=src,
                    available=True,
                    ok=False,
                    count=0,
                    note=f"{type(exc).__name__}: {exc}"[:200],
                )
                buckets[src] = []
                continue
            buckets[src] = result
            statuses[src] = ViralSourceStatus(
                source=src, available=True, ok=True, count=len(result)
            )

        # Preserve target order for interleave so results are grouped in the
        # order the user / default list requested.
        merged = _interleave([buckets.get(s, []) for s in targets])
        return merged, list(statuses.values())
    finally:
        if created_client:
            await client.aclose()
