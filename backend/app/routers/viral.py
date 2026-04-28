"""HTTP surface for Viral Mode search + article fetch.

Three endpoints:

* ``POST /api/viral/search`` — fan-out across the requested news/trending
  sources, return a merged article list.
* ``POST /api/viral/article`` — download the original article URL and
  extract its plain-text body for the LLM rewrite step.
* ``GET  /api/viral/sources`` — static metadata listing every supported
  source so the frontend can render the multi-select UI without hard-coding
  labels.

None of the endpoints persist anything server-side; Viral Mode is a pass-
through over public RSS / JSON feeds.
"""

from __future__ import annotations

import httpx
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.viral.article import fetch_article
from app.viral.search import search_viral
from app.viral.sources import ALL_SOURCES, SOURCE_LABELS
from app.viral.types import (
    ViralArticle,
    ViralArticleBody,
    ViralArticleFetchRequest,
    ViralSearchQuery,
    ViralSearchRequest,
    ViralSource,
    ViralSourceStatus,
)

router = APIRouter(prefix="/api/viral", tags=["viral"])


class ViralSearchResponse(BaseModel):
    articles: list[ViralArticle]
    sources: list[ViralSourceStatus]


class ViralSourceMeta(BaseModel):
    """Static metadata shipped to the frontend for the sources picker."""

    id: ViralSource
    label: str
    region: str  # "id" | "global" — so the UI can group chips
    kind: str  # "rss" | "json" — informational; also used for tooltips


class ViralSourcesResponse(BaseModel):
    sources: list[ViralSourceMeta]


_REGION: dict[ViralSource, str] = {
    "google_news_id": "id",
    "google_news_en": "global",
    "detik": "id",
    "kompas": "id",
    "cnn_id": "id",
    "tempo": "id",
    "liputan6": "id",
    "tribun": "id",
    "antara": "id",
    "reddit": "global",
}
_KIND: dict[ViralSource, str] = {s: "json" if s == "reddit" else "rss" for s in ALL_SOURCES}


@router.get("/sources", response_model=ViralSourcesResponse)
async def sources() -> ViralSourcesResponse:
    return ViralSourcesResponse(
        sources=[
            ViralSourceMeta(
                id=src,
                label=SOURCE_LABELS[src],
                region=_REGION[src],
                kind=_KIND[src],
            )
            for src in ALL_SOURCES
        ]
    )


@router.post("/search", response_model=ViralSearchResponse)
async def search(body: ViralSearchRequest) -> ViralSearchResponse:
    query = ViralSearchQuery(
        query=body.query.strip(),
        per_page=body.per_page,
        topic=body.topic.strip(),
    )
    articles, statuses = await search_viral(query=query, sources=list(body.sources))
    return ViralSearchResponse(articles=articles, sources=statuses)


@router.post("/article", response_model=ViralArticleBody)
async def article(body: ViralArticleFetchRequest) -> ViralArticleBody:
    try:
        parsed = await fetch_article(body.url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Tidak bisa mengambil artikel: {type(exc).__name__}: {exc}",
        ) from exc
    if not parsed.get("body"):
        raise HTTPException(
            status_code=422,
            detail=(
                "Artikel ditemukan tapi isi-nya tidak bisa di-ekstrak "
                "(mungkin halaman paywall / JS-only). Coba sumber lain."
            ),
        )
    return ViralArticleBody(
        source_url=parsed["source_url"],
        title=parsed.get("title", ""),
        body=parsed["body"],
    )
