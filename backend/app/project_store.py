"""Persistent storage for Pro Mode projects.

Pro Mode is the multi-step wizard (script → images → voice → compose) where
users can edit every intermediate artifact. Because those artifacts include
large base64 blobs (generated images, TTS audio), we keep each project as a
single JSON file on disk under ``data/projects/<id>.json``. The list endpoint
strips those blobs so the UI can paginate cheaply; the detail endpoint returns
the full record.

This module deliberately has no FastAPI dependency so it stays easy to unit
test and swap for S3/SQLite later without touching routers.
"""
from __future__ import annotations

import json
import os
import re
import threading
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

_DATA_DIR_ENV = "DRISSTUDIO_PROJECTS_DIR"
_DEFAULT_DIR = Path(__file__).resolve().parent.parent / "data" / "projects"
# Process-local lock to serialize writes to the same project id. A cross-process
# file lock would be overkill for the single-worker deployment shape today.
_lock = threading.Lock()
_SAFE_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def projects_dir() -> Path:
    """Root directory holding one JSON file per project.

    Can be overridden via ``DRISSTUDIO_PROJECTS_DIR`` env var (used by tests).
    """
    override = os.environ.get(_DATA_DIR_ENV)
    root = Path(override) if override else _DEFAULT_DIR
    root.mkdir(parents=True, exist_ok=True)
    return root


def _now_iso() -> str:
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


def new_id() -> str:
    """Return a new opaque, URL-safe project id."""
    return f"proj_{uuid.uuid4().hex[:12]}"


def _path_for(project_id: str) -> Path:
    if not _SAFE_ID.match(project_id):
        raise ValueError(f"invalid project id: {project_id!r}")
    return projects_dir() / f"{project_id}.json"


# ---------- CRUD ------------------------------------------------------------


def create(payload: dict[str, Any]) -> dict[str, Any]:
    """Persist a new project. Assigns id + timestamps, ignores any caller id."""
    pid = new_id()
    now = _now_iso()
    record = {**payload, "id": pid, "created_at": now, "updated_at": now}
    with _lock:
        _path_for(pid).write_text(json.dumps(record), encoding="utf-8")
    return record


def get(project_id: str) -> dict[str, Any] | None:
    """Return the full record or None if missing."""
    try:
        path = _path_for(project_id)
    except ValueError:
        return None
    if not path.is_file():
        return None
    with path.open("r", encoding="utf-8") as f:
        return json.load(f)


def update(project_id: str, patch: dict[str, Any]) -> dict[str, Any] | None:
    """Shallow-merge ``patch`` into the stored record, bumping updated_at.

    ``id`` and ``created_at`` are preserved regardless of the patch.
    """
    with _lock:
        current = get(project_id)
        if current is None:
            return None
        merged = {**current, **patch}
        merged["id"] = current["id"]
        merged["created_at"] = current.get("created_at", _now_iso())
        merged["updated_at"] = _now_iso()
        _path_for(project_id).write_text(json.dumps(merged), encoding="utf-8")
        return merged


def delete(project_id: str) -> bool:
    with _lock:
        try:
            path = _path_for(project_id)
        except ValueError:
            return False
        if not path.is_file():
            return False
        path.unlink()
        return True


# ---------- List / summary --------------------------------------------------


_HEAVY_KEYS = {"image_candidates", "audio", "bgm_state"}


def _strip_scene_blobs(scene: dict[str, Any]) -> dict[str, Any]:
    out = {k: v for k, v in scene.items() if k not in _HEAVY_KEYS}
    # Keep a light preview of the selected image (first 60 chars of mime) so
    # the UI can at least tell whether a scene has any image. We don't ship
    # the base64 payload in the list response.
    candidates = scene.get("image_candidates") or []
    selected = scene.get("selected_image_index", 0)
    out["has_image"] = (
        isinstance(candidates, list)
        and 0 <= selected < len(candidates)
        and bool(candidates[selected].get("data_base64"))
    )
    out["candidate_count"] = len(candidates) if isinstance(candidates, list) else 0
    audio = scene.get("audio")
    out["has_audio"] = bool(audio and audio.get("data_base64"))
    return out


def summarize(record: dict[str, Any]) -> dict[str, Any]:
    """Reduce a full record to a lightweight shape for list responses."""
    scenes = record.get("scenes") or []
    return {
        "id": record.get("id"),
        "title": record.get("title") or record.get("topic") or "Untitled",
        "topic": record.get("topic"),
        "category": record.get("category"),
        "language": record.get("language"),
        "style": record.get("style"),
        "aspect_ratio": record.get("aspect_ratio"),
        "num_scenes": len(scenes),
        "step": record.get("step", 1),
        "created_at": record.get("created_at"),
        "updated_at": record.get("updated_at"),
        "scene_preview": [_strip_scene_blobs(s) for s in scenes[:3]],
    }


def list_summaries() -> list[dict[str, Any]]:
    """Return summaries of all projects, newest first."""
    out: list[dict[str, Any]] = []
    for path in projects_dir().glob("*.json"):
        try:
            with path.open("r", encoding="utf-8") as f:
                out.append(summarize(json.load(f)))
        except (OSError, json.JSONDecodeError):
            # Corrupt or unreadable files are skipped rather than failing the
            # whole list endpoint.
            continue
    out.sort(key=lambda r: r.get("updated_at") or "", reverse=True)
    return out
