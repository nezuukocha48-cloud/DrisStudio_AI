from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

Capability = Literal["text", "image", "tts"]
ProviderId = Literal[
    "openai",
    "anthropic",
    "gemini",
    "groq",
    "deepseek",
    "openrouter",
    "elevenlabs",
    "replicate",
    "minimax",
    "xai",
    "mistral",
    "together",
    "fal",
    "custom",
]


class ProviderConfig(BaseModel):
    """Caller-supplied credentials + routing for a single provider."""

    provider: ProviderId
    api_key: str
    base_url: str | None = None
    model: str | None = None
    # For provider=custom, the caller explicitly declares what the endpoint can do.
    capabilities: list[Capability] | None = None
    # Free-form provider-specific extras (e.g. MiniMax group_id).
    extra: dict[str, str] | None = None


class CheckApiRequest(BaseModel):
    provider: ProviderId
    api_key: str
    base_url: str | None = None
    capabilities_hint: list[Capability] | None = None
    extra: dict[str, str] | None = None
    # When true, actively probe each capability by issuing a tiny real call
    # (text / image / TTS) against the endpoint. Used by the "Auto-detect"
    # button on the Custom provider card so users don't have to guess which
    # boxes to tick. Non-custom providers ignore this flag.
    auto_detect: bool = False


class CapabilityInfo(BaseModel):
    supported: bool
    models: list[str] = Field(default_factory=list)
    voices: list[str] = Field(default_factory=list)
    note: str | None = None


class CheckApiResponse(BaseModel):
    ok: bool
    provider: ProviderId
    capabilities: dict[str, CapabilityInfo]
    error: str | None = None


class Scene(BaseModel):
    scene_number: int
    narration: str
    image_prompt: str
    duration_seconds: float = 5.0


class Script(BaseModel):
    title: str
    language: str
    scenes: list[Scene]


class GenerateScriptRequest(BaseModel):
    provider: ProviderConfig
    topic: str
    language: str = "id"
    style: str = "educational"
    num_scenes: int = Field(default=5, ge=1, le=20)
    extra_instructions: str | None = None


class GenerateSceneNarrationRequest(BaseModel):
    """Ask the text provider to rewrite the narration for ONE scene only,
    leaving the rest of the script untouched. Used by Clip Mode's per-scene
    "Regen narasi" button so users can iterate on a single awkward line
    without reshuffling the whole project."""

    provider: ProviderConfig
    topic: str
    language: str = "id"
    style: str = "educational"
    scene_index: int = Field(ge=0)
    total_scenes: int = Field(ge=1, le=20)
    image_prompt: str = ""
    duration_seconds: float = Field(default=5.0, ge=1.0, le=30.0)
    current_narration: str = ""
    extra_instructions: str | None = None


class GenerateSceneNarrationResponse(BaseModel):
    narration: str


class GenerateViralScriptRequest(BaseModel):
    """Rewrite a news/trending article body into a short-form video script.

    Used by Viral Mode. Unlike ``GenerateScriptRequest`` the caller supplies
    the raw article text as the topic source — the LLM's job is to condense
    + paraphrase it into scenes, never repeat sentences verbatim. ``source_url``
    and ``source_label`` travel through so the compose step can optionally
    overlay a credit line at the end of the video.
    """

    provider: ProviderConfig
    article_title: str
    article_body: str
    source_url: str = ""
    source_label: str = ""
    language: str = "id"
    style: str = "news"
    num_scenes: int = Field(default=5, ge=1, le=20)
    extra_instructions: str | None = None


AspectRatio = Literal["9:16", "16:9", "1:1", "4:3", "3:4"]


class GenerateImageRequest(BaseModel):
    provider: ProviderConfig
    prompt: str
    aspect_ratio: AspectRatio = "9:16"


class GenerateImageResponse(BaseModel):
    mime_type: str
    data_base64: str


class GenerateTtsRequest(BaseModel):
    provider: ProviderConfig
    text: str
    voice: str | None = None
    language: str = "id"


class GenerateTtsResponse(BaseModel):
    mime_type: str
    data_base64: str


class ComposeSceneInput(BaseModel):
    # Either ``image_base64`` (AI-generated or uploaded still image, existing
    # behavior) or ``stock_video_url`` (a direct MP4/WebM URL returned by the
    # stock-video search) drives the scene's visual track. When both are set
    # ``stock_video_url`` wins; if the download fails at compose time we fall
    # back to the image so the user still gets a video.
    image_base64: str = ""
    image_mime: str = "image/png"
    audio_base64: str
    audio_mime: str = "audio/mpeg"
    duration_seconds: float | None = None  # if omitted, use audio duration
    # Narration text is used when subtitles.mode == "auto". Omit on non-subtitle
    # composes; it's free-form here so long scripts that overflow one line
    # still get wrapped by the ffmpeg subtitles renderer.
    narration: str | None = None
    # Optional direct URL to a stock video clip (from Pexels / Pixabay /
    # Archive.org / Wikimedia / NASA). When set, the compose pipeline
    # downloads, trims/loops to ``duration_seconds``, and uses it as the
    # scene's visual track instead of the still image.
    stock_video_url: str | None = None


