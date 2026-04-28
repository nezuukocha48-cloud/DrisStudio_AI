"""Curated royalty-free BGM library bundled with the app.

All tracks shipped in ``app/bgm_library/tracks/`` are public domain (CC0) and
safe to redistribute as part of a commercial product. The manifest enumerates
each track's mood and author, plus a category→mood mapping the frontend uses
for the "Auto" picker.

Endpoints
---------
GET /api/bgm-library/manifest
    Small JSON describing moods, category→mood mapping, and track metadata.
GET /api/bgm-library/tracks/{track_id}
    Streams the raw mp3 for a given track id. Used by the frontend preview
    player and by the compose pipeline when the user selects a library track
    rather than uploading their own.
"""
from __future__ import annotations

import json
from pathlib import Path

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse, JSONResponse

router = APIRouter(prefix="/api/bgm-library", tags=["bgm-library"])

_LIBRARY_DIR = Path(__file__).resolve().parent.parent / "bgm_library"
_TRACKS_DIR = _LIBRARY_DIR / "tracks"
_MANIFEST_PATH = _LIBRARY_DIR / "manifest.json"


def _load_manifest() -> dict:
    with _MANIFEST_PATH.open("r", encoding="utf-8") as f:
        return json.load(f)


def _track_index() -> dict[str, dict]:
    return {t["id"]: t for t in _load_manifest().get("tracks", [])}


@router.get("/manifest")
async def get_manifest() -> JSONResponse:
    """Return the library manifest (moods, mapping, track metadata)."""
    return JSONResponse(_load_manifest())


@router.get("/tracks/{track_id}")
async def get_track(track_id: str) -> FileResponse:
    """Stream a single track's mp3 file."""
    track = _track_index().get(track_id)
    if track is None:
        raise HTTPException(status_code=404, detail=f"unknown track: {track_id}")
    fname = track.get("file")
    if not isinstance(fname, str):
        raise HTTPException(status_code=500, detail="manifest track missing 'file'")
    path = _TRACKS_DIR / fname
    # Defensive: never serve anything outside the tracks directory.
    try:
        path.resolve().relative_to(_TRACKS_DIR.resolve())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="invalid path") from exc
    if not path.is_file():
        raise HTTPException(status_code=404, detail=f"track file missing: {fname}")
    return FileResponse(path, media_type="audio/mpeg", filename=fname)
