from __future__ import annotations

import base64

from fastapi.testclient import TestClient

from app.main import app
from app.routers.compose import _build_bgm_filter, _build_transitions_filter
from app.schemas import BgmConfig


def test_healthz() -> None:
    client = TestClient(app)
    r = client.get("/healthz")
    assert r.status_code == 200
    assert r.json() == {"status": "ok"}


def test_check_api_invalid_provider() -> None:
    client = TestClient(app)
    r = client.post(
        "/api/check-api",
        json={"provider": "bogus", "api_key": "x"},
    )
    assert r.status_code == 422


def test_compose_zip_includes_bgm() -> None:
    """BGM track is bundled into the asset ZIP alongside per-scene files."""
    import io
    import zipfile

    client = TestClient(app)
    fake_png = base64.b64encode(b"\x89PNG\r\n\x1a\nfake").decode()
    fake_mp3 = base64.b64encode(b"fakevoice").decode()
    fake_bgm = base64.b64encode(b"fakebgm").decode()

    r = client.post(
        "/api/compose/zip",
        json={
            "scenes": [
                {
                    "image_base64": fake_png,
                    "image_mime": "image/png",
                    "audio_base64": fake_mp3,
                    "audio_mime": "audio/mpeg",
                    "duration_seconds": 3.0,
                }
            ],
            "bgm": {"audio_base64": fake_bgm, "audio_mime": "audio/mpeg"},
        },
    )
    assert r.status_code == 200
    with zipfile.ZipFile(io.BytesIO(r.content)) as zf:
        names = zf.namelist()
        assert "bgm.mp3" in names
        assert "scene_001/image.png" in names
        assert "scene_001/audio.mp3" in names


def test_bgm_filter_graph_with_ducking() -> None:
    """Sidechain ducking path emits the expected ffmpeg filter labels."""
    graph = _build_bgm_filter(BgmConfig(audio_base64="x", ducking=True), total_duration=10.0)
    assert "sidechaincompress" in graph
    assert "[aout]" in graph
    # BGM is split/fed into both mix and sidechain paths via asplit.
    assert "asplit=2[vo1][vo2]" in graph
    # amix must opt out of ffmpeg's default normalize=1, which would otherwise
    # halve each input when N=2 and silently attenuate the narration by ~6 dB.
    assert "normalize=0" in graph


def test_bgm_filter_graph_without_ducking() -> None:
    """Non-ducking path skips sidechaincompress and just amixes."""
    graph = _build_bgm_filter(BgmConfig(audio_base64="x", ducking=False), total_duration=10.0)
    assert "sidechaincompress" not in graph
    assert "amix=inputs=2" in graph
    assert "[aout]" in graph
    assert "normalize=0" in graph


def test_bgm_volume_applied_after_sidechain_when_ducking() -> None:
    """`volume=` must sit AFTER sidechaincompress so the slider directly scales
    the final BGM bus regardless of how aggressive the compressor is.
    Ordering bug would make low volumes never trigger the compressor threshold
    and the knob feel dead — see compose.py docstring."""
    graph = _build_bgm_filter(
        BgmConfig(audio_base64="x", volume=0.5, ducking=True), total_duration=10.0
    )
    sc_pos = graph.find("sidechaincompress")
    vol_pos = graph.find("volume=0.500")
    assert sc_pos >= 0 and vol_pos >= 0
    assert vol_pos > sc_pos, "volume filter must come after sidechaincompress"
    # And the ducked chain must feed the gain stage, not amix directly.
    assert "[bgm_ducked]volume=" in graph
    assert "[bgm_gain]" in graph


def test_bgm_volume_applied_without_ducking() -> None:
    """Volume still shows up as the master gain stage on the non-duck branch."""
    graph = _build_bgm_filter(
        BgmConfig(audio_base64="x", volume=0.33, ducking=False), total_duration=10.0
    )
    assert "[bgm_pre]volume=0.330[bgm_gain]" in graph
    assert "[bgm_gain]amix=inputs=2" in graph


