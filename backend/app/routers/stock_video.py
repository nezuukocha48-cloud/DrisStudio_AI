"""HTTP surface for stock-video search.

Fronts :mod:`app.stock_video.search` with a single POST endpoint. The request
carries whatever API keys the user configured in Settings (BYOK pattern); we
never persist them server-side.
"""

from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel

from app.stock_video import (
    StockSourceStatus,
    StockVideoClip,
    available_sources,
    search_stock_videos,
)
from app.stock_video.search import Selection
from app.stock_video.types import StockVideoSearchQuery, StockVideoSourceKeys

router = APIRouter(prefix="/api/stock-video", tags=["stock-video"])


class StockVideoSearchRequest(BaseModel):
    query: StockVideoSearchQuery
    # Which source to hit. ``auto`` fans out across every source the caller
    # has credentials for.
    selection: Selection = "auto"
    keys: StockVideoSourceKeys = StockVideoSourceKeys()


class StockVideoSearchResponse(BaseModel):
    clips: list[StockVideoClip]
    sources: list[StockSourceStatus]


class StockVideoAvailabilityResponse(BaseModel):
    sources: list[StockSourceStatus]


@router.post("/search", response_model=StockVideoSearchResponse)
async def search(body: StockVideoSearchRequest) -> StockVideoSearchResponse:
    clips, sources = await search_stock_videos(
        query=body.query, selection=body.selection, keys=body.keys
    )
    return StockVideoSearchResponse(clips=clips, sources=sources)


@router.post("/availability", response_model=StockVideoAvailabilityResponse)
async def availability(keys: StockVideoSourceKeys) -> StockVideoAvailabilityResponse:
    """Return per-source availability without hitting any external API.

    Used by the Settings page so we can render "Pexels: butuh key" chips
    without spending a real search quota just to check which sources the user
    has wired up.
    """
    return StockVideoAvailabilityResponse(sources=available_sources(keys))
