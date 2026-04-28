from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

StockSource = Literal["pexels", "pixabay", "archive_org", "wikimedia", "nasa"]
StockOrientation = Literal["portrait", "landscape", "square", "any"]


class StockVideoClip(BaseModel):
    """One search result, normalized across every stock-video source.

    ``download_url`` is the best (highest-quality, directly playable) MP4/WebM
    URL we managed to find on the result. The frontend displays ``thumb_url``
    in the picker and passes ``download_url`` through to the compose request
    when the user selects this clip.
    """

    source: StockSource
    id: str
    # Human-readable title / description. Often empty on sites that don't
    # tag their clips (Pexels/Pixabay mostly use tags instead).
    title: str = ""
    author: str = ""
    # Direct URL to an .mp4 / .webm we can download server-side.
    download_url: str
    # Smaller preview (usually JPEG) to display in the picker grid.
    thumb_url: str = ""
    # Playable URL we can hand to a <video> element for preview without
    # downloading. Often the same as download_url.
    preview_url: str = ""
    width: int = 0
    height: int = 0
    duration_seconds: float = 0.0
    # Link back to the original page on the source site (for attribution
    # UI — CC0 doesn't require it, but it's polite to show "source: Pexels").
    source_page_url: str = ""


class StockVideoSearchQuery(BaseModel):
    query: str = Field(..., min_length=1, max_length=200)
    orientation: StockOrientation = "any"
    per_page: int = Field(default=12, ge=1, le=40)
    # Desired minimum duration in seconds. Many Pexels/Pixabay results are
    # short bumpers (2-3 s); if the caller wants to fill an 8-second scene
    # without loops showing, they can ask for at-least-4-s clips.
    min_duration: float = Field(default=0.0, ge=0.0, le=120.0)


class StockVideoSourceKeys(BaseModel):
    """API keys for the sources that require them. None means the source
    is skipped at search time."""

    pexels: str | None = None
    pixabay: str | None = None
    # archive_org, wikimedia, nasa are keyless.
