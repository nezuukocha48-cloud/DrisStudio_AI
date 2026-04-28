"""Detect and strip foreign-script contamination in LLM-generated narration.

Some models (notably MiniMax's M-series, Qwen, DeepSeek) occasionally
code-switch when asked to write in a non-Chinese language, injecting stray
Mandarin tokens like ``找了`` into otherwise-Indonesian prose. The same class
of bug shows up as Cyrillic on multilingual-Russian-trained models, Hangul on
Korean-trained ones, etc.

This module provides two small utilities:

* :func:`contains_foreign_script` — quick check used by the generate router
  to decide whether to retry with a stricter prompt.
* :func:`sanitize_narration` — last-resort fallback that strips disallowed
  code points and collapses whitespace so the user at least gets clean text
  if a second attempt still leaks.

Design notes:

* We classify *by requested target language*, not by the most common script
  in the returned text. If the user asked for Indonesian we reject CJK even
  if 60%% of the paragraph happens to be Chinese — that is the bug.
* ``image_prompt`` is intentionally left alone. It's an English prompt to
  the image model and is allowed to contain stylistic tokens in any script.
* We treat the three writing systems we actually care about explicitly and
  fall back to allowing everything for languages whose native script we
  don't know, so we never silently mangle legitimate content.
"""
from __future__ import annotations

import re
import unicodedata

# Languages that write exclusively (or nearly so) in the Latin / extended-Latin
# alphabet. For these we strip CJK/Cyrillic/Arabic/etc. if the model leaks.
_LATIN_SCRIPT_LANGS: frozenset[str] = frozenset(
    {
        "id",  # Indonesian
        "ms",  # Malay
        "en",  # English
        "es",  # Spanish
        "pt",  # Portuguese
        "fr",  # French
        "de",  # German
        "it",  # Italian
        "nl",  # Dutch
        "ro",  # Romanian
        "tr",  # Turkish
        "sv",  # Swedish
        "no",  # Norwegian
        "da",  # Danish
        "fi",  # Finnish
        "pl",  # Polish
        "cs",  # Czech
        "hu",  # Hungarian
        "vi",  # Vietnamese
        "fil",  # Filipino
        "tl",  # Tagalog
        "sw",  # Swahili
        "ht",  # Haitian Creole
        "af",  # Afrikaans
        "jv",  # Javanese (Latin)
        "su",  # Sundanese (Latin)
    }
)

# Unicode ranges for the writing systems we disallow in Latin-script output.
# Expressed as inclusive (start, end) code-point tuples.
_FOREIGN_RANGES: tuple[tuple[int, int], ...] = (
    (0x3040, 0x309F),   # Hiragana
    (0x30A0, 0x30FF),   # Katakana
    (0x31F0, 0x31FF),   # Katakana phonetic extensions
    (0x4E00, 0x9FFF),   # CJK Unified Ideographs (Chinese/Japanese/Korean Han)
    (0x3400, 0x4DBF),   # CJK Unified Ideographs Extension A
    (0x20000, 0x2A6DF), # CJK Extension B
    (0xF900, 0xFAFF),   # CJK Compatibility Ideographs
    (0xAC00, 0xD7AF),   # Hangul Syllables (Korean)
    (0x1100, 0x11FF),   # Hangul Jamo
    (0x3130, 0x318F),   # Hangul Compatibility Jamo
    (0x0400, 0x04FF),   # Cyrillic
    (0x0500, 0x052F),   # Cyrillic Supplement
    (0x0600, 0x06FF),   # Arabic
    (0x0750, 0x077F),   # Arabic Supplement
    (0xFB50, 0xFDFF),   # Arabic Presentation Forms-A
    (0xFE70, 0xFEFF),   # Arabic Presentation Forms-B
    (0x0590, 0x05FF),   # Hebrew
    (0x0900, 0x097F),   # Devanagari
    (0x0E00, 0x0E7F),   # Thai
)


def _is_foreign_char(ch: str) -> bool:
    """True if the character falls in one of our disallowed Unicode ranges."""
    cp = ord(ch)
    for start, end in _FOREIGN_RANGES:
        if start <= cp <= end:
            return True
    return False


def _normalize_lang_tag(language: str | None) -> str:
    """Return a lowercase, locale-suffix-stripped language tag (``id-ID`` → ``id``)."""
    if not language:
        return ""
    tag = language.strip().lower().replace("_", "-")
    return tag.split("-", 1)[0]


def is_latin_script_language(language: str | None) -> bool:
    """Whether the requested language is written in Latin script.

    Unknown / unrecognized tags return ``False`` so we *don't* strip output
    for languages we haven't explicitly vetted (e.g. ``"ar"``, ``"zh"``, etc.
    should stay intact).
    """
    return _normalize_lang_tag(language) in _LATIN_SCRIPT_LANGS


def contains_foreign_script(text: str, language: str | None) -> bool:
    """Return True if ``text`` contains characters that don't belong in the target language.

    Only flags contamination when the target language is a Latin-script
    language we know about. For other languages we don't have a strong prior
    on the allowed script set, so we abstain.
    """
    if not text or not is_latin_script_language(language):
        return False
    return any(_is_foreign_char(ch) for ch in text)


_WS_RUN = re.compile(r"[ \t]{2,}")
_SPACE_BEFORE_PUNCT = re.compile(r"\s+([,.!?;:])")
_LONELY_PUNCT = re.compile(r"(?:^|\s)([,.!?;:])(?:\s|$)")


def sanitize_narration(text: str, language: str | None) -> str:
    """Strip foreign-script characters and clean up the fallout.

    Behaviour:
    - Returns ``text`` unchanged for non-Latin-script target languages.
    - Removes each character that falls in a disallowed Unicode range.
    - Collapses the whitespace runs and stray punctuation that result from
      deletions so you don't end up with ``"Dicari . Bertahun-tahun"``.
    - Normalizes to NFC so composed forms are preserved.
    """
    if not text or not is_latin_script_language(language):
        return text
    cleaned = "".join(ch for ch in text if not _is_foreign_char(ch))
    cleaned = unicodedata.normalize("NFC", cleaned)
    cleaned = _WS_RUN.sub(" ", cleaned)
    cleaned = _SPACE_BEFORE_PUNCT.sub(r"\1", cleaned)
    # Drop punctuation that ended up dangling after a stripped token (e.g. ".Miliaran"
    # becoming ". Miliaran" then ". " after the char before was CJK).
    cleaned = _LONELY_PUNCT.sub(" ", cleaned)
    cleaned = _WS_RUN.sub(" ", cleaned)
    return cleaned.strip()
