#!/usr/bin/env bash
# Phase 27.259/260: query budget against production-like volume.
#
# Starts a disposable PostgreSQL (with pg_stat_statements) and Redis, applies
# all migrations, seeds infrastructure/tests/perf/seed-volume.sql, starts the
# BUILT API (apps/api/dist) and checks the hot read endpoints against their
# latency budget. Never touches DEV/STAGING/PROD; everything is removed at
# the end. PERF_WEB=1 also measures Web Vitals (docs/operations/web-performance.md).
# Usage from the repository root after `pnpm turbo build`:
#   bash infrastructure/tests/perf/run-query-budget.sh
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$ROOT_DIR"

SUFFIX="$(date +%s)-$$"
PG="kf-perf-pg-$SUFFIX"
REDIS="kf-perf-redis-$SUFFIX"
PG_PASSWORD="perf-$(openssl rand -hex 12)"
REDIS_PASSWORD="perf-$(openssl rand -hex 12)"

cleanup() { docker rm -f "$PG" "$REDIS" >/dev/null 2>&1 || true; }
trap cleanup EXIT

docker run -d --name "$PG" -p 127.0.0.1::5432 \
  -e POSTGRES_USER=perf -e POSTGRES_DB=perf -e POSTGRES_PASSWORD="$PG_PASSWORD" \
  postgres:17-alpine postgres -c shared_preload_libraries=pg_stat_statements >/dev/null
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
started=$SECONDS
docker exec -i "$PG" psql -U perf -d perf -q <infrastructure/tests/perf/seed-volume.sql
echo "Seeded in $((SECONDS - started)) s"

echo "=== Query budget ==="
PERF_PG_CONTAINER="$PG" REDIS_PORT="$REDIS_PORT" REDIS_PASSWORD="$REDIS_PASSWORD" \
  node infrastructure/tests/perf/query-budget.mjs
