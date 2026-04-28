from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

ViralSource = Literal[
    "google_news_id",
    "google_news_en",
    "detik",
    "kompas",
    "cnn_id",
    "tempo",
    "liputan6",
    "tribun",
    "antara",
    "reddit",
]


class ViralArticle(BaseModel):
    """One news/trending item normalized across every viral source.

    ``url`` is the canonical link to the original article — we never repost
    article text verbatim in the final video (LLM rewrites it first), but we
    attribute the source in the video credits.
    """

    source: ViralSource
    id: str
    title: str
    url: str
    # Short snippet/description from the feed. Usually 1-3 sentences. Empty
    # if the feed doesn't ship one (Reddit self-posts, some RSS feeds).
    summary: str = ""
    # ISO-8601 datetime string. Empty if the feed doesn't include it.
    published_at: str = ""
    author: str = ""
    # Thumbnail / hero image URL if the feed advertised one (Google News,
    # Kompas, Reddit). Shown in the picker.
    thumb_url: str = ""
    # Human-readable source label ("Detik", "Kompas", "r/indonesia") — the
    # frontend shows this under each card; backend does not need to compute
    # it from :attr:`source` everywhere.
    source_label: str = ""
    # Optional extra metadata (e.g. Reddit score, number of comments).
    # Kept deliberately loose so sources can add fields without schema churn.
    extra: dict[str, str | int | float] = Field(default_factory=dict)


class ViralSearchQuery(BaseModel):
    """Search parameters common to every source.

    Keyword-less sources (Google News top stories, Reddit r/popular) still
    honour ``query`` when provided — it filters results client-side by
    substring match on the title/summary. Passing an empty query gets the
    raw trending list.
    """

    query: str = Field(default="", max_length=200)
    per_page: int = Field(default=15, ge=1, le=50)
    # Optional topic hint for Google News ("TECHNOLOGY", "SPORTS", etc.)
    # and Reddit subreddit override ("IndoTalk", "indonesia", "worldnews").
    topic: str = ""


class ViralSearchRequest(BaseModel):
    """Top-level request from the frontend. ``sources=[]`` means "use every
    source we know about". Otherwise only those sources are consulted."""

    query: str = ""
    topic: str = ""
    per_page: int = Field(default=15, ge=1, le=50)
    sources: list[ViralSource] = Field(default_factory=list)


class ViralSourceStatus(BaseModel):
    source: ViralSource
    available: bool = True
    ok: bool = False
    count: int = 0
    note: str | None = None


class ViralArticleFetchRequest(BaseModel):
    url: str


class ViralArticleBody(BaseModel):
    """Raw, stripped article body we extracted from the source page.

    We intentionally return plain text (no HTML) so the LLM step downstream
    can focus on rewriting facts into a script. Attribution metadata stays
    on the caller side — :attr:`source_url` is copied from the request.
    """

    source_url: str
    title: str = ""
    body: str
    byline: str = ""
    published_at: str = ""
