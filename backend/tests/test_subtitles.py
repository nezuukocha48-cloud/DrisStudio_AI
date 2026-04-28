from __future__ import annotations

from app.routers.compose import (
    _build_srt_from_scenes,
    _escape_subtitle_path,
    _force_style,
    _srt_timestamp,
)
from app.schemas import ComposeSceneInput, SubtitleConfig, SubtitleStyle


def _scene(narration: str = "hi", duration: float = 3.0) -> ComposeSceneInput:
    return ComposeSceneInput(
        image_base64="",
        image_mime="image/png",
        audio_base64="",
        audio_mime="audio/mpeg",
        duration_seconds=duration,
        narration=narration,
    )


def test_srt_timestamp_formats_milliseconds() -> None:
    assert _srt_timestamp(0) == "00:00:00,000"
    assert _srt_timestamp(1.234) == "00:00:01,234"
    assert _srt_timestamp(3661.5) == "01:01:01,500"
    # Rounding edge: 0.9995 → 1.000, carry to the next second.
    assert _srt_timestamp(0.9995) == "00:00:01,000"


def test_srt_timestamp_cascades_carry_past_minute_and_hour_boundaries() -> None:
    """Regression: `_srt_timestamp` previously only carried ms→s, so inputs
    like 59.9996 emitted an invalid 'SS=60' component that libass drops."""
    # Minute boundary: 59.9996 must round up to 01:00.000, not 00:60.000.
    assert _srt_timestamp(59.9996) == "00:01:00,000"
    # Hour boundary: 3599.9996 must round up to 01:00:00.000.
    assert _srt_timestamp(3599.9996) == "01:00:00,000"
    # Nested boundary: 3659.9998 must become 01:01:00.000, not 01:00:60,000.
    assert _srt_timestamp(3659.9998) == "01:01:00,000"


def test_build_srt_from_scenes_auto_uses_narration() -> None:
    scenes = [_scene("first", 3), _scene("second", 4)]
    # No xfade → start-0 to 3, and 3 to 7.
    srt = _build_srt_from_scenes(scenes, [3.0, 4.0], transition=0.0, manual_texts=None)
    assert "00:00:00,000 --> 00:00:03,000" in srt
    assert "first" in srt
    assert "00:00:03,000 --> 00:00:07,000" in srt
    assert "second" in srt


def test_build_srt_from_scenes_accounts_for_xfade_overlap() -> None:
    """xfade overlaps adjacent clips by `transition`, so the second cue must
    start (dur_1 - transition) seconds in rather than at dur_1."""
    scenes = [_scene("a", 3), _scene("b", 3)]
    srt = _build_srt_from_scenes(scenes, [3.0, 3.0], transition=0.5, manual_texts=None)
    # First cue unchanged.
    assert "00:00:00,000 --> 00:00:03,000" in srt
    # Second cue begins at 3 - 0.5 = 2.5 and runs for 3 s → ends at 5.5.
    assert "00:00:02,500 --> 00:00:05,500" in srt


def test_build_srt_manual_texts_override_narration() -> None:
    scenes = [_scene("auto-a", 2), _scene("auto-b", 2)]
    srt = _build_srt_from_scenes(
        scenes,
        [2.0, 2.0],
        transition=0.0,
        manual_texts=["MANUAL A", "", None],  # blank falls back to narration
    )
    assert "MANUAL A" in srt
    assert "auto-b" in srt  # fell back since manual entry was blank
    assert "auto-a" not in srt


def test_build_srt_skips_empty_cues() -> None:
    """A scene with no narration and no manual text is skipped but the
    clock still advances so subsequent cues stay in sync."""
    scenes = [_scene("only", 2), _scene("", 2), _scene("third", 2)]
    srt = _build_srt_from_scenes(scenes, [2.0, 2.0, 2.0], transition=0.0, manual_texts=None)
    assert "only" in srt
    assert "third" in srt
    # Third cue should start at 4.0 s, not 2.0 s, even though the middle cue
    # was dropped.
    assert "00:00:04,000 --> 00:00:06,000" in srt


def test_force_style_emits_expected_ass_fragments() -> None:
    style = _force_style(
        SubtitleConfig(
            mode="auto",
            style=SubtitleStyle(
                font="Inter",
                font_size=72,
                alignment=2,
                margin_v=120,
                bold=True,
                italic=False,
            ),
        )
    )
    assert "FontName=Inter" in style
    assert "FontSize=72" in style
    assert "Alignment=2" in style
    assert "MarginV=120" in style
    assert "Bold=-1" in style
    assert "Italic=0" in style
    assert "BorderStyle=1" in style


def test_escape_subtitle_path_handles_colons_and_backslashes() -> None:
    # POSIX paths round-trip unchanged.
    assert _escape_subtitle_path("/tmp/a.srt") == "/tmp/a.srt"
    # Windows-ish path: single backslash → double; colon → \:
    # Result is literally:  C\:\\tmp\\a.srt
    assert _escape_subtitle_path(r"C:\tmp\a.srt") == "C\\:\\\\tmp\\\\a.srt"
    # Single quotes get backslash-escaped so they survive the filter's
    # single-quoted argument.
    assert _escape_subtitle_path("/tmp/it's.srt") == "/tmp/it\\'s.srt"
