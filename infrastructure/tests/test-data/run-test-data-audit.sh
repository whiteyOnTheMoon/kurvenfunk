#!/usr/bin/env bash
# Phase 32.303: proves the test-data audit on a disposable PostgreSQL.
#  1. freshly migrated database                       -> PASS
#  2. plus real-looking data (UUID subject, real slugs) -> PASS (no false alarm)
#  3. plus the synthetic perf volume                  -> FAIL with the markers
# Usage from the repository root: bash infrastructure/tests/test-data/run-test-data-audit.sh
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$ROOT_DIR"
AUDIT=infrastructure/scripts/verify/test-data-audit.sh
PG="kf-testdata-pg-$(date +%s)-$$"
PASSWORD="td-$(openssl rand -hex 12)"
cleanup() { docker rm -f "$PG" >/dev/null 2>&1 || true; }
trap cleanup EXIT

docker run -d --name "$PG" -p 127.0.0.1::5432 -e POSTGRES_USER=td -e POSTGRES_DB=td \
  -e POSTGRES_PASSWORD="$PASSWORD" postgres:17-alpine >/dev/null
for _ in $(seq 1 60); do docker exec "$PG" pg_isready -U td -d td >/dev/null 2>&1 && break; sleep 1; done
sleep 2
PORT="$(docker port "$PG" 5432/tcp | head -1 | awk -F: '{print $NF}')"
DATABASE_URL="postgresql://td:${PASSWORD}@127.0.0.1:${PORT}/td" \
  pnpm --filter @kurvenfunk/database exec prisma migrate deploy >/dev/null
psql=(docker exec -i "$PG" psql -U td -d td -XAtq -v ON_ERROR_STOP=1)

echo "=== 1. empty database ==="
bash "$AUDIT" "${psql[@]}"

echo "=== 2. real-looking data ==="
"${psql[@]}" <<'SQL' >/dev/null
INSERT INTO "User" (id, "keycloakSubject", nickname, "updatedAt")
VALUES (gen_random_uuid(), '0b6f5b7e-2f4c-4c3e-9f55-0d7e1c2a9b10', 'Kurvenkönig', now()),
       (gen_random_uuid(), 'deleted:' || repeat('a', 64), NULL, now());
INSERT INTO "Club" (id, name, slug, "color1Hex", "color1Rgba", "updatedAt")
VALUES (gen_random_uuid(), 'SK Rapid Wien', 'sk-rapid-wien', '#00843D', 'rgba(0, 132, 61, 1)', now()),
       (gen_random_uuid(), 'FC Testerhof', 'fc-testerhof', '#FFFFFF', 'rgba(255, 255, 255, 1)', now());
INSERT INTO "Provider" (id, key, name, type, "updatedAt")
VALUES (gen_random_uuid(), 'ots', 'APA-OTS', 'NEWS', now());
INSERT INTO "Article" (id, title, slug, content, status, "updatedAt")
VALUES (gen_random_uuid(), 'Derby-Bericht', 'derby-bericht-test-im-regen', '{}', 'DRAFT', now());
SQL
bash "$AUDIT" "${psql[@]}"
[[ "$("${psql[@]}" -c 'SELECT count(*) FROM "Club"')" == 2 ]] || { echo "real-looking data missing" >&2; exit 1; }

echo "=== 3. synthetic perf volume and a fake provider ==="
"${psql[@]}" <infrastructure/tests/perf/seed-volume.sql >/dev/null
"${psql[@]}" <<'SQL' >/dev/null
WITH p AS (
  INSERT INTO "Provider" (id, key, name, type, "updatedAt")
  VALUES (gen_random_uuid(), 'fake-sports', 'Fake Sports', 'SPORTS', now()) RETURNING id
)
INSERT INTO "ImportJob" (id, "providerId", kind, trigger, "updatedAt")
SELECT gen_random_uuid(), id, 'SPORTS_CLUBS', 'MANUAL', now() FROM p;
SQL
set +e
output="$(bash "$AUDIT" "${psql[@]}" 2>&1)"
status=$?
set -e
echo "$output"
[[ "$status" -eq 1 ]] || { echo "expected the audit to fail on the perf volume" >&2; exit 1; }
for check in users_without_keycloak_identity articles_with_test_slug clubs_with_test_slug \
  competitions_with_test_slug forums_with_test_slug threads_with_test_slug fake_providers \
  fake_import_jobs; do
  grep -qE "FOUND ${check} +[1-9]" <<<"$output" || { echo "not detected: $check" >&2; exit 1; }
done
echo "TEST_DATA_AUDIT_SELFTEST: PASS"
