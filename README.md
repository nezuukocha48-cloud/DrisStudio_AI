# DrisStudioAI

> Auto script + auto image + auto voice-over. Satu tools, semua jadi.

A universal, provider-agnostic studio that turns a topic prompt into a short-form video (or a bundle of raw assets) in one click.

- **Universal LLM / image / TTS support** — bring your own key for OpenAI, Anthropic, Google Gemini, Groq, DeepSeek, OpenRouter, ElevenLabs, Replicate, or any OpenAI-compatible endpoint.
- **Check API button** — paste a key, click Check, and the backend auto-detects which capabilities (Script / Image / Voice-over) it supports and which models are available.
- **Choose per-capability** — mix and match (e.g. Claude for script, Flux on Replicate for images, ElevenLabs for voice).
- **Output** — download either a finished MP4 (composed with ffmpeg) or a ZIP of the raw assets (script + per-scene image + per-scene audio).
- API keys are stored **only in your browser** (`localStorage`) and sent directly to the backend on each request; nothing is persisted server-side.

## Tech stack

- `frontend/` — Next.js 16 (App Router) + Tailwind v4
- `backend/` — FastAPI + httpx, provider adapters in `app/providers/`
- `ffmpeg` is required server-side for MP4 composition

## Quick start with Docker (recommended)

Requires Docker + the `docker compose` plugin (included with Docker Desktop and modern Docker Engine).

One-liner on a fresh machine:

```bash
curl -fsSL https://raw.githubusercontent.com/nezuukocha48-cloud/DrisStudio_AI/main/install.sh | bash
```

Or from an existing clone:

```bash
docker compose up -d --build
```

Then open <http://localhost:8080>, go to **Settings**, paste a provider key, click **Check API**, and head to **Create**.

Both services come up behind the same origin — the `web` container serves the Next.js static export and reverse-proxies `/api/*` to the `backend` container, so there is no CORS setup to do. Pro-mode project files persist in the named volume `projects_data` (survives `docker compose down`).

Control the published host port via `.env`:

```bash
cp .env.example .env
# edit PORT=... if 8080 is taken, then:
docker compose up -d --build
```

Common commands:

```bash
docker compose logs -f            # tail logs
docker compose down               # stop (volume kept)
docker compose down -v            # stop + wipe projects volume
git pull && docker compose up -d --build   # update
```

## Local dev without Docker

```bash
# backend
cd backend
uv sync
uv run uvicorn app.main:app --reload --port 8000

# frontend (separate shell)
cd frontend
pnpm install
pnpm dev
```

Open <http://localhost:3000>, go to **Settings**, paste a key, click **Check API**, then head to **Create**.

To point the frontend at a non-local backend, set `NEXT_PUBLIC_API_BASE`:

```
NEXT_PUBLIC_API_BASE=https://your-backend.example.com pnpm dev
```

## Backend endpoints

- `POST /api/check-api` — probe a provider key, return capability matrix
- `POST /api/generate/script` — generate a scene-by-scene script (JSON)
- `POST /api/generate/image` — generate an image for a scene
- `POST /api/generate/tts` — generate voice-over audio for a scene
- `POST /api/compose/mp4` — stitch images + audio into a single MP4
- `POST /api/compose/zip` — bundle raw per-scene assets into a ZIP

## Adding a new provider

1. Add a class under `backend/app/providers/` that inherits from `BaseProvider`.
2. Implement `probe()` plus any of `generate_text`, `generate_image`, `generate_tts`.
3. Register it in `backend/app/providers/__init__.py` and append an entry to `frontend/src/lib/providers.ts`.
