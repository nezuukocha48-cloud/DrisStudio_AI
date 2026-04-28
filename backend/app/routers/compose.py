from __future__ import annotations

import asyncio
import base64
import os
import shutil
import tempfile
import zipfile
from io import BytesIO

import httpx
from fastapi import APIRouter, HTTPException
from fastapi.responses import Response, StreamingResponse

from app.net_safety import UnsafeUrlError, validate_public_url
from app.schemas import BgmConfig, ComposeRequest, ComposeSceneInput, SubtitleConfig

router = APIRouter(prefix="/api/compose", tags=["compose"])


def _ffmpeg_bin() -> str:
    """Resolve the ffmpeg binary, falling back to the imageio-ffmpeg bundled one."""
    system = shutil.which("ffmpeg")
    if system:
        return system
    try:
        import imageio_ffmpeg

        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        return ""


def _ffprobe_bin() -> str:
    return shutil.which("ffprobe") or ""


_ASPECT_DIMS = {
    "9:16": (1080, 1920),
    "16:9": (1920, 1080),
    "1:1": (1080, 1080),
    "4:3": (1440, 1080),
    "3:4": (1080, 1440),
}


def _validate_stock_video_url(url: str) -> None:
    """Scheme + public-host check wrapper that re-raises with stock-video
    phrasing so compose error logs read naturally.

    Callers already ``except RuntimeError`` (which :class:`UnsafeUrlError`
    subclasses) and fall back to the still-image path per scene, so a
    hostile input never kills the whole compose.
    """
    try:
        validate_public_url(url)
    except UnsafeUrlError as exc:
        raise RuntimeError(f"refusing stock video URL: {exc}") from exc


async def _download_stock_video(url: str, out_path: str) -> None:
    """Stream a stock-video URL to disk.

    Cap the transfer at a generous-but-finite size so a misconfigured source
    (or a malicious URL the user paste-jacked in) can't exhaust disk. 120 MB
    comfortably covers the largest Pexels/Pixabay/Archive.org clips we've
    observed in practice; 4K 60s raws occasionally exceed this but those
    aren't useful for short-form anyway.

    Redirects are followed manually so every hop is revalidated — this stops
    an open-redirect on an allowed domain from being used to hit an internal
    address, which ``follow_redirects=True`` would otherwise enable.
    """
    max_bytes = 120 * 1024 * 1024
    max_hops = 5
    timeout = httpx.Timeout(connect=10.0, read=60.0, write=30.0, pool=10.0)
    current = url
    async with httpx.AsyncClient(
        follow_redirects=False,
        timeout=timeout,
        headers={"User-Agent": "DrisStudioAI/0.1 (+stock-video-download)"},
    ) as client:
        for _ in range(max_hops):
            _validate_stock_video_url(current)
            async with client.stream("GET", current) as resp:
                if 300 <= resp.status_code < 400:
                    location = resp.headers.get("Location")
                    if not location:
                        raise RuntimeError(
                            "stock video redirect missing Location header "
                            f"(HTTP {resp.status_code})"
                        )
                    current = str(httpx.URL(current).join(location))
                    continue
                if resp.status_code >= 400:
                    raise RuntimeError(
                        f"stock video download failed: HTTP {resp.status_code}"
                    )
                written = 0
                with open(out_path, "wb") as f:
                    async for chunk in resp.aiter_bytes(chunk_size=64 * 1024):
                        if not chunk:
                            continue
                        written += len(chunk)
                        if written > max_bytes:
                            raise RuntimeError(
                                "stock video exceeds "
                                f"{max_bytes // (1024 * 1024)} MB safety limit"
                            )
                        f.write(chunk)
                if written == 0:
                    raise RuntimeError("stock video download returned empty body")
                return
        raise RuntimeError("stock video download exceeded redirect limit")


def _mime_to_ext(mime: str, default: str) -> str:
    mapping = {
        "image/png": "png",
        "image/jpeg": "jpg",
        "image/jpg": "jpg",
        "image/webp": "webp",
        "audio/mpeg": "mp3",
        "audio/mp3": "mp3",
        "audio/wav": "wav",
        "audio/x-wav": "wav",
        "audio/ogg": "ogg",
        "audio/x-m4a": "m4a",
        "audio/mp4": "m4a",
        "audio/aac": "aac",
        "audio/flac": "flac",
    }
    return mapping.get(mime.split(";")[0].strip().lower(), default)


