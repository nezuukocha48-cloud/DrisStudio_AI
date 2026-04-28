from __future__ import annotations

import base64
import json
import re

from fastapi import APIRouter, HTTPException

from app.language_sanitize import (
    contains_foreign_script,
    is_latin_script_language,
    sanitize_narration,
)
from app.providers import get_provider
from app.providers.base import ProviderError
from app.schemas import (
    GenerateImageRequest,
    GenerateImageResponse,
    GenerateMetadataRequest,
    GenerateMetadataResponse,
    GenerateSceneNarrationRequest,
    GenerateSceneNarrationResponse,
    GenerateScriptRequest,
    GenerateTtsRequest,
    GenerateTtsResponse,
    GenerateViralScriptRequest,
    Scene,
    Script,
)

router = APIRouter(prefix="/api/generate", tags=["generate"])


SYSTEM_PROMPT = """You are a short-form video script writer.
Given a topic, produce a concise narration broken into scenes for a vertical video.
Each scene must have:
- scene_number (1-indexed)
- narration: 1-3 sentences in the requested language, natural and engaging for voice-over
- image_prompt: English description of a photo/illustration that fits the narration
- duration_seconds: realistic voice-over duration (typically 4-8 seconds)

LANGUAGE CONSTRAINT — read carefully:
The `narration` field MUST be written ENTIRELY in the requested language. Do
NOT mix in characters from any other writing system. For example, if the
language is "id" (Indonesian), "en" (English), or any other language that
uses the Latin alphabet, you MUST NOT emit Chinese, Japanese, Korean, Thai,
Arabic, Hebrew, Cyrillic, Devanagari, or any other non-Latin characters in
the narration. If you find yourself about to write a word like 找了 or 的,
write the equivalent word in the requested language instead (e.g. "mencari",
"yang"). This applies to every single character in every narration field.

Respond with JSON in this exact shape:
{
  "title": "...",
  "scenes": [
    {"scene_number": 1, "narration": "...", "image_prompt": "...", "duration_seconds": 5}
  ]
}
Return ONLY the JSON, no markdown fences or commentary.
"""


@router.post("/script", response_model=Script)
async def generate_script(body: GenerateScriptRequest) -> Script:
    provider = get_provider(body.provider)
    user_prompt = (
        f"Topic: {body.topic}\n"
        f"Language: {body.language}\n"
        f"Style: {body.style}\n"
        f"Number of scenes: {body.num_scenes}\n"
    )
    if body.extra_instructions:
        user_prompt += f"Extra instructions: {body.extra_instructions}\n"

    # Up to 2 attempts — second pass uses a stricter reminder so reasoning
    # models don't spend their whole budget on chain-of-thought and forget
    # to emit the actual JSON body. The second attempt is also triggered when
    # the first response parses but leaks foreign-script characters into
    # narration (some Chinese-origin models code-switch, e.g. dropping ``找了``
    # into Indonesian output).
    last_raw: str | None = None
    best_parsed: dict | None = None
    for attempt in range(2):
        prompt = user_prompt
        if attempt == 1:
            prompt += (
                "\nIMPORTANT: Output ONLY the JSON object defined in the system"
                " prompt. Do not include any <think> preamble, markdown fences,"
                " commentary, or explanations. Keep reasoning internal.\n"
            )
            if is_latin_script_language(body.language):
                prompt += (
                    "REMINDER: The target language uses the Latin alphabet"
                    " only. Do NOT emit any Chinese, Japanese, Korean, Arabic,"
                    " or other non-Latin characters in any narration field —"
                    " translate those words into the target language.\n"
                )
        try:
            raw = await provider.generate_text(SYSTEM_PROMPT, prompt)
        except ProviderError as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc
        except NotImplementedError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        last_raw = raw
        attempt_parsed = _parse_json_loose(raw)
        if isinstance(attempt_parsed, dict) and attempt_parsed.get("scenes"):
            # Keep the first valid-enough response so a garbage retry cannot
            # discard a usable (possibly contaminated) result. The sanitizer
            # downstream will strip any leaked foreign-script characters.
            if best_parsed is None:
                best_parsed = attempt_parsed
            # Prefer a clean retry over the contaminated first result.
            if not _any_scene_contaminated(attempt_parsed, body.language):
                best_parsed = attempt_parsed
                break
            # Contaminated but valid — retry if we still have budget.
            if attempt == 0:
                continue
            break

    if not isinstance(best_parsed, dict):
        preview = (last_raw or "")[:200].replace("\n", " ")
        raise HTTPException(
            status_code=502,
            detail=(
                "Provider tidak mengembalikan JSON yang valid untuk script. "
                f"Cuplikan respons: {preview!r}. Coba ulang sebentar lagi."
            ),
        )
    parsed = best_parsed

    scenes: list[Scene] = []
    for s in parsed.get("scenes", []) or []:
        if not isinstance(s, dict):
            continue
        try:
            normalized = _normalize_scene(s, len(scenes) + 1)
            # Last-resort safety net: if a second attempt still leaked foreign
            # characters, strip them so the user gets clean text rather than
            # narration the TTS engine will mispronounce or choke on.
            normalized["narration"] = sanitize_narration(
                normalized["narration"], body.language
            )
            scenes.append(Scene(**normalized))
        except Exception:  # noqa: BLE001
            continue
    if not scenes:
        raise HTTPException(
            status_code=502,
            detail=(
                "Provider mengembalikan JSON tapi tidak ada scene yang valid. "
                "Topik mungkin ditolak atau model kehabisan budget — coba ulang "
                "atau kurangi jumlah scene."
            ),
        )
    return Script(
        title=parsed.get("title") or body.topic,
        language=body.language,
        scenes=scenes,
    )


