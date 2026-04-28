"""Tests for the Pro Mode project CRUD endpoints.

These exercise the full HTTP surface via TestClient but use a tmp_path dir so
they don't leak state into the real ``backend/data/projects/``.
"""
from __future__ import annotations

import importlib

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def client(tmp_path, monkeypatch) -> TestClient:
    monkeypatch.setenv("DRISSTUDIO_PROJECTS_DIR", str(tmp_path))
    # Reload store so the env var is re-read by any cached path.
    from app import project_store

    importlib.reload(project_store)
    from app.main import app

    return TestClient(app)


def _sample_payload() -> dict:
    return {
        "data": {
            "title": "Misteri Langit Biru",
            "topic": "kenapa langit biru",
            "category": "sains",
            "language": "id",
            "style": "educational",
            "aspect_ratio": "9:16",
            "narrator_id": "denny",
            "num_scenes": 3,
            "step": 1,
            "scenes": [
                {
                    "scene_number": 1,
                    "narration": "hook",
                    "image_prompt": "sky",
                    "duration_seconds": 5.0,
                    "image_candidates": [
                        {"mime_type": "image/png", "data_base64": "Zm9v", "source": "ai"}
                    ],
                    "selected_image_index": 0,
                    "audio": {"mime_type": "audio/mpeg", "data_base64": "YmFy", "source": "ai"},
                }
            ],
        }
    }


def test_create_get_update_delete_roundtrip(client: TestClient) -> None:
    # Empty list to start.
    r = client.get("/api/projects")
    assert r.status_code == 200
    assert r.json() == {"projects": []}

    # Create.
    r = client.post("/api/projects", json=_sample_payload())
    assert r.status_code == 200
    created = r.json()
    pid = created["id"]
    assert pid.startswith("proj_")
    assert created["title"] == "Misteri Langit Biru"
    assert created["created_at"] and created["updated_at"]

    # List summary drops heavy blobs but keeps meta.
    r = client.get("/api/projects")
    assert r.status_code == 200
    summaries = r.json()["projects"]
    assert len(summaries) == 1
    s = summaries[0]
    assert s["id"] == pid
    assert s["num_scenes"] == 1
    assert s["scene_preview"][0]["has_image"] is True
    assert s["scene_preview"][0]["has_audio"] is True
    assert "image_candidates" not in s["scene_preview"][0]
    assert "audio" not in s["scene_preview"][0]

    # Get returns full record including blobs.
    r = client.get(f"/api/projects/{pid}")
    assert r.status_code == 200
    full = r.json()
    assert full["scenes"][0]["image_candidates"][0]["data_base64"] == "Zm9v"
    assert full["scenes"][0]["audio"]["data_base64"] == "YmFy"

    # Update patches shallowly + bumps updated_at but preserves id/created_at.
    r = client.put(f"/api/projects/{pid}", json={"data": {"step": 3, "title": "Edited"}})
    assert r.status_code == 200
    patched = r.json()
    assert patched["id"] == pid
    assert patched["created_at"] == full["created_at"]
    assert patched["updated_at"] >= full["updated_at"]
    assert patched["step"] == 3
    assert patched["title"] == "Edited"
    # Untouched fields survive.
    assert patched["topic"] == "kenapa langit biru"

    # Delete + 404 after.
    r = client.delete(f"/api/projects/{pid}")
    assert r.status_code == 200
    r = client.get(f"/api/projects/{pid}")
    assert r.status_code == 404


def test_update_and_delete_unknown_404(client: TestClient) -> None:
    r = client.put("/api/projects/proj_missing", json={"data": {"step": 2}})
    assert r.status_code == 404
    r = client.delete("/api/projects/proj_missing")
    assert r.status_code == 404
    r = client.get("/api/projects/proj_missing")
    assert r.status_code == 404


def test_invalid_id_rejected_cleanly(client: TestClient) -> None:
    """Path traversal / weird ids must 404, never serve outside the dir."""
    # Characters outside the allow list: slash, dot, unicode.
    r = client.get("/api/projects/..%2Fevil")
    assert r.status_code == 404
    r = client.get("/api/projects/bad.id.dots")
    # Our regex rejects dots too, so this 404s cleanly.
    assert r.status_code == 404


def test_list_ordered_newest_first(client: TestClient) -> None:
    import time

    first = client.post("/api/projects", json=_sample_payload()).json()
    time.sleep(0.01)
    second_payload = _sample_payload()
    second_payload["data"]["title"] = "Second"
    second = client.post("/api/projects", json=second_payload).json()

    summaries = client.get("/api/projects").json()["projects"]
    ids = [s["id"] for s in summaries]
    assert ids == [second["id"], first["id"]]
