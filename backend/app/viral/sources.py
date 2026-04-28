"""Per-source adapters.

Each adapter turns a :class:`ViralSearchQuery` into a list of
:class:`ViralArticle`. Adapters share a single ``httpx.AsyncClient`` passed
by :mod:`app.viral.search` so the fan-out stays bounded on sockets / DNS.

RSS-based sources (Detik, Kompas, CNN Indonesia, Tempo, Liputan6, Tribun,
Antara, Google News) all route through :func:`_fetch_rss` with per-source
feed URLs. Reddit uses its JSON endpoint directly since RSS there drops the
post score / comment count.
"""

from __future__ import annotations

import urllib.parse
from collections.abc import Iterable

import httpx

from app.viral.rss_common import RssEntry, parse_feed
from app.viral.types import ViralArticle, ViralSearchQuery, ViralSource

# Human-readable labels for the UI. Kept centralized so a spelling tweak
# doesn't require touching every adapter.
SOURCE_LABELS: dict[ViralSource, str] = {
    "google_news_id": "Google News ID",
    "google_news_en": "Google News EN",
    "detik": "Detik",
    "kompas": "Kompas",
    "cnn_id": "CNN Indonesia",
    "tempo": "Tempo",
    "liputan6": "Liputan6",
    "tribun": "Tribun News",
    "antara": "Antara",
    "reddit": "Reddit",
}

# Default "trending / front-page" RSS feeds per source. When the user
# provides a :attr:`ViralSearchQuery.query`, sources with a search endpoint
# (Google News, Detik) swap to that instead — handled in each adapter.
#
# Several of these feeds are known to 403 / Cloudflare-block bare datacenter
# IPs (tested: Kompas, CNN Indonesia, Tribun). We still list them as sources
# so the UI can show the chip and self-hosters on residential IPs benefit —
# the fan-out in :mod:`app.viral.search` catches per-source failures and
# surfaces the error text in the response rather than killing the whole
# search.
_TRENDING_FEEDS: dict[ViralSource, str] = {
    "detik": "https://news.detik.com/berita/rss",
    "kompas": "https://rss.kompas.com/",
    "cnn_id": "https://www.cnnindonesia.com/rss",
    "tempo": "https://rss.tempo.co/nasional",
    "liputan6": "https://feed.liputan6.com/rss/news",
    "tribun": "https://www.tribunnews.com/rss",
    "antara": "https://www.antaranews.com/rss/top-news",
}

# Google News exposes category feeds under ``/rss/headlines/section/topic/<NAME>``
# with stable English section names — we use those instead of the opaque
# base64 topic codes, which Google silently rotates (and where a stale code
# can point at the wrong category). Keys are lowercase for forgiving lookup
# from the UI; values are the canonical section names Google accepts.
_GOOGLE_TOPIC_SECTIONS: dict[str, str] = {
    "headlines": "",  # no section == top headlines
    "world": "WORLD",
    "nation": "NATION",
    "business": "BUSINESS",
    "technology": "TECHNOLOGY",
    "entertainment": "ENTERTAINMENT",
    "sports": "SPORTS",
    "science": "SCIENCE",
    "health": "HEALTH",
}


def _google_news_url(
    *, hl: str, gl: str, ceid: str, query: str = "", topic: str = ""
) -> str:
    """Build a Google News RSS URL.

    Preference order: explicit ``query`` → known topic section → top headlines.
    ``hl``/``gl``/``ceid`` pick the localisation (e.g. ``id``/``ID``/
    ``ID:id`` for Indonesia, ``en-US``/``US``/``US:en`` for US English).

    Unknown topic strings fall through to the headlines feed rather than
    erroring — keeps the UX forgiving when a user types a free-form topic
    that we don't have a section mapping for.
    """
    base = "https://news.google.com/rss"
    params = f"hl={hl}&gl={gl}&ceid={urllib.parse.quote(ceid)}"
    if query:
        q = urllib.parse.quote_plus(query)
        return f"{base}/search?q={q}&{params}"
    if topic:
        key = topic.strip().lower()
        if key in _GOOGLE_TOPIC_SECTIONS:
            section = _GOOGLE_TOPIC_SECTIONS[key]
            if section:
                return f"{base}/headlines/section/topic/{section}?{params}"
            # headlines: drop down to the plain top-stories feed below.
    return f"{base}?{params}"