def _build_bgm_filter(bgm: BgmConfig, total_duration: float) -> str:
    """Build an ffmpeg ``-filter_complex`` graph that mixes BGM under the VO.

    Inputs: ``0`` is the narrated video, ``1`` is the looped BGM source.
    Output label ``[aout]`` carries the final mixed audio stream.

    When ``bgm.ducking`` is on, the BGM is compressed by
    ``sidechaincompress`` with the narration as the sidechain detector so BGM
    dips while the narrator talks and returns in between.

    ``bgm.volume`` is applied as the *last* stage on the BGM bus so the slider
    behaves as a predictable master gain — moving it from 0.2 → 0.5 is always
    ~+8 dB of final BGM level regardless of whether ducking is on. An earlier
    version scaled BGM *before* the compressor, which made the knob feel dead
    because low volumes never crossed the compressor threshold.
    """
    vol = max(0.0, min(1.0, bgm.volume))
    fade_in = max(0.0, bgm.fade_in_seconds)
    fade_out_dur = max(0.0, bgm.fade_out_seconds)
    fade_out_start = max(0.0, total_duration - fade_out_dur)

    # Bring the BGM to a known format + length, and apply a cinematic in/out
    # fade so cuts at the start/end of the song don't feel abrupt. Volume is
    # intentionally NOT applied here — see the note above and the `[bgm_gain]`
    # stage below.
    bgm_chain = (
        "[1:a]"
        "aformat=sample_rates=44100:channel_layouts=stereo,"
        f"atrim=0:{total_duration:.3f},asetpts=PTS-STARTPTS,"
        f"afade=t=in:st=0:d={fade_in:.3f},"
        f"afade=t=out:st={fade_out_start:.3f}:d={fade_out_dur:.3f}"
    )

    if bgm.ducking:
        # Translate the desired reduction in dB to a sidechaincompress ratio.
        # threshold=0.03 catches most narration energy; ratio scales with the
        # target reduction so users can dial "how aggressive" with one knob.
        ratio = max(2.0, min(20.0, bgm.duck_reduction_db / 1.5 + 2.0))
        return (
            f"{bgm_chain}[bgm_pre];"
            "[0:a]asplit=2[vo1][vo2];"
            f"[bgm_pre][vo2]sidechaincompress="
            f"threshold=0.03:ratio={ratio:.2f}:attack=5:release=250[bgm_ducked];"
            f"[bgm_ducked]volume={vol:.3f}[bgm_gain];"
            # normalize=0: keep each input's original level. The default (1)
            # halves every input when N=2, which would silently attenuate
            # the narration by ~6 dB whenever BGM is present.
            "[vo1][bgm_gain]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]"
        )

    return (
        f"{bgm_chain}[bgm_pre];"
        f"[bgm_pre]volume={vol:.3f}[bgm_gain];"
        # normalize=0: see note in the ducking branch above.
        "[0:a][bgm_gain]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]"
    )


async def _mix_bgm_into(src_mp4: str, bgm_path: str, bgm: BgmConfig, out_mp4: str) -> None:
    """Run a final ffmpeg pass that muxes ``src_mp4`` with looped BGM audio."""
    total_duration = await _probe_duration(src_mp4)
    if total_duration <= 0:
        # Fall back to the source as-is rather than producing a broken clip.
        shutil.copyfile(src_mp4, out_mp4)
        return
    filter_graph = _build_bgm_filter(bgm, total_duration)
    await _run_ffmpeg(
        [
            "-y",
            "-i",
            src_mp4,
            "-stream_loop",
            "-1",
            "-i",
            bgm_path,
            "-filter_complex",
            filter_graph,
            "-map",
            "0:v",
            "-map",
            "[aout]",
            "-c:v",
            "copy",
            "-c:a",
            "aac",
            "-ar",
            "44100",
            "-ac",
            "2",
            "-b:a",
            "192k",
            "-shortest",
            "-movflags",
            "+faststart",
            out_mp4,
        ]
    )


