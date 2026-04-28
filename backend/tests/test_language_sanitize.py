"""Unit tests for the foreign-script detector + sanitizer.

These protect against the class of bug where Chinese-origin LLMs (MiniMax,
Qwen, DeepSeek) drop Mandarin tokens into Indonesian / English narration.
"""
from __future__ import annotations

from app.language_sanitize import (
    contains_foreign_script,
    is_latin_script_language,
    sanitize_narration,
)


class TestIsLatinScriptLanguage:
    def test_known_latin_tags(self) -> None:
        for tag in ("id", "en", "es", "fr", "ms", "pt", "de", "it", "nl"):
            assert is_latin_script_language(tag), tag

    def test_locale_suffix_stripped(self) -> None:
        assert is_latin_script_language("id-ID")
        assert is_latin_script_language("pt_BR")
        assert is_latin_script_language("EN-us")

    def test_non_latin_languages_return_false(self) -> None:
        for tag in ("zh", "zh-CN", "ja", "ko", "ar", "he", "th", "hi", "ru"):
            assert not is_latin_script_language(tag), tag

    def test_empty_and_unknown(self) -> None:
        assert not is_latin_script_language("")
        assert not is_latin_script_language(None)  # type: ignore[arg-type]
        assert not is_latin_script_language("xx-fake")


class TestContainsForeignScript:
    def test_clean_indonesian_passes(self) -> None:
        assert not contains_foreign_script(
            "Lebih dari 40.000 kilometer persegi dasar laut telah dicari.", "id"
        )

    def test_regression_actual_user_report(self) -> None:
        """The exact payload hika pasted in chat — regressive case."""
        text = (
            "Lebih dari 40.000 kilometer persegi dasar laut telah dicari."
            "找了7 tahun. Miliaran dolar dihabiskan."
        )
        assert contains_foreign_script(text, "id")

    def test_mandarin_flagged_for_indonesian(self) -> None:
        assert contains_foreign_script("Halo 你好 dunia", "id")

    def test_japanese_flagged_for_english(self) -> None:
        assert contains_foreign_script("Hello ありがとう world", "en")
        assert contains_foreign_script("Hello 漢字 world", "en")

    def test_korean_flagged(self) -> None:
        assert contains_foreign_script("Halo 안녕하세요", "id")

    def test_cyrillic_flagged_for_english(self) -> None:
        assert contains_foreign_script("Hello привет", "en")

    def test_arabic_flagged(self) -> None:
        assert contains_foreign_script("Hello مرحبا", "en")

    def test_non_latin_target_language_not_flagged(self) -> None:
        """If the user asked for Chinese, mandarin characters are fine."""
        assert not contains_foreign_script("你好世界", "zh")
        assert not contains_foreign_script("مرحبا", "ar")
        assert not contains_foreign_script("こんにちは", "ja")

    def test_digits_and_ascii_punct_not_flagged(self) -> None:
        assert not contains_foreign_script(
            "1,234.56 — 'quoted' \"double\" (paren)", "en"
        )

    def test_extended_latin_accents_not_flagged(self) -> None:
        assert not contains_foreign_script(
            "São Paulo — être, naïve, façade, smörgåsbord", "pt"
        )

    def test_empty_text_not_flagged(self) -> None:
        assert not contains_foreign_script("", "id")
        assert not contains_foreign_script("", "zh")


class TestSanitizeNarration:
    def test_user_report_cleaned(self) -> None:
        """Exact user-reported contamination is removed and text stays readable."""
        dirty = (
            "Lebih dari 40.000 kilometer persegi dasar laut telah dicari."
            "找了7 tahun. Miliaran dolar dihabiskan. "
            "Tapi tidak ada black box yang ditemukan."
        )
        clean = sanitize_narration(dirty, "id")
        assert "找" not in clean
        assert "了" not in clean
        assert "7 tahun" in clean
        assert "Miliaran dolar dihabiskan" in clean
        assert "black box yang ditemukan" in clean
        # Should not leave a hanging period immediately followed by the next word.
        assert ".." not in clean
        assert " ." not in clean

    def test_leaves_clean_text_untouched(self) -> None:
        clean_input = "Hari ini kita bahas sejarah dunia. Tonton sampai habis!"
        assert sanitize_narration(clean_input, "id") == clean_input

    def test_preserves_non_latin_target_language(self) -> None:
        """When the user WANTS Chinese, we must not strip it."""
        text = "你好世界"
        assert sanitize_narration(text, "zh") == text

    def test_collapses_whitespace_runs(self) -> None:
        """Stripping mid-word CJK should leave reasonable spacing."""
        text = "Halo 你好 dunia"
        out = sanitize_narration(text, "id")
        assert out == "Halo dunia"

    def test_multiple_foreign_runs(self) -> None:
        text = "Satu 一 dua 二 tiga 三."
        out = sanitize_narration(text, "id")
        assert "一" not in out and "二" not in out and "三" not in out
        assert "Satu" in out and "dua" in out and "tiga" in out

    def test_empty_input(self) -> None:
        assert sanitize_narration("", "id") == ""
        assert sanitize_narration("   ", "id") == ""
