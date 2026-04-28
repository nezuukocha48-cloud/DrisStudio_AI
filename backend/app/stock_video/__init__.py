"""CC0 stock-video source adapters + unified search.

Each sub-module knows how to talk to one external service (Pexels, Pixabay,
Archive.org, Wikimedia Commons, NASA) and turns raw search responses into a
common :class:`StockVideoClip` shape. The :mod:`search` module fans out across
all active sources in parallel and merges the results.
"""

from app.stock_video.search import (
    StockSource,
    StockSourceStatus,
    available_sources,
    search_stock_videos,
)
from app.stock_video.types import StockVideoClip

__all__ = [
    "StockSource",
    "StockSourceStatus",
    "StockVideoClip",
    "available_sources",
    "search_stock_videos",
]