def _any_scene_contaminated(parsed: dict, language: str | None) -> bool:
    """True if at least one scene's narration contains foreign-script chars.

    Scanned against the target language so we can early-retry before falling
    back to the destructive sanitize pass.
    """
    scenes = parsed.get("scenes") or []
    if not isinstance(scenes, list):
        return False
    for s in scenes:
        if not isinstance(s, dict):
            continue
        narration = (
            s.get("narration")
            or s.get("script")
            or s.get("text")
            or s.get("content")
            or s.get("voice_over")
            or ""
        )
        if contains_foreign_script(str(narration), language):
            return True
    return False


def _normalize_scene(s: dict, default_num: int) -> dict:
    """Best-effort mapping of alternate keys some reasoning LLMs emit.

    Common drift: `script`/`text` in place of `narration`, `visual`/`prompt` in
    place of `image_prompt`, string `duration` in place of numeric
    `duration_seconds`.
    """
    narration = (
        s.get("narration")
        or s.get("script")
        or s.get("text")
        or s.get("content")
        or s.get("voice_over")
        or ""
    )
    image_prompt = (
        s.get("image_prompt")
        or s.get("imagePrompt")
        or s.get("visual")
        or s.get("prompt")
        or s.get("scene_description")
        or narration
    )
    dur_raw = (
        s.get("duration_seconds")
        if s.get("duration_seconds") is not None
        else s.get("duration")
    )
    duration: float = 5.0
    if isinstance(dur_raw, (int, float)):
        duration = float(dur_raw)
    elif isinstance(dur_raw, str):
        m = re.search(r"\d+(?:\.\d+)?", dur_raw)
        if m:
            duration = float(m.group(0))
    return {
        "scene_number": int(s.get("scene_number") or default_num),
        "narration": str(narration).strip(),
        "image_prompt": str(image_prompt).strip(),
        "duration_seconds": max(1.0, duration),
    }


SCENE_NARRATION_SYSTEM_PROMPT = """You rewrite the narration line for ONE
scene in a short-form video. Keep the output in the requested language and
style. Do NOT renumber scenes, do NOT produce JSON, do NOT wrap in markdown
fences. Output a single narration string (1-3 sentences) and nothing else.

LANGUAGE CONSTRAINT: write the narration ENTIRELY in the requested language's
script. Do not mix in characters from other writing systems (Chinese,
Japanese, Korean, Thai, Arabic, Hebrew, Cyrillic, Devanagari). If the target
is a Latin-script language, use the Latin alphabet only.
"""