async def _fetch_rss(
    url: str, *, client: httpx.AsyncClient, referer: str | None = None
) -> list[RssEntry]:
    """GET ``url`` and parse the body as RSS/Atom.

    Many Indonesian news portals ship Cloudflare challenges for bare
    ``httpx`` User-Agents, so we send a browser-ish UA. ``referer`` is set
    on portals (Tribun, Liputan6) that 403 otherwise.
    """
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (compatible; DrisStudioAI/0.1; +viral-mode) "
            "httpx/0.28"
        ),
        "Accept": "application/rss+xml, application/atom+xml, application/xml;q=0.9, */*;q=0.5",
    }
    if referer:
        headers["Referer"] = referer
    r = await client.get(url, headers=headers, follow_redirects=True, timeout=15.0)
    r.raise_for_status()
    return parse_feed(r.text)


def _clip_query(entries: Iterable[RssEntry], query: str) -> list[RssEntry]:
    """Client-side substring filter for feeds without a search endpoint.

    Case-insensitive match against title + summary. Applied only when the
    caller provided a non-empty ``query`` and the source doesn't handle it
    server-side.
    """
    if not query:
        return list(entries)
    needle = query.lower().strip()
    return [e for e in entries if needle in e.title.lower() or needle in e.summary.lower()]


def _to_article(source: ViralSource, entry: RssEntry) -> ViralArticle:
    return ViralArticle(
        source=source,
        id=entry.guid,
        title=entry.title,
        url=entry.link,
        summary=entry.summary,
        published_at=entry.published,
        author=entry.author,
        thumb_url=entry.thumb_url,
        source_label=SOURCE_LABELS[source],
    )


async def google_news_id(
    query: ViralSearchQuery, *, client: httpx.AsyncClient
) -> list[ViralArticle]:
    url = _google_news_url(
        hl="id", gl="ID", ceid="ID:id", query=query.query, topic=query.topic
    )
    entries = await _fetch_rss(url, client=client)
    return [_to_article("google_news_id", e) for e in entries[: query.per_page]]


async def google_news_en(
    query: ViralSearchQuery, *, client: httpx.AsyncClient
) -> list[ViralArticle]:
    url = _google_news_url(
        hl="en-US", gl="US", ceid="US:en", query=query.query, topic=query.topic
    )
    entries = await _fetch_rss(url, client=client)
    return [_to_article("google_news_en", e) for e in entries[: query.per_page]]


async def _rss_source(
    source: ViralSource, query: ViralSearchQuery, *, client: httpx.AsyncClient
) -> list[ViralArticle]:
    url = _TRENDING_FEEDS[source]
    referer = url.rsplit("/rss", 1)[0] if "/rss" in url else url
    entries = await _fetch_rss(url, client=client, referer=referer)
    entries = _clip_query(entries, query.query)
    return [_to_article(source, e) for e in entries[: query.per_page]]


async def detik(query: ViralSearchQuery, *, client: httpx.AsyncClient) -> list[ViralArticle]:
    return await _rss_source("detik", query, client=client)


async def kompas(query: ViralSearchQuery, *, client: httpx.AsyncClient) -> list[ViralArticle]:
    return await _rss_source("kompas", query, client=client)


async def cnn_id(query: ViralSearchQuery, *, client: httpx.AsyncClient) -> list[ViralArticle]:
    return await _rss_source("cnn_id", query, client=client)


async def tempo(query: ViralSearchQuery, *, client: httpx.AsyncClient) -> list[ViralArticle]:
    return await _rss_source("tempo", query, client=client)


async def liputan6(query: ViralSearchQuery, *, client: httpx.AsyncClient) -> list[ViralArticle]:
    return await _rss_source("liputan6", query, client=client)