def test_transitions_filter_single_clip() -> None:
    """With a single clip the filter reduces to a no-op concat."""
    fc, dur = _build_transitions_filter([4.0], transition=0.25)
    assert "[vout]" in fc and "[aout]" in fc
    assert dur == 4.0


def test_transitions_filter_chain_math() -> None:
    """N-clip chain total duration = sum(dur) - (N-1) * transition."""
    durations = [3.0, 4.0, 5.0]
    fc, total = _build_transitions_filter(durations, transition=0.25)
    assert total == 12.0 - 0.5  # 11.5
    # Expect two xfade stages and two acrossfade stages (one per join).
    assert fc.count("xfade=transition=fade") == 2
    assert fc.count("acrossfade=d=") == 2
    # Final labels must be [vout]/[aout], intermediate ones [v1]/[a1].
    assert fc.endswith("[aout]")
    assert "[v1]" in fc and "[a1]" in fc
    # First xfade offset = duration[0] - t = 3.0 - 0.25 = 2.75
    assert "offset=2.750" in fc
    # Second xfade offset = (d0 + d1 - t) - t = (3 + 4 - 0.25) - 0.25 = 6.5
    assert "offset=6.500" in fc


def test_transitions_filter_clamps_when_clip_too_short() -> None:
    """A 0.2 s clip can't host a 0.25 s crossfade — fall back to hard concat."""
    fc, total = _build_transitions_filter([4.0, 0.2, 4.0], transition=0.25)
    assert "xfade" not in fc
    assert "acrossfade" not in fc
    assert "concat=n=3:v=1:a=1" in fc
    assert total == 8.2


def test_transitions_filter_zero_is_hard_cut() -> None:
    """transition=0 disables fades and emits a plain concat filter graph."""
    fc, total = _build_transitions_filter([3.0, 4.0], transition=0.0)
    assert "xfade" not in fc
    assert "concat=n=2:v=1:a=1" in fc
    assert total == 7.0


def test_bgm_library_manifest_shape() -> None:
    """Manifest endpoint returns moods, mapping, and track metadata."""
    client = TestClient(app)
    r = client.get("/api/bgm-library/manifest")
    assert r.status_code == 200
    data = r.json()
    assert isinstance(data.get("moods"), list) and len(data["moods"]) >= 4
    assert isinstance(data.get("category_mood_map"), dict)
    tracks = data.get("tracks")
    assert isinstance(tracks, list) and len(tracks) >= 6
    mood_ids = {m["id"] for m in data["moods"]}
    for t in tracks:
        for key in ("id", "mood", "title", "author", "license", "file"):
            assert key in t, f"track missing {key}: {t}"
        assert t["mood"] in mood_ids, f"unknown mood {t['mood']} on {t['id']}"
        assert t["license"] == "CC0", f"non-CC0 track bundled: {t['id']}"


def test_bgm_library_track_serves_bytes() -> None:
    """Fetching a known track id streams a non-trivial mp3 payload."""
    client = TestClient(app)
    manifest = client.get("/api/bgm-library/manifest").json()
    first = manifest["tracks"][0]
    r = client.get(f"/api/bgm-library/tracks/{first['id']}")
    assert r.status_code == 200
    assert r.headers.get("content-type", "").startswith("audio/")
    # Real mp3 tracks are at least a few KB.
    assert len(r.content) > 10_000


def test_bgm_library_unknown_track_404() -> None:
    client = TestClient(app)
    r = client.get("/api/bgm-library/tracks/does-not-exist")
    assert r.status_code == 404


def test_bgm_library_mood_mapping_uses_real_moods() -> None:
    """Every mood listed in category_mood_map must exist in moods[]."""
    client = TestClient(app)
    data = client.get("/api/bgm-library/manifest").json()
    mood_ids = {m["id"] for m in data["moods"]}
    for cat, moods in data["category_mood_map"].items():
        for m in moods:
            assert m in mood_ids, f"category {cat} -> unknown mood {m}"