def _strip_narration_wrapping(raw: str) -> str:
    """LLMs sometimes wrap the narration in ``"…"``, markdown bold, or a
    "Narration: …" label. Strip these so the text is clean enough to hand to
    a TTS engine verbatim."""
    text = raw.strip()
    # Drop code fences / markdown wrappers
    if text.startswith("```"):
        # remove first and last fence lines
        lines = text.splitlines()
        if lines and lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].startswith("```"):
            lines = lines[:-1]
        text = "\n".join(lines).strip()
    # Drop leading labels like "Narration:", "Narasi:", "Scene 3:" etc.
    text = re.sub(
        r"^(narration|narasi|script|scene\s*\d*)\s*[:\-\u2013\u2014]\s*",
        "",
        text,
        flags=re.IGNORECASE,
    )
    # Drop surrounding matching quotes
    if len(text) >= 2 and text[0] in "\"'\u201c\u2018" and text[-1] in "\"'\u201d\u2019":
        text = text[1:-1].strip()
    return text


@router.post("/scene-narration", response_model=GenerateSceneNarrationResponse)
async def generate_scene_narration(
    body: GenerateSceneNarrationRequest,
) -> GenerateSceneNarrationResponse:
    provider = get_provider(body.provider)
    # Target ~2.5 spoken words per second as a rough pacing heuristic for
    # short-form voice-over — matches what the script-level prompt implies
    # (``typically 4-8 seconds`` per scene).
    target_words = max(6, round(body.duration_seconds * 2.5))
    user_prompt = (
        f"Topic: {body.topic}\n"
        f"Language: {body.language}\n"
        f"Style: {body.style}\n"
        f"Scene index: {body.scene_index + 1} of {body.total_scenes}\n"
        f"Visual prompt (for context, don't describe it literally): {body.image_prompt}\n"
        f"Target spoken duration: ~{body.duration_seconds:.1f} seconds"
        f" (~{target_words} words).\n"
    )
    if body.current_narration.strip():
        user_prompt += (
            "Current narration (rewrite it — keep the meaning but improve"
            f" flow, pacing, or vividness):\n{body.current_narration.strip()}\n"
        )
    if body.extra_instructions:
        user_prompt += f"Extra instructions: {body.extra_instructions}\n"

    try:
        raw = await provider.generate_text(
            SCENE_NARRATION_SYSTEM_PROMPT, user_prompt
        )
    except ProviderError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except NotImplementedError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    narration = _strip_narration_wrapping(raw)
    narration = sanitize_narration(narration, body.language)
    if not narration.strip():
        raise HTTPException(
            status_code=502,
            detail=(
                "Provider tidak mengembalikan narasi yang valid. Coba ulang atau"
                " ganti provider text."
            ),
        )
    return GenerateSceneNarrationResponse(narration=narration)


VIRAL_SCRIPT_SYSTEM_PROMPT = """You are a short-form news/trending video
script writer. The caller pastes the body of a news article or viral post
below. Your job is to turn that article into a tight, punchy script for a
vertical short-form video (TikTok / Shorts / Reels).

HARD RULES you must follow:

1. NEVER copy sentences verbatim from the article. Paraphrase every
   sentence in the narrator's own voice. Verbatim copying is plagiarism
   and will trigger copyright strikes.
2. Report the FACTS only (who / what / when / where / why / how). Opinions
   from the article must be attributed ("menurut artikel…", "kata Kompas…"),
   never stated as your own.
3. Output JSON with the same schema used by the main script endpoint:
   {
     "title": "...",
     "scenes": [
       {"scene_number": 1, "narration": "...", "image_prompt": "...",
        "duration_seconds": 5}
     ]
   }
4. The narration MUST be written entirely in the requested language.
   Do not mix in characters from any other writing system. If the target is
   Latin-script (id, en, ms, fr, es, pt, de, …), use the Latin alphabet
   only — no CJK, Arabic, Cyrillic, Devanagari, Thai, or Hebrew characters.
5. `image_prompt` is an English photo/illustration description that fits
   the scene's narration (used by the image/stock-clip step downstream).
6. `duration_seconds` should be 4-8 seconds per scene unless the caller
   explicitly overrides.
7. The first scene is the HOOK — start with the most attention-grabbing
   fact. The last scene must end with a subtle CTA ("Apa pendapatmu?
   komen di bawah", "Simak perkembangannya", etc.) suitable for the
   target language.
8. Return ONLY the JSON, no markdown fences, no commentary, no <think>
   preamble.
"""