class BgmConfig(BaseModel):
    """Optional background music track mixed under the voice-over.

    When ``ducking`` is on, the BGM is compressed by ffmpeg's
    ``sidechaincompress`` filter using the narration as the sidechain detector
    — BGM drops while the narrator speaks, and rises again during pauses.
    """

    audio_base64: str
    audio_mime: str = "audio/mpeg"
    # Linear gain multiplier for the raw BGM before mixing (0.0 – 1.0).
    # 0.22 sits comfortably under a normalized voice-over. Users can crank it
    # up from the slider if they want BGM more forward.
    volume: float = Field(default=0.22, ge=0.0, le=1.0)
    # When true, duck the BGM under the narrator via sidechain compression.
    ducking: bool = True
    # How much to pull the BGM down (in dB) during VO. Applied via
    # sidechaincompress ratio — higher values ≈ more aggressive ducking.
    duck_reduction_db: float = Field(default=16.0, ge=0.0, le=30.0)
    # Fade in at the very start of the video and fade out at the very end.
    fade_in_seconds: float = Field(default=1.0, ge=0.0, le=10.0)
    fade_out_seconds: float = Field(default=2.0, ge=0.0, le=10.0)


SubtitleMode = Literal["off", "auto", "manual", "custom"]


class SubtitleStyle(BaseModel):
    """Burn-in subtitle look & feel.

    All sizes are in the final output's pixel space (e.g. 1080×1920 for 9:16)
    and are passed through to ffmpeg's ``subtitles=force_style=...`` so the
    text is rendered into the video pixels directly — players without subtitle
    support still see captions.
    """

    # libass FontName; falls back to a system sans-serif if unknown.
    font: str = "DejaVu Sans"
    # Point size at the scaled output resolution. 48 is legible on Shorts/TikTok.
    font_size: int = Field(default=48, ge=10, le=200)
    # ASS &HBBGGRR& colors (alpha first). Default: opaque white text on
    # semi-opaque black outline.
    primary_color: str = "&H00FFFFFF"
    outline_color: str = "&H80000000"
    back_color: str = "&H80000000"
    outline: float = Field(default=2.0, ge=0.0, le=10.0)
    shadow: float = Field(default=0.0, ge=0.0, le=10.0)
    # 1=bottom-left, 2=bottom-center, 3=bottom-right,
    # 5=top-left, 6=top-center, 7=top-right,
    # 9=mid-left, 10=mid-center, 11=mid-right.
    alignment: int = Field(default=2, ge=1, le=11)
    # Margin from the edge implied by alignment, in pixels.
    margin_v: int = Field(default=80, ge=0, le=500)
    bold: bool = True
    italic: bool = False


class SubtitleConfig(BaseModel):
    """Caption/subtitle config for the MP4 compose.

    Four modes:

    - ``off``: no subtitles (current behavior).
    - ``auto``: one cue per scene, text pulled from ``scene.narration``.
    - ``manual``: one cue per scene, text pulled from ``manual_texts[i]``
      (user-edited). Falls back to ``scene.narration`` when an entry is blank.
    - ``custom``: ``srt_content`` is a full SRT the user provides (e.g. from
      Whisper or their own editor). The backend does not touch the timing.
    """

    mode: SubtitleMode = "off"
    manual_texts: list[str] | None = None
    srt_content: str | None = None
    style: SubtitleStyle = Field(default_factory=SubtitleStyle)


class ComposeRequest(BaseModel):
    scenes: list[ComposeSceneInput]
    aspect_ratio: AspectRatio = "9:16"
    fps: int = 30
    bgm: BgmConfig | None = None
    subtitles: SubtitleConfig | None = None
    # Cross-fade duration (seconds) between consecutive scenes. 0 disables the
    # transition and falls back to a hard cut (fast stream-copy concat). The
    # default ~0.25 s feels close to CapCut's "default transition" and smooths
    # over the tiny audio click that shows up when two TTS clips are stitched
    # back-to-back.
    transition_seconds: float = Field(default=0.25, ge=0.0, le=1.0)


class GenerateMetadataRequest(BaseModel):
    provider: ProviderConfig
    topic: str
    script_summary: str | None = None
    language: str = "id"


class GenerateMetadataResponse(BaseModel):
    title: str
    description: str
    hashtags: list[str]
