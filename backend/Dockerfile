# syntax=docker/dockerfile:1.7
#
# FastAPI + ffmpeg. Persists Pro-mode projects to /data so a docker volume
# can keep them across container rebuilds (DRISSTUDIO_PROJECTS_DIR is read
# by app/project_store.py).

FROM python:3.12-slim

# ffmpeg is required by /api/compose/mp4 to stitch scene clips + mix BGM.
# ca-certificates is needed for HTTPS calls out to provider APIs.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

RUN pip install --no-cache-dir uv==0.5.11

COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev

COPY app ./app

# Volume mount target; project_store writes one JSON per Pro project here.
RUN mkdir -p /data
ENV DRISSTUDIO_PROJECTS_DIR=/data \
    PORT=8000 \
    PATH="/app/.venv/bin:${PATH}"

EXPOSE 8000

CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
