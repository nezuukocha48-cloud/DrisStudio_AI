#!/usr/bin/env bash
# One-command installer for DrisStudio_AI.
#
# Usage (fresh VPS / workstation with Docker + compose plugin):
#     curl -fsSL https://raw.githubusercontent.com/nezuukocha48-cloud/DrisStudio_AI/main/install.sh | bash
#
# Or from a local clone:
#     ./install.sh
#
# What it does:
#   1. Verifies Docker + `docker compose` plugin are present.
#   2. Clones the repo into ./DrisStudio_AI if run standalone.
#   3. Copies .env.example → .env when missing.
#   4. Runs `docker compose up -d --build`.
#   5. Prints the URL to open in your browser.

set -euo pipefail

REPO_URL="https://github.com/nezuukocha48-cloud/DrisStudio_AI.git"
REPO_DIR_NAME="DrisStudio_AI"

log() { printf "\033[1;36m==>\033[0m %s\n" "$*"; }
die() { printf "\033[1;31merror:\033[0m %s\n" "$*" >&2; exit 1; }

command -v docker >/dev/null 2>&1 \
  || die "docker is not installed. See https://docs.docker.com/engine/install/"

if docker compose version >/dev/null 2>&1; then
  COMPOSE=(docker compose)
elif command -v docker-compose >/dev/null 2>&1; then
  COMPOSE=(docker-compose)
else
  die "docker compose plugin not found. Install via https://docs.docker.com/compose/install/"
fi

# If we are not already inside a repo clone, clone one next to cwd.
if [[ ! -f "docker-compose.yml" || ! -d "backend" || ! -d "frontend" ]]; then
  if [[ -d "$REPO_DIR_NAME" ]]; then
    log "reusing existing ./$REPO_DIR_NAME"
  else
    log "cloning $REPO_URL"
    git clone --depth 1 "$REPO_URL" "$REPO_DIR_NAME"
  fi
  cd "$REPO_DIR_NAME"
fi

[[ -f .env ]] || { log "creating .env from template"; cp .env.example .env; }

PORT="$(grep -E '^PORT=' .env | tail -1 | cut -d= -f2 | tr -d '[:space:]')"
PORT="${PORT:-8080}"

log "building images and starting services (this takes ~2–5 min first time)"
"${COMPOSE[@]}" up -d --build

log "waiting for backend to become healthy"
for _ in $(seq 1 40); do
  status="$("${COMPOSE[@]}" ps --format json backend 2>/dev/null | grep -o '"Health":"[^"]*"' | head -1 || true)"
  case "$status" in
    *healthy*)
      log "backend healthy"
      break
      ;;
  esac
  sleep 3
done

log "done. Open http://localhost:${PORT}"
log "logs:      ${COMPOSE[*]} logs -f"
log "stop:      ${COMPOSE[*]} down"
log "update:    git pull && ${COMPOSE[*]} up -d --build"
