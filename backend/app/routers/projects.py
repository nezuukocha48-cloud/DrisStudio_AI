"""CRUD for Pro Mode projects.

See ``app/project_store.py`` for the on-disk layout. All endpoints accept and
return the free-form project JSON: the backend does not interpret scene
content beyond summarising it for the list endpoint. This keeps the schema
evolvable without locking the frontend into a rigid Pydantic model.
"""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app import project_store

router = APIRouter(prefix="/api/projects", tags=["projects"])


class ProjectCreateRequest(BaseModel):
    """Accept arbitrary project payload; frontend owns the shape."""

    data: dict[str, Any]


class ProjectUpdateRequest(BaseModel):
    data: dict[str, Any]


@router.get("")
async def list_projects() -> dict[str, Any]:
    return {"projects": project_store.list_summaries()}


@router.post("")
async def create_project(req: ProjectCreateRequest) -> dict[str, Any]:
    return project_store.create(req.data)


@router.get("/{project_id}")
async def get_project(project_id: str) -> dict[str, Any]:
    record = project_store.get(project_id)
    if record is None:
        raise HTTPException(status_code=404, detail="project not found")
    return record


@router.put("/{project_id}")
async def update_project(project_id: str, req: ProjectUpdateRequest) -> dict[str, Any]:
    merged = project_store.update(project_id, req.data)
    if merged is None:
        raise HTTPException(status_code=404, detail="project not found")
    return merged


@router.delete("/{project_id}")
async def delete_project(project_id: str) -> dict[str, str]:
    ok = project_store.delete(project_id)
    if not ok:
        raise HTTPException(status_code=404, detail="project not found")
    return {"status": "deleted"}