@router.post("/viral-script", response_model=Script)
async def generate_viral_script(body: GenerateViralScriptRequest) -> Script:
    """Turn a news article body into a short-form video script.

    Shares the retry/sanitize/foreign-script-scrub pipeline with the normal
    ``/script`` endpoint so the output quality stays consistent. The main
    difference is that the user prompt carries the pasted article text and
    source metadata, and the system prompt forbids verbatim copying.
    """
    provider = get_provider(body.provider)

    # Hard cap the article length we forward to the model. 8k characters is
    # enough for every reasonable short-form source (Detik/Kompas articles
    # rarely exceed 5k) but prevents a rogue paste from blowing the model's
    # context window. The LLM will paraphrase, not copy, so losing trailing
    # content is low risk.
    article_snippet = body.article_body.strip()[:8000]

    user_prompt_parts: list[str] = [
        f"Language: {body.language}",
        f"Style: {body.style}",
        f"Number of scenes: {body.num_scenes}",
    ]
    if body.source_label:
        user_prompt_parts.append(f"Source outlet: {body.source_label}")
    if body.source_url:
        user_prompt_parts.append(f"Source URL (for your reference only): {body.source_url}")
    if body.article_title.strip():
        user_prompt_parts.append(f"Article title: {body.article_title.strip()}")
    user_prompt_parts.append(
        "Article body (paraphrase — do NOT copy sentences verbatim):\n"
        f"{article_snippet}"
    )
    if body.extra_instructions:
        user_prompt_parts.append(f"Extra instructions: {body.extra_instructions}")
    user_prompt = "\n".join(user_prompt_parts) + "\n"

    last_raw: str | None = None
    best_parsed: dict | None = None
    for attempt in range(2):
        prompt = user_prompt
        if attempt == 1:
            prompt += (
                "\nIMPORTANT: Output ONLY the JSON object defined in the system"
                " prompt. No <think>, no markdown fences, no commentary.\n"
            )
            if is_latin_script_language(body.language):
                prompt += (
                    "REMINDER: Target language uses Latin alphabet only. Do NOT"
                    " emit CJK / Arabic / Cyrillic / Devanagari characters in"
                    " any narration field.\n"
                )
        try:
            raw = await provider.generate_text(VIRAL_SCRIPT_SYSTEM_PROMPT, prompt)
        except ProviderError as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc
        except NotImplementedError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        last_raw = raw
        attempt_parsed = _parse_json_loose(raw)
        if isinstance(attempt_parsed, dict) and attempt_parsed.get("scenes"):
            if best_parsed is None:
                best_parsed = attempt_parsed
            if not _any_scene_contaminated(attempt_parsed, body.language):
                best_parsed = attempt_parsed
                break
            if attempt == 0:
                continue
            break

    if not isinstance(best_parsed, dict):
        preview = (last_raw or "")[:200].replace("\n", " ")
        raise HTTPException(
            status_code=502,
            detail=(
                "Provider tidak mengembalikan JSON yang valid untuk viral-script."
                f" Cuplikan respons: {preview!r}. Coba ulang sebentar lagi."
            ),
        )

    scenes: list[Scene] = []
    for s in best_parsed.get("scenes", []) or []:
        if not isinstance(s, dict):
            continue
        try:
            normalized = _normalize_scene(s, len(scenes) + 1)
            normalized["narration"] = sanitize_narration(
                normalized["narration"], body.language
            )
            scenes.append(Scene(**normalized))
        except Exception:  # noqa: BLE001
            continue
    if not scenes:
        raise HTTPException(
            status_code=502,
            detail=(
                "Provider mengembalikan JSON tapi tidak ada scene yang valid."
                " Coba artikel lain atau ganti provider text."
            ),
        )

    fallback_title = (
        best_parsed.get("title")
        or body.article_title.strip()
        or (body.source_label or "Viral")
    )
    return Script(
        title=str(fallback_title)[:200],
        language=body.language,
        scenes=scenes,
    )


@router.post("/image", response_model=GenerateImageResponse)
async def generate_image(body: GenerateImageRequest) -> GenerateImageResponse:
    provider = get_provider(body.provider)
    try:
        data, mime = await provider.generate_image(body.prompt, body.aspect_ratio)
    except ProviderError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except NotImplementedError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return GenerateImageResponse(mime_type=mime, data_base64=base64.b64encode(data).decode())


