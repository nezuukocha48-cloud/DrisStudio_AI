"""Minimal RSS/Atom parser built on stdlib ``xml.etree.ElementTree``.

We avoid adding a ``feedparser`` dependency for two reasons: (1) every feed
we target (Google News, Detik, Kompas, CNN Indonesia, Tempo, Liputan6,
Tribun, Antara) is plain RSS 2.0 or Atom 1.0, which ``ElementTree`` handles
out of the box; (2) ``feedparser`` is ~500 KB and pulls in ``sgmllib3k``
which has had maintenance issues. Rolling our own keeps the dependency
surface thin.

This module only handles parsing. Fetching (with the shared ``httpx`` client)
lives in :mod:`app.viral.sources` so per-source headers / URL building stays
close to the source config.
"""

from __future__ import annotations

import html
import re
import xml.etree.ElementTree as ET
from dataclasses import dataclass

# Namespaces used by RSS/Atom feeds we consume. Register them up-front so
# ``ElementTree`` can match qualified tag names regardless of prefix.
_NS = {
    "atom": "http://www.w3.org/2005/Atom",
    "media": "http://search.yahoo.com/mrss/",
    "dc": "http://purl.org/dc/elements/1.1/",
    "content": "http://purl.org/rss/1.0/modules/content/",
}

# Matches a ``<img src="...">`` in an HTML fragment so we can sniff a
# thumbnail out of the ``<description>`` when the feed doesn't bother
# publishing a proper ``<media:thumbnail>``.
_IMG_SRC_RE = re.compile(r"""<img[^>]+src=["']([^"']+)["']""", re.IGNORECASE)
# Strips inline HTML from description snippets so we can show clean text
# previews in the picker.
_HTML_TAG_RE = re.compile(r"<[^>]+>")


@dataclass
class RssEntry:
    """Subset of RSS/Atom entry fields we actually use."""

    guid: str
    title: str
    link: str
    summary: str
    published: str
    author: str
    thumb_url: str


def _strip_html(s: str) -> str:
    """Turn an RSS description HTML blob into plain text.

    Not a full HTML parser — just good enough for 1-3 sentence snippets.
    Handles ``<p>``, ``<br>``, and entity escapes (``&amp;``, ``&nbsp;``).
    """
    if not s:
        return ""
    text = _HTML_TAG_RE.sub(" ", s)
    text = html.unescape(text)
    # Collapse any whitespace run (newlines, double-spaces) into a single
    # space so React's ``whitespace-pre-line`` doesn't render awkward gaps.
    return re.sub(r"\s+", " ", text).strip()


def _first_img(s: str) -> str:
    m = _IMG_SRC_RE.search(s or "")
    return m.group(1) if m else ""


def _text(node: ET.Element | None) -> str:
    return (node.text or "").strip() if node is not None else ""


def parse_rss(xml_text: str) -> list[RssEntry]:
    """Parse an RSS 2.0 document into :class:`RssEntry` records.

    Silently drops items that can't be parsed (missing ``<link>`` or
    ``<title>``). Callers should log the empty-list case themselves if a
    source is unexpectedly dry.
    """
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        return []
    channel = root.find("channel")
    if channel is None:
        return []
    out: list[RssEntry] = []
    for item in channel.findall("item"):
        title = _text(item.find("title"))
        link = _text(item.find("link"))
        if not title or not link:
            continue
        desc = _text(item.find("description"))
        guid = _text(item.find("guid")) or link
        pub = _text(item.find("pubDate"))
        author = _text(item.find("author")) or _text(item.find(f"{{{_NS['dc']}}}creator"))
        # Try a few common thumbnail conventions in order of reliability.
        thumb = ""
        media_thumb = item.find(f"{{{_NS['media']}}}thumbnail")
        if media_thumb is not None:
            thumb = media_thumb.get("url", "")
        if not thumb:
            media_content = item.find(f"{{{_NS['media']}}}content")
            if media_content is not None:
                thumb = media_content.get("url", "")
        if not thumb:
            enclosure = item.find("enclosure")
            if enclosure is not None and (enclosure.get("type") or "").startswith("image/"):
                thumb = enclosure.get("url", "")
        if not thumb:
            thumb = _first_img(desc)
        out.append(
            RssEntry(
                guid=guid,
                title=_strip_html(title),
                link=link,
                summary=_strip_html(desc),
                published=pub,
                author=author,
                thumb_url=thumb,
            )
        )
    return out


def parse_atom(xml_text: str) -> list[RssEntry]:
    """Parse an Atom 1.0 document into :class:`RssEntry` records."""
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        return []
    ns = {"a": _NS["atom"]}
    out: list[RssEntry] = []
    for entry in root.findall("a:entry", ns):
        title = _text(entry.find("a:title", ns))
        # Atom link is usually an attribute on a ``<link rel="alternate">`` tag.
        link = ""
        for link_el in entry.findall("a:link", ns):
            rel = link_el.get("rel", "alternate")
            if rel == "alternate" and link_el.get("href"):
                link = link_el.get("href", "")
                break
        if not link:
            # Some feeds ship only one ``<link>`` with no rel attribute.
            first = entry.find("a:link", ns)
            if first is not None:
                link = first.get("href", "")
        if not title or not link:
            continue
        summary = _text(entry.find("a:summary", ns)) or _text(entry.find("a:content", ns))
        author = _text(entry.find("a:author/a:name", ns))
        pub = _text(entry.find("a:published", ns)) or _text(entry.find("a:updated", ns))
        guid = _text(entry.find("a:id", ns)) or link
        out.append(
            RssEntry(
                guid=guid,
                title=_strip_html(title),
                link=link,
                summary=_strip_html(summary),
                published=pub,
                author=author,
                thumb_url=_first_img(summary),
            )
        )
    return out


def parse_feed(xml_text: str) -> list[RssEntry]:
    """Auto-detect RSS vs Atom and parse.

    We peek the first ~200 chars for an ``<rss`` or ``<feed`` root rather
    than trying both parsers and comparing counts — faster and avoids
    returning Atom entries accidentally from an RSS document.
    """
    head = xml_text[:400].lower()
    if "<feed" in head and "http://www.w3.org/2005/atom" in head:
        return parse_atom(xml_text)
    return parse_rss(xml_text)
