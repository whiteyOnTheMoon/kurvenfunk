#!/usr/bin/env bash
# Phase 31.294: end-to-end backup → restore test in disposable containers.
#
# 1. Source: PostgreSQL with all migrations and the ~1.2 M-row perf seed, plus
#    a Keycloak realm with users in its own database (like STAGING/PROD).
# 2. Backup with the production script infrastructure/scripts/backup/postgres.sh.
# 3. restore-drill.sh restores it elsewhere and compares row counts, boots
#    Keycloak and (with API_IMAGE) the API on the restored data.
# Usage from the repository root (Docker required):
#   [API_IMAGE=kurvenfunk-api:drill] bash infrastructure/tests/restore/run-restore-drill.sh
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$ROOT_DIR"
KEYCLOAK_IMAGE="${KEYCLOAK_IMAGE:-quay.io/keycloak/keycloak:26.6.3}"

SUFFIX="$(date +%s)-$$"
NET="kf-restore-src-$SUFFIX"
PG="kf-restore-src-pg-$SUFFIX"
KC="kf-restore-src-kc-$SUFFIX"
WORK="$(mktemp -d)"
PG_PASSWORD="src-$(openssl rand -hex 12)"

cleanup() {
  docker rm -f "$KC" "$PG" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

docker network create "$NET" >/dev/null
docker run -d --name "$PG" --network "$NET" -p 127.0.0.1::5432 \
  -e POSTGRES_USER=kurvenfunk -e POSTGRES_DB=kurvenfunk -e POSTGRES_PASSWORD="$PG_PASSWORD" \
  postgres:17-alpine postgres -c shared_preload_libraries=pg_stat_statements >/dev/null
for _ in $(seq 1 60); do
  docker exec "$PG" pg_isready -U kurvenfunk -d kurvenfunk >/dev/null 2>&1 && break
  sleep 1
done
sleep 2
PG_PORT="$(docker port "$PG" 5432/tcp | head -1 | awk -F: '{print $NF}')"
docker exec "$PG" psql -U kurvenfunk -d kurvenfunk -Xqc 'CREATE DATABASE keycloak' >/dev/null

echo "=== Source: migrations and seed ==="
DATABASE_URL="postgresql://kurvenfunk:${PG_PASSWORD}@127.0.0.1:${PG_PORT}/kurvenfunk" \
  pnpm --filter @kurvenfunk/database exec prisma migrate deploy >/dev/null
docker exec -i "$PG" psql -U kurvenfunk -d kurvenfunk -q <infrastructure/tests/perf/seed-volume.sql

echo "=== Source: Keycloak realm with users ==="
docker run -d --name "$KC" --network "$NET" \
  -e KC_DB=postgres -e KC_DB_URL="jdbc:postgresql://$PG:5432/keycloak" \
  -e KC_DB_USERNAME=kurvenfunk -e KC_DB_PASSWORD="$PG_PASSWORD" \
  -e KC_BOOTSTRAP_ADMIN_USERNAME=drill-admin -e KC_BOOTSTRAP_ADMIN_PASSWORD="$PG_PASSWORD" \
  "$KEYCLOAK_IMAGE" start-dev >/dev/null
kc() { docker exec "$KC" /opt/keycloak/bin/kcadm.sh "$@"; }
for _ in $(seq 1 90); do
  kc config credentials --server http://127.0.0.1:8080 --realm master \
    --user drill-admin --password "$PG_PASSWORD" >/dev/null 2>&1 && break
  sleep 2
done
kc create realms -s realm=kurvenfunk -s enabled=true >/dev/null
for i in 1 2 3; do
  kc create users -r kurvenfunk -s "username=drill-fan-$i" -s "email=drill-fan-$i@example.org" -s enabled=true >/dev/null
done
docker stop "$KC" >/dev/null

echo "=== Backup with infrastructure/scripts/backup/postgres.sh ==="
POSTGRES_BACKUP_CONTAINER="$PG" POSTGRES_BACKUP_ROOT="$WORK/backups" \
  bash infrastructure/scripts/backup/postgres.sh staging
BACKUP_DIR="$(find "$WORK/backups" -mindepth 1 -maxdepth 1 -type d ! -name '*.tmp' | sort | tail -1)"

echo "=== Expected row counts (source) ==="
: >"$WORK/expected.txt"
for table in User Club Competition Match Standing Article Comment Reaction Thread Post ModerationReport ModerationCard Sanction Notification Media AuditLog ImportJob; do
  exists="$(docker exec "$PG" psql -U kurvenfunk -d kurvenfunk -XAtqc "SELECT to_regclass('public.\"$table\"') IS NOT NULL")"
  [[ "$exists" == t ]] || continue
  printf '%s=%s\n' "$table" "$(docker exec "$PG" psql -U kurvenfunk -d kurvenfunk -XAtqc "SELECT count(*) FROM \"$table\"")" >>"$WORK/expected.txt"
done

echo
args=("$BACKUP_DIR" --keycloak-image "$KEYCLOAK_IMAGE" --expect "$WORK/expected.txt")
[[ -n "${API_IMAGE:-}" ]] && args+=(--api-image "$API_IMAGE")
bash infrastructure/scripts/backup/restore-drill.sh "${args[@]}"