def _srt_timestamp(seconds: float) -> str:
    """Format a duration as an SRT ``HH:MM:SS,mmm`` timestamp.

    Rounding a value like ``59.9996`` pushes ``ms`` to ``1000``; we have to
    cascade the carry all the way up to hours so we never emit illegal
    components such as ``00:00:60,000`` (which some SRT parsers, including
    libass under strict mode, refuse and silently drop).
    """
    seconds = max(0.0, seconds)
    h = int(seconds // 3600)
    m = int((seconds % 3600) // 60)
    s = int(seconds % 60)
    ms = int(round((seconds - int(seconds)) * 1000))
    if ms >= 1000:
        ms -= 1000
        s += 1
    if s >= 60:
        s -= 60
        m += 1
    if m >= 60:
        m -= 60
        h += 1
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def _build_srt_from_scenes(
    scenes: list[ComposeSceneInput],
    scene_durations: list[float],
    transition: float,
    manual_texts: list[str] | None,
) -> str:
    """Compose an SRT string with one cue per scene.

    Scene timings are derived from the actual post-xfade timeline: the first
    scene starts at 0 and ends at its own duration; every subsequent scene's
    start is shifted back by ``transition`` seconds because xfade overlaps
    adjacent clips. This matches how the final MP4 is actually rendered so
    captions stay in sync regardless of whether xfades are on.
    """
    cues: list[str] = []
    start = 0.0
    overlap = max(0.0, transition) if len(scene_durations) > 1 else 0.0
    manual_texts = manual_texts or []
    for i, (scene, dur) in enumerate(zip(scenes, scene_durations, strict=False)):
        text = (
            manual_texts[i]
            if i < len(manual_texts) and manual_texts[i] and manual_texts[i].strip()
            else (scene.narration or "").strip()
        )
        if not text:
            # Advance the clock but skip empty cues so ffmpeg doesn't error on them.
            start += dur - (overlap if i < len(scene_durations) - 1 else 0.0)
            continue
        end = start + dur
        cues.append(
            f"{i + 1}\n"
            f"{_srt_timestamp(start)} --> {_srt_timestamp(end)}\n"
            f"{text}\n"
        )
        # Next scene begins after this one, minus the xfade overlap.
        start = end - (overlap if i < len(scene_durations) - 1 else 0.0)
    return "\n".join(cues) + "\n"


def _ass_bool(value: bool) -> int:
    # libass force_style takes -1 for true and 0 for false.
    return -1 if value else 0


def _force_style(config: SubtitleConfig) -> str:
    s = config.style
    parts = [
        f"FontName={s.font}",
        f"FontSize={s.font_size}",
        f"PrimaryColour={s.primary_color}",
        f"OutlineColour={s.outline_color}",
        f"BackColour={s.back_color}",
        f"Outline={s.outline}",
        f"Shadow={s.shadow}",
        f"Alignment={s.alignment}",
        f"MarginV={s.margin_v}",
        f"Bold={_ass_bool(s.bold)}",
        f"Italic={_ass_bool(s.italic)}",
        "BorderStyle=1",  # outline + shadow only, no opaque box
    ]
    return ",".join(parts)


def _escape_subtitle_path(path: str) -> str:
    r"""Escape a path for ffmpeg's ``subtitles=`` filter.

    The filter takes a filename as its first unnamed arg and splits on ``:``
    (option separator) and ``,`` / ``\`` (filter arg escapes). On POSIX the
    path rarely contains any of those, but we handle colons and backslashes
    defensively so paths like ``C:\tmp\a.srt`` round-trip cleanly.
    """
    return path.replace("\\", "\\\\").replace(":", r"\:").replace("'", r"\'")


async def _burn_subtitles(
    src_mp4: str, srt_path: str, config: SubtitleConfig, out_mp4: str
) -> None:
    """Re-encode ``src_mp4`` with subtitles burned in from ``srt_path``.

    Audio is stream-copied; only the video track is re-encoded so the BGM
    mix from the previous stage is preserved bit-for-bit.
    """
    escaped = _escape_subtitle_path(srt_path)
    style = _force_style(config).replace("'", r"\'")
    vf = f"subtitles='{escaped}':force_style='{style}'"
    await _run_ffmpeg(
        [
            "-y",
            "-i",
            src_mp4,
            "-vf",
            vf,
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "copy",
            "-movflags",
            "+faststart",
            out_mp4,
        ]
    )


async def _probe_duration(path: str) -> float:
    """Return duration in seconds, using ffprobe when available or ffmpeg fallback.

    Hosts that ship only ffmpeg (e.g. the imageio-ffmpeg bundle) don't have
    ffprobe. In that case we parse `ffmpeg -i file` stderr instead.
    """
    probe = _ffprobe_bin()
    if probe:
        proc = await asyncio.create_subprocess_exec(
            probe,
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            path,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        out, _ = await proc.communicate()
        try:
            return float(out.decode().strip())
        except ValueError:
            pass

    # ffmpeg fallback: `ffmpeg -i file` prints "Duration: HH:MM:SS.ss" on stderr
    ffmpeg = _ffmpeg_bin()
    if ffmpeg:
        proc = await asyncio.create_subprocess_exec(
            ffmpeg,
            "-i",
            path,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        _, stderr = await proc.communicate()
        text = stderr.decode(errors="ignore")
        idx = text.find("Duration:")
        if idx >= 0:
            try:
                part = text[idx + len("Duration:") :].split(",", 1)[0].strip()
                h, m, s = part.split(":")
                return int(h) * 3600 + int(m) * 60 + float(s)
            except (ValueError, IndexError):
                pass
    return 5.0


def _build_transitions_filter(
    durations: list[float],
    transition: float,
) -> tuple[str, float]:
    """Build a filter_complex graph that chains xfade (video) and acrossfade
    (audio) across a list of pre-encoded scene clips, CapCut-style.

    Each clip ``i`` contributes ``durations[i]`` seconds, but adjacent pairs
    overlap by ``transition`` seconds. The returned filter graph maps the last
    chain output to ``[vout]`` / ``[aout]``, and the second item is the
    resulting total output duration, i.e.
    ``sum(durations) - (N - 1) * transition``.

    ``transition`` is clamped so every clip is still longer than ``2 *
    transition + 50 ms`` — otherwise xfade would produce negative offsets or
    empty segments. When clamping collapses it to zero (e.g. a 0.3 s scene
    with ``transition=0.25`` is too short), we fall back to a plain concat
    filter with no fades.
    """
    n = len(durations)
    if n == 0:
        raise ValueError("no clips to concatenate")
    if n == 1:
        return "[0:v][0:a]concat=n=1:v=1:a=1[vout][aout]", durations[0]

    # Require each clip to be comfortably longer than two fade windows so
    # there is still "steady" content before and after each transition. Any
    # shorter and xfade collapses / clicks. Fall back to a hard concat then.
    # Also fall back when ``transition <= 0`` — the caller explicitly asked
    # for a hard cut.
    min_dur = min(durations)
    if transition <= 0 or min_dur < 2 * transition + 0.3:
        parts = "".join(f"[{i}:v:0][{i}:a:0]" for i in range(n))
        return f"{parts}concat=n={n}:v=1:a=1[vout][aout]", sum(durations)

    t = transition
    lines: list[str] = []
    v_prev = "[0:v:0]"
    a_prev = "[0:a:0]"
    # offset of the i-th xfade = sum(durations[0..i-1]) - i*t
    # (cumulative chain length so far, since each fade eats ``t`` seconds).
    cumulative = durations[0]
    for i in range(1, n):
        v_out = f"[v{i}]" if i < n - 1 else "[vout]"
        a_out = f"[a{i}]" if i < n - 1 else "[aout]"
        offset = cumulative - t
        lines.append(
            f"{v_prev}[{i}:v:0]xfade=transition=fade:duration={t:.3f}:"
            f"offset={offset:.3f}{v_out}"
        )
        # c1=tri / c2=tri gives a linear equal-power-ish crossfade that matches
        # the visual fade above — no comb filtering, no perceptible pump.
        lines.append(
            f"{a_prev}[{i}:a:0]acrossfade=d={t:.3f}:c1=tri:c2=tri{a_out}"
        )
        v_prev = v_out
        a_prev = a_out
        cumulative += durations[i] - t
    return ";".join(lines), cumulative


async def _run_ffmpeg(args: list[str]) -> None:
    ffmpeg = _ffmpeg_bin()
    if not ffmpeg:
        raise RuntimeError("ffmpeg binary not available")
    proc = await asyncio.create_subprocess_exec(
        ffmpeg,
        *args,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    _, stderr = await proc.communicate()
    if proc.returncode != 0:
        # ffmpeg prints a long banner before the actual error. Keep the tail so
        # callers see the failure reason, not just the version header.
        text = stderr.decode(errors="ignore")
        tail = text.strip().splitlines()[-25:]
        raise RuntimeError("ffmpeg failed: " + " | ".join(tail)[:1800])


@router.post("/mp4")
async def compose_mp4(body: ComposeRequest) -> Response:
    """Compose scenes (image + audio per scene) into a single MP4."""
    if not body.scenes:
        raise HTTPException(status_code=400, detail="No scenes provided")
    if not _ffmpeg_bin():
        raise HTTPException(status_code=500, detail="ffmpeg not installed on server")

    width, height = _ASPECT_DIMS.get(body.aspect_ratio, _ASPECT_DIMS["9:16"])
    tmp = tempfile.mkdtemp(prefix="drisstudio-")
    try:
        scene_clips: list[str] = []
        scene_durations: list[float] = []
        for i, scene in enumerate(body.scenes):
            audio_ext = _mime_to_ext(scene.audio_mime, "mp3")
            audio_path = os.path.join(tmp, f"scene_{i:03d}.{audio_ext}")
            clip_path = os.path.join(tmp, f"scene_{i:03d}.mp4")

            with open(audio_path, "wb") as f:
                f.write(base64.b64decode(scene.audio_base64))

            # Materialize the visual source. Prefer stock video when present;
            # if the download fails we transparently fall back to the still
            # image so the whole compose doesn't die on one bad URL.
            video_source_path: str | None = None
            if scene.stock_video_url:
                video_source_path = os.path.join(tmp, f"scene_{i:03d}_source.mp4")
                try:
                    await _download_stock_video(scene.stock_video_url, video_source_path)
                except (RuntimeError, httpx.HTTPError):
                    video_source_path = None

            img_path: str | None = None
            if video_source_path is None:
                if not scene.image_base64:
                    raise HTTPException(
                        status_code=400,
                        detail=(
                            f"Scene {i} has neither image_base64 nor a "
                            "reachable stock_video_url."
                        ),
                    )
                img_ext = _mime_to_ext(scene.image_mime, "png")
                img_path = os.path.join(tmp, f"scene_{i:03d}.{img_ext}")
                with open(img_path, "wb") as f:
                    f.write(base64.b64decode(scene.image_base64))

            # Use the *longer* of the user-declared scene length and the actual
            # TTS audio length. Previously we honored the declared length as-is
            # and passed `-shortest`, which silently truncated narration mid-
            # word when the TTS ended up a little longer than the estimate.
            # That's the primary cause of "audio terpotong-potong" user reports.
            audio_duration = await _probe_duration(audio_path)
            declared = scene.duration_seconds or 0.0
            duration = max(declared, audio_duration)
            # Pad a hair so xfade/acrossfade windows never clip the last sample.
            if duration < 0.5:
                duration = 0.5
            scene_durations.append(duration)

            vf = (
                f"scale={width}:{height}:force_original_aspect_ratio=increase,"
                f"crop={width}:{height},format=yuv420p"
            )
            # Normalize audio + video parameters across scenes so the concat
            # demuxer (stream-copy) works reliably. If we don't pin SAR, fps,
            # audio sample rate, and channel layout, concat -c copy fails with
            # "Non-monotonous DTS" or "codec parameter mismatch".
            #
            # We pad the audio with silence up to ``duration`` via apad+atrim so
            # the clip is exactly ``duration`` seconds regardless of TTS length.
            # That makes transition timing math (xfade offsets) exact.
            shared_tail = [
                "-r",
                str(body.fps),
                "-vf",
                vf + ",setsar=1",
                "-af",
                f"aformat=sample_rates=44100:channel_layouts=stereo,apad,atrim=0:{duration:.3f},asetpts=PTS-STARTPTS",
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-ar",
                "44100",
                "-ac",
                "2",
                "-b:a",
                "192k",
                clip_path,
            ]
            if video_source_path is not None:
                # Loop the stock clip so a 5 s Pexels shot fills an 8 s scene
                # without freezing. ``-an`` drops the stock clip's native audio
                # since we always want the TTS track on top.
                await _run_ffmpeg(
                    [
                        "-y",
                        "-stream_loop",
                        "-1",
                        "-i",
                        video_source_path,
                        "-i",
                        audio_path,
                        "-t",
                        f"{duration:.3f}",
                        "-map",
                        "0:v:0",
                        "-map",
                        "1:a:0",
                        *shared_tail,
                    ]
                )
            else:
                assert img_path is not None
                await _run_ffmpeg(
                    [
                        "-y",
                        "-loop",
                        "1",
                        "-i",
                        img_path,
                        "-i",
                        audio_path,
                        "-t",
                        f"{duration:.3f}",
                        *shared_tail,
                    ]
                )
            scene_clips.append(clip_path)

        out_path = os.path.join(tmp, "final.mp4")
        transition = max(0.0, min(1.0, body.transition_seconds))
        use_transitions = transition > 0.0 and len(scene_clips) > 1
        # Start at 0 so the hard-cut branch (and the degenerate single-clip
        # case) reports the truth the video actually has. The xfade branch
        # below overwrites this with the real overlap _build_transitions_filter
        # ended up using.
        effective_transition = 0.0
        if use_transitions:
            # CapCut-style smooth concatenation: xfade (video) + acrossfade
            # (audio) chained across all clips. This re-encodes but it's the
            # only way to get fades — concat demuxer can only stream-copy.
            inputs: list[str] = []
            for clip in scene_clips:
                inputs.extend(["-i", clip])
            fc, total_xfade_dur = _build_transitions_filter(scene_durations, transition)
            # `_build_transitions_filter` silently clamps to a hard concat
            # (no overlap) when any clip is too short to absorb the fade.
            # Recover the real overlap the filter ended up using so the SRT
            # timeline stays in sync with the actual rendered video — if the
            # filter fell back, `total_xfade_dur` equals sum(durations) and
            # `effective_transition` collapses to 0.
            if len(scene_durations) > 1:
                effective_transition = max(
                    0.0, (sum(scene_durations) - total_xfade_dur) / (len(scene_durations) - 1)
                )
            else:
                effective_transition = 0.0
            await _run_ffmpeg(
                [
                    "-y",
                    *inputs,
                    "-filter_complex",
                    fc,
                    "-map",
                    "[vout]",
                    "-map",
                    "[aout]",
                    "-r",
                    str(body.fps),
                    "-c:v",
                    "libx264",
                    "-preset",
                    "veryfast",
                    "-pix_fmt",
                    "yuv420p",
                    "-c:a",
                    "aac",
                    "-ar",
                    "44100",
                    "-ac",
                    "2",
                    "-b:a",
                    "192k",
                    "-movflags",
                    "+faststart",
                    out_path,
                ]
            )
        else:
            # Hard-cut path (fastest). Prefer concat demuxer with stream copy;
            # fall back to concat filter + re-encode if the scene codecs drift.
            concat_list = os.path.join(tmp, "concat.txt")
            with open(concat_list, "w") as f:
                for clip in scene_clips:
                    safe = clip.replace("'", r"'\''")
                    f.write(f"file '{safe}'\n")
            try:
                await _run_ffmpeg(
                    [
                        "-y",
                        "-f",
                        "concat",
                        "-safe",
                        "0",
                        "-i",
                        concat_list,
                        "-c",
                        "copy",
                        "-movflags",
                        "+faststart",
                        out_path,
                    ]
                )
            except RuntimeError:
                inputs = []
                for clip in scene_clips:
                    inputs.extend(["-i", clip])
                n = len(scene_clips)
                filter_parts = "".join(f"[{i}:v:0][{i}:a:0]" for i in range(n))
                filter_complex = (
                    f"{filter_parts}concat=n={n}:v=1:a=1[outv][outa]"
                )
                await _run_ffmpeg(
                    [
                        "-y",
                        *inputs,
                        "-filter_complex",
                        filter_complex,
                        "-map",
                        "[outv]",
                        "-map",
                        "[outa]",
                        "-c:v",
                        "libx264",
                        "-preset",
                        "veryfast",
                        "-pix_fmt",
                        "yuv420p",
                        "-c:a",
                        "aac",
                        "-ar",
                        "44100",
                        "-ac",
                        "2",
                        "-b:a",
                        "192k",
                        "-movflags",
                        "+faststart",
                        out_path,
                    ]
                )

        final_path = out_path
        if body.bgm and body.bgm.audio_base64:
            bgm_ext = _mime_to_ext(body.bgm.audio_mime, "mp3")
            bgm_path = os.path.join(tmp, f"bgm.{bgm_ext}")
            with open(bgm_path, "wb") as f:
                f.write(base64.b64decode(body.bgm.audio_base64))
            mixed_path = os.path.join(tmp, "final_with_bgm.mp4")
            try:
                await _mix_bgm_into(out_path, bgm_path, body.bgm, mixed_path)
                final_path = mixed_path
            except RuntimeError:
                # BGM mixing is best-effort — if it fails (e.g. unsupported
                # filter on a minimal ffmpeg build), return the original clip
                # without BGM rather than 500ing the whole request.
                final_path = out_path

        if body.subtitles and body.subtitles.mode != "off":
            srt_text: str | None = None
            if body.subtitles.mode == "custom":
                srt_text = (body.subtitles.srt_content or "").strip() or None
            else:
                # The rendered video is either pure hard-cut (no overlap) or
                # xfade with `effective_transition` of overlap between scenes.
                # Pass that real overlap so subtitle start times match the
                # on-screen scene boundaries instead of compressing the
                # timeline by a `transition` that the video didn't actually
                # apply.
                srt_text = _build_srt_from_scenes(
                    list(body.scenes),
                    scene_durations,
                    effective_transition,
                    body.subtitles.manual_texts,
                ).strip() or None
            if srt_text:
                srt_path = os.path.join(tmp, "captions.srt")
                with open(srt_path, "w", encoding="utf-8") as f:
                    f.write(srt_text)
                subbed_path = os.path.join(tmp, "final_with_subs.mp4")
                try:
                    await _burn_subtitles(final_path, srt_path, body.subtitles, subbed_path)
                    final_path = subbed_path
                except RuntimeError:
                    # Subtitle burn-in is best-effort; a missing libass build
                    # or a malformed user SRT shouldn't tank the whole render.
                    pass

        with open(final_path, "rb") as f:
            data = f.read()
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    return Response(
        content=data,
        media_type="video/mp4",
        headers={"Content-Disposition": 'attachment; filename="drisstudio.mp4"'},
    )


@router.post("/zip")
async def compose_zip(body: ComposeRequest) -> StreamingResponse:
    """Bundle the raw assets (images + audio per scene) into a ZIP."""
    if not body.scenes:
        raise HTTPException(status_code=400, detail="No scenes provided")

    buf = BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for i, scene in enumerate(body.scenes):
            audio_ext = _mime_to_ext(scene.audio_mime, "mp3")
            # Stock-video scenes submit an empty ``image_base64``. Skip writing
            # a 0-byte image file rather than including placeholder data; the
            # ZIP endpoint is asset-export only (no ffmpeg), so there's no
            # equivalent "download the clip server-side" fallback here — the
            # stock video lives at a remote URL and is not part of the
            # bundle. Surface the reference in a tiny sidecar so the user
            # still knows which clip this scene is supposed to use.
            if scene.image_base64:
                img_ext = _mime_to_ext(scene.image_mime, "png")
                zf.writestr(
                    f"scene_{i + 1:03d}/image.{img_ext}",
                    base64.b64decode(scene.image_base64),
                )
            elif scene.stock_video_url:
                zf.writestr(
                    f"scene_{i + 1:03d}/stock_video_url.txt",
                    scene.stock_video_url,
                )
            zf.writestr(
                f"scene_{i + 1:03d}/audio.{audio_ext}",
                base64.b64decode(scene.audio_base64),
            )
        if body.bgm and body.bgm.audio_base64:
            bgm_ext = _mime_to_ext(body.bgm.audio_mime, "mp3")
            zf.writestr(
                f"bgm.{bgm_ext}",
                base64.b64decode(body.bgm.audio_base64),
            )
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/zip",
        headers={"Content-Disposition": 'attachment; filename="drisstudio-assets.zip"'},
    )