async def tribun(query: ViralSearchQuery, *, client: httpx.AsyncClient) -> list[ViralArticle]:
    return await _rss_source("tribun", query, client=client)


async def antara(query: ViralSearchQuery, *, client: httpx.AsyncClient) -> list[ViralArticle]:
    return await _rss_source("antara", query, client=client)


async def reddit(query: ViralSearchQuery, *, client: httpx.AsyncClient) -> list[ViralArticle]:
    """Reddit adapter — uses the public JSON endpoint, no auth required.

    Subreddit override via :attr:`ViralSearchQuery.topic` (e.g. ``indonesia``,
    ``IndoTalk``, ``worldnews``). When ``query`` is given, we hit
    ``/search.json`` with ``restrict_sr=on`` inside the selected subreddit so
    the results stay topical instead of bleeding into all of Reddit.
    """
    # ``str.lstrip(chars)`` strips individual characters, not a prefix — using
    # it with ``"r/"`` would corrupt subreddit names starting with ``r`` (e.g.
    # ``running`` → ``unning``). Use :meth:`str.removeprefix` for exact prefix
    # trimming instead.
    sub = (
        (query.topic or "popular")
        .strip()
        .removeprefix("r/")
        .removeprefix("/")
        .strip()
    )
    if query.query:
        url = (
            f"https://www.reddit.com/r/{urllib.parse.quote(sub)}/search.json"
            f"?q={urllib.parse.quote_plus(query.query)}"
            f"&restrict_sr=on&sort=hot&limit={query.per_page}"
        )
    else:
        url = f"https://www.reddit.com/r/{urllib.parse.quote(sub)}/hot.json?limit={query.per_page}"
    # Reddit aggressively 429s generic httpx User-Agents but is fine with a
    # descriptive app UA per their docs.
    headers = {"User-Agent": "DrisStudioAI/0.1 viral-mode (open-source bot)"}
    r = await client.get(url, headers=headers, timeout=15.0, follow_redirects=True)
    r.raise_for_status()
    data = r.json()
    out: list[ViralArticle] = []
    for child in (data.get("data") or {}).get("children") or []:
        d = child.get("data") or {}
        if d.get("stickied") or d.get("over_18"):
            # Skip pinned mod posts and NSFW items — neither is useful for
            # short-form video source material.
            continue
        thumb = d.get("thumbnail", "")
        if thumb in {"", "self", "default", "nsfw", "spoiler"}:
            # Reddit uses these placeholder strings when no real thumbnail
            # exists. Fall back to the preview image if present.
            preview = (d.get("preview") or {}).get("images") or []
            if preview:
                # The URL is HTML-escaped inside preview.source.url.
                src = (preview[0].get("source") or {}).get("url", "")
                thumb = src.replace("&amp;", "&")
            else:
                thumb = ""
        out.append(
            ViralArticle(
                source="reddit",
                id=str(d.get("id") or d.get("name") or d.get("permalink") or ""),
                title=d.get("title", ""),
                url=f"https://www.reddit.com{d.get('permalink', '')}",
                summary=(d.get("selftext", "") or "")[:400],
                published_at="",  # Reddit ships unix ts; ISO conversion in the UI
                author=d.get("author", ""),
                thumb_url=thumb,
                source_label=f"r/{d.get('subreddit') or sub}",
                extra={
                    "score": int(d.get("score") or 0),
                    "num_comments": int(d.get("num_comments") or 0),
                    "created_utc": float(d.get("created_utc") or 0.0),
                },
            )
        )
    return out


RUNNERS = {
    "google_news_id": google_news_id,
    "google_news_en": google_news_en,
    "detik": detik,
    "kompas": kompas,
    "cnn_id": cnn_id,
    "tempo": tempo,
    "liputan6": liputan6,
    "tribun": tribun,
    "antara": antara,
    "reddit": reddit,
}

ALL_SOURCES: tuple[ViralSource, ...] = tuple(RUNNERS.keys())  # type: ignore[arg-type]
