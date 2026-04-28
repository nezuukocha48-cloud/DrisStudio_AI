# syntax=docker/dockerfile:1.7
#
# Multi-stage build: Next.js static export baked into a tiny Caddy image that
# also reverse-proxies /api/* → backend:8000. This lets `docker compose up`
# expose a single port with zero CORS setup.
#
# NEXT_PUBLIC_API_BASE is passed as an empty string so the compiled bundle uses
# same-origin fetches (Caddy handles the split). Override at build time if you
# want the frontend to talk directly to a separate backend host.

FROM node:20-alpine AS build

WORKDIR /app

# Enable pnpm via corepack (pinned to whatever ships with node:20-alpine).
RUN corepack enable && corepack prepare pnpm@latest --activate

# Copy manifests first so Docker can cache the install layer.
COPY package.json pnpm-lock.yaml* ./
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    if [ -f pnpm-lock.yaml ]; then pnpm install --frozen-lockfile; \
    else pnpm install; fi

COPY . .

# Empty string = same-origin; Caddy in the final stage routes /api/* to backend.
ARG NEXT_PUBLIC_API_BASE=""
ENV NEXT_PUBLIC_API_BASE=$NEXT_PUBLIC_API_BASE

RUN pnpm build

# --- Runtime: Caddy serves /out and proxies /api/* to the backend ----------
FROM caddy:2-alpine

COPY --from=build /app/out /srv
COPY Caddyfile /etc/caddy/Caddyfile

EXPOSE 80
