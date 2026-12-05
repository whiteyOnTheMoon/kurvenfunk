#!/usr/bin/env bash
# Phase 31.297: matchday load test (100 → 250 → 500 → 1000 concurrent fans).
#
# Starts a disposable PostgreSQL and Redis, applies all migrations, seeds the
# synthetic perf volume (infrastructure/tests/perf/seed-volume.sql), starts the
# BUILT API with production settings (read cache on) and runs
# matchday-load.mjs. Never touches DEV/STAGING/PROD; everything is removed at
# the end. LOAD_WEB=1 also starts the built web app (standalone) and mixes in
# page views. See docs/operations/load-test.md.
# Usage from the repository root after `pnpm turbo build`:
#   bash infrastructure/tests/load/run-load-test.sh
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$ROOT_DIR"

SUFFIX="$(date +%s)-$$"
PG="kf-load-pg-$SUFFIX"
REDIS="kf-load-redis-$SUFFIX"
PG_PASSWORD="load-$(openssl rand -hex 12)"
REDIS_PASSWORD="load-$(openssl rand -hex 12)"

cleanup() { docker rm -f "$PG" "$REDIS" >/dev/null 2>&1 || true; }
trap cleanup EXIT

# Production-like PostgreSQL limits (compose.prod.yml uses the defaults).
docker run -d --name "$PG" -p 127.0.0.1::5432 \
  -e POSTGRES_USER=perf -e POSTGRES_DB=perf -e POSTGRES_PASSWORD="$PG_PASSWORD" \
  postgres:17-alpine >/dev/null
docker run -d --name "$REDIS" -p 127.0.0.1::6379 \
  redis:7.4-alpine redis-server --requirepass "$REDIS_PASSWORD" >/dev/null

for _ in $(seq 1 60); do
  docker exec "$PG" pg_isready -U perf -d perf >/dev/null 2>&1 && break
  sleep 1
done
sleep 2
PG_PORT="$(docker port "$PG" 5432/tcp | head -1 | awk -F: '{print $NF}')"
REDIS_PORT="$(docker port "$REDIS" 6379/tcp | head -1 | awk -F: '{print $NF}')"
export DATABASE_URL="postgresql://perf:${PG_PASSWORD}@127.0.0.1:${PG_PORT}/perf"

echo "=== Migrate disposable database ==="
pnpm --filter @kurvenfunk/database exec prisma migrate deploy >/dev/null

echo "=== Seed synthetic volume ==="
docker exec -i "$PG" psql -U perf -d perf -q <infrastructure/tests/perf/seed-volume.sql

echo "=== Matchday load test ==="
ulimit -n 65536 2>/dev/null || true
LOAD_PG_CONTAINER="$PG" REDIS_PORT="$REDIS_PORT" REDIS_PASSWORD="$REDIS_PASSWORD" \
  node infrastructure/tests/load/matchday-load.mjs