@router.post("/tts", response_model=GenerateTtsResponse)
async def generate_tts(body: GenerateTtsRequest) -> GenerateTtsResponse:
    provider = get_provider(body.provider)
    try:
        data, mime = await provider.generate_tts(
            body.text, voice=body.voice, language=body.language
        )
    except ProviderError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except NotImplementedError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return GenerateTtsResponse(mime_type=mime, data_base64=base64.b64encode(data).decode())


METADATA_SYSTEM_PROMPT = """You write YouTube/TikTok metadata for short-form videos.
Given a topic and optional script summary, produce:
- title: catchy, 50-90 chars, in the requested language, with strong hook. No emoji.
- description: 2-4 short paragraphs in the requested language, ending with a call-to-action
  ("Tonton sampai habis dan jangan lupa like, comment, subscribe." for id; similar for others).
- hashtags: 5-10 short trending-style hashtags (no spaces, no "#" prefix).

Respond with JSON only:
{"title": "...", "description": "...", "hashtags": ["tag1", "tag2", ...]}
No markdown fences, no commentary."""


def _fallback_metadata(body: GenerateMetadataRequest) -> GenerateMetadataResponse:
    """Best-effort default when provider misbehaves — avoid 502ing the UI."""
    topic = body.topic.strip() or "Video baru"
    if body.language.lower().startswith("id"):
        cta = "Tonton sampai habis dan jangan lupa like, comment, subscribe."
        desc = f"{topic}.\n\n{cta}"
    else:
        desc = f"{topic}.\n\nWatch till the end, like, comment and subscribe."
    # Simple slugged hashtags from topic words.
    words = [w.strip(" .,!?") for w in topic.split() if len(w) > 2]
    tags = [w.lower() for w in words[:6]]
    return GenerateMetadataResponse(title=topic, description=desc, hashtags=tags)


_JSON_OBJECT_RE = re.compile(r"\{[\s\S]*\}")
_THINK_RE = re.compile(r"<think>[\s\S]*?</think>", re.IGNORECASE)


def _parse_json_loose(raw: str | None) -> dict | None:
    """Parse a JSON object out of a possibly-chatty LLM response.

    Handles:
    - empty / None input
    - `<think>…</think>` reasoning preambles (MiniMax M2.x, DeepSeek-R1, …)
    - ```json fenced blocks```
    - extra prose before / after a JSON object
    """
    if not raw:
        return None
    text = _THINK_RE.sub("", raw)
    # Some models emit only the closing </think> without the opener.
    text = text.split("</think>")[-1].strip()
    if text.startswith("```"):
        text = text.strip("`")
        if text.startswith("json"):
            text = text[4:]
        text = text.strip()
    try:
        obj = json.loads(text)
    except json.JSONDecodeError:
        m = _JSON_OBJECT_RE.search(text)
        if not m:
            return None
        try:
            obj = json.loads(m.group(0))
        except json.JSONDecodeError:
            return None
    return obj if isinstance(obj, dict) else None


@router.post("/metadata", response_model=GenerateMetadataResponse)
async def generate_metadata(body: GenerateMetadataRequest) -> GenerateMetadataResponse:
    provider = get_provider(body.provider)
    user_prompt = f"Topic: {body.topic}\nLanguage: {body.language}\n"
    if body.script_summary:
        user_prompt += f"Script summary:\n{body.script_summary}\n"
    try:
        raw = await provider.generate_text(METADATA_SYSTEM_PROMPT, user_prompt)
    except ProviderError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except NotImplementedError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    parsed = _parse_json_loose(raw)
    if not isinstance(parsed, dict):
        # Provider gave us empty / non-JSON output. Don't 502 the UI — fall back
        # to a sensible default so the user at least has something to edit.
        return _fallback_metadata(body)

    tags = parsed.get("hashtags") or []
    # Normalize tags: strip leading '#', whitespace; drop empties.
    norm_tags = [str(t).lstrip("#").strip() for t in tags if str(t).strip()]
    return GenerateMetadataResponse(
        title=str(parsed.get("title") or body.topic),
        description=str(parsed.get("description") or ""),
        hashtags=norm_tags,
    )
