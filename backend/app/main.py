from __future__ import annotations

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.routers import (
    bgm_library,
    compose,
    generate,
    projects,
    settings,
    stock_video,
    viral,
)

app = FastAPI(
    title="DrisStudioAI",
    description="Auto script + auto image + auto voice-over. Satu tools, semua jadi.",
    version="0.1.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(settings.router)
app.include_router(generate.router)
app.include_router(compose.router)
app.include_router(bgm_library.router)
app.include_router(projects.router)
app.include_router(stock_video.router)
app.include_router(viral.router)


@app.get("/healthz")
async def healthz() -> dict[str, str]:
    return {"status": "ok"}
