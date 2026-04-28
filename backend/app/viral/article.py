"""Fetch + extract the main body of a news article URL.

The LLM script-rewrite step needs the article's text — not the full HTML
with navigation, cookie banners, and ads. We do a minimal readability-style
pass here: grab the largest ``<article>`` / ``<main>`` block (or the biggest
``<div>`` whose text content dominates the document), strip tags, and
return plain text.

This is deliberately more modest than ``trafilatura``/``readability-lxml``
(both of which we'd have to take as deps). It's good enough for the major
Indonesian news portals we target — all of them wrap the article in a
``<div>`` with a predictable class. If quality turns out to be insufficient
for a specific site, swap in a more specialized extractor per-source rather
than overhauling this generic path.
"""

from __future__ import annotations

import re
from html.parser import HTMLParser

import httpx

from app.net_safety import UnsafeUrlError, validate_public_url

# Block-level tags whose *textual* content we treat as article body when we
# have nothing more specific. Order is significance — the first hit wins.
_BODY_TAG_HINTS: tuple[str, ...] = ("article", "main")

# ``class``/``id`` substrings that strongly suggest article body. Case
# insensitive. Checked before the generic ``<article>`` fallback because
# some sites nest multiple ``<article>`` tags (e.g. sidebar widgets).
_BODY_CLASS_HINTS: tuple[str, ...] = (
    "article-body",
    "detail-body",
    "post-content",
    "entry-content",
    "story-body",
    "read__content",
    "content-detail",
    "article-content",
    "newsContent",
)

# Tags whose text we always want to drop (scripts, styles, nav chrome,
# social-share widgets).
_DROP_TAGS: frozenset[str] = frozenset(
    {
        "script",
        "style",
        "noscript",
        "iframe",
        "svg",
        "nav",
        "aside",
        "header",
        "footer",
        "form",
        "button",
        "template",
    }
)


class _BodyExtractor(HTMLParser):
    """Pulls text out of the first container that matches a body hint.

    Strategy: walk the tree and pick the innermost element whose tag or
    ``class``/``id`` matches a body hint. Everything inside that element
    (minus drop-tags) becomes the body text.
    """

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.title: str = ""
        self._in_title = False
        # Stack of "are we inside an element we should skip?" booleans.
        self._drop_depth = 0
        # The one-and-only capture region. When non-None we accumulate
        # anything that isn't a drop tag.
        self._capturing = False
        self._capture_depth = 0
        self._buf: list[str] = []
        # Fallback: entire body text in case no body hint matched. We only
        # use it if ``_buf`` ends up empty.
        self._fallback_buf: list[str] = []

    @staticmethod
    def _attrs_match_body(attrs: list[tuple[str, str | None]]) -> bool:
        for k, v in attrs:
            if k not in {"class", "id"} or not v:
                continue
            low = v.lower()
            for hint in _BODY_CLASS_HINTS:
                if hint in low:
                    return True
        return False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "title":
            self._in_title = True
            return
        if tag in _DROP_TAGS:
            self._drop_depth += 1
            return
        if not self._capturing:
            if tag in _BODY_TAG_HINTS or self._attrs_match_body(attrs):
                self._capturing = True
                self._capture_depth = 1
                return
        elif self._capturing:
            self._capture_depth += 1

    def handle_endtag(self, tag: str) -> None:
        if tag == "title":
            self._in_title = False
            return
        if tag in _DROP_TAGS:
            if self._drop_depth > 0:
                self._drop_depth -= 1
            return
        if self._capturing:
            self._capture_depth -= 1
            if self._capture_depth <= 0:
                self._capturing = False
                self._capture_depth = 0

    def handle_data(self, data: str) -> None:
        if self._in_title:
            self.title += data
            return
        if self._drop_depth > 0:
            return
        if self._capturing:
            self._buf.append(data)
        else:
            self._fallback_buf.append(data)

    @property
    def text(self) -> str:
        # Prefer the body-hint capture; only use the whole-page fallback if
        # nothing matched a hint. This keeps ads/nav out when a hint fires
        # and still returns *something* for exotic layouts.
        blob = "".join(self._buf).strip() or "".join(self._fallback_buf)
        # Collapse multi-space / multi-newline runs. Keep paragraph breaks
        # (two newlines) so the LLM can see structure.
        blob = re.sub(r"[ \t]+", " ", blob)
        blob = re.sub(r"\n{3,}", "\n\n", blob)
        return blob.strip()


_MAX_REDIRECT_HOPS = 5
_ARTICLE_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (compatible; DrisStudioAI/0.1 viral-mode; +article-fetch)"
    ),
    "Accept": "text/html,application/xhtml+xml",
    "Accept-Language": "id,en;q=0.8",
}


async def fetch_article(url: str, *, client: httpx.AsyncClient | None = None) -> dict[str, str]:
    """Download ``url`` and return ``{title, body, source_url}``.

    Raises ``httpx.HTTPError`` on non-2xx or :class:`ValueError` on an
    invalid / private-IP URL. Truncates the body to 10k chars before
    returning — enough for an LLM to summarize without blowing the rewrite
    step's context budget.

    SSRF hardening: the URL is validated against :func:`validate_public_url`
    before the first request, and redirects are followed manually so every
    hop is revalidated. This prevents an open redirect on an allowed domain
    from being used to reach an internal address (which
    ``follow_redirects=True`` would otherwise enable).
    """
    try:
        validate_public_url(url)
    except UnsafeUrlError as exc:
        raise ValueError(f"URL artikel tidak valid: {exc}") from exc
    created_client = client is None
    client = client or httpx.AsyncClient(timeout=20.0, follow_redirects=False)
    try:
        current = url
        for _ in range(_MAX_REDIRECT_HOPS):
            validate_public_url(current)
            r = await client.get(
                current, headers=_ARTICLE_HEADERS, follow_redirects=False
            )
            if 300 <= r.status_code < 400:
                location = r.headers.get("Location")
                if not location:
                    raise httpx.HTTPStatusError(
                        "redirect missing Location header",
                        request=r.request,
                        response=r,
                    )
                current = str(httpx.URL(current).join(location))
                continue
            r.raise_for_status()
            parser = _BodyExtractor()
            parser.feed(r.text)
            parser.close()
            body = parser.text[:10000]
            return {
                "source_url": str(r.url),
                "title": parser.title.strip()[:300],
                "body": body,
            }
        raise ValueError("URL artikel melewati terlalu banyak redirect.")
    except UnsafeUrlError as exc:
        # A redirect chain can land on a private IP even if the original URL
        # was public — re-raise as ValueError so the router returns 400.
        raise ValueError(f"Redirect artikel tidak aman: {exc}") from exc
    finally:
        if created_client:
            await client.aclose()
