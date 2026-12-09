#!/usr/bin/env bash
# Phase 31.294: restore drill. Restores one PostgreSQL backup directory
# (postgres.sh: kurvenfunk.dump, keycloak.dump, globals.sql) into DISPOSABLE
# containers and proves it is usable:
#   1. both dumps restore without error, globals apply
#   2. all Prisma migrations of the backup are finished and known to this checkout
#   3. row counts of the main tables (optionally compared with --expect)
#   4. Keycloak boots on the restored database and serves the realm
#   5. optional: the API image answers /health/ready and lists articles
# Prints the duration of each step (restore time objective). Never touches a
# running STAGING/PROD container; everything is removed at the end.
#
#   bash infrastructure/scripts/backup/restore-drill.sh /home/ap/www/kurvenfunk/data/prod/backups/postgres/<timestamp> \
#     [--api-image kurvenfunk-prod-api] [--keycloak-image quay.io/keycloak/keycloak:26.6.3] \
#     [--expect counts.txt] [--write-counts counts.txt]
set -Eeuo pipefail
set +x
umask 077

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
BACKUP_DIR="${1:-}"
shift || true
API_IMAGE=""
KEYCLOAK_IMAGE="${KEYCLOAK_IMAGE:-quay.io/keycloak/keycloak:26.6.3}"
POSTGRES_IMAGE="${POSTGRES_IMAGE:-postgres:17-alpine}"
REDIS_IMAGE="${REDIS_IMAGE:-redis:7.4-alpine}"
EXPECT_FILE=""
WRITE_COUNTS=""
REALM="${KEYCLOAK_REALM:-kurvenfunk}"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --api-image) API_IMAGE="$2"; shift 2 ;;
    --keycloak-image) KEYCLOAK_IMAGE="$2"; shift 2 ;;
    --expect) EXPECT_FILE="$2"; shift 2 ;;
    --write-counts) WRITE_COUNTS="$2"; shift 2 ;;
    *) echo "RESTORE_DRILL_UNKNOWN_OPTION: $1" >&2; exit 2 ;;
  esac
done

if [[ -z "$BACKUP_DIR" || ! -d "$BACKUP_DIR" ]]; then
  echo "Usage: $0 <postgres-backup-dir> [--api-image IMAGE] [--keycloak-image IMAGE] [--expect FILE]" >&2
  exit 2
fi
for file in kurvenfunk.dump keycloak.dump globals.sql; do
  if [[ ! -s "$BACKUP_DIR/$file" ]]; then
    echo "RESTORE_DRILL_FILE_MISSING: $file" >&2
    exit 1
  fi
done

SUFFIX="drill-$(date +%s)-$$"
NET="kf-$SUFFIX"
PG="kf-$SUFFIX-pg"
KC="kf-$SUFFIX-kc"
REDIS="kf-$SUFFIX-redis"
API="kf-$SUFFIX-api"
PG_PASSWORD="$(openssl rand -hex 24)"
REDIS_PASSWORD="$(openssl rand -hex 24)"
FAILED=0
START_ALL=$(date +%s)

cleanup() {
  docker rm -f "$API" "$KC" "$REDIS" "$PG" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
}
trap cleanup EXIT

step_start() { STEP_NAME="$1"; STEP_START=$(date +%s); echo "=== $1 ==="; }
step_end() { echo "    ($(( $(date +%s) - STEP_START )) s)"; }
pass() { printf 'PASS  %s\n' "$1"; }
fail() { printf 'FAIL  %s\n' "$1"; FAILED=$((FAILED + 1)); }
psql_db() { docker exec -i "$PG" psql -U postgres -d "$1" -XAtq -v ON_ERROR_STOP=1 -c "$2"; }

echo "Backup:   $BACKUP_DIR"
[[ -f "$BACKUP_DIR/metadata.txt" ]] && grep -E '^(environment|created_at|postgres_image)=' "$BACKUP_DIR/metadata.txt" | sed 's/^/          /'
du -sh "$BACKUP_DIR" | awk '{print "Size:     " $1}'
echo

docker network create "$NET" >/dev/null

step_start 'Start disposable PostgreSQL'
docker run -d --name "$PG" --network "$NET" -e POSTGRES_PASSWORD="$PG_PASSWORD" "$POSTGRES_IMAGE" >/dev/null
for _ in $(seq 1 60); do
  docker exec "$PG" pg_isready -U postgres >/dev/null 2>&1 && break
  sleep 1
done
sleep 2
step_end

step_start 'Restore globals and databases'
# Role definitions without passwords; "already exists" for postgres is expected.
if docker exec -i "$PG" psql -U postgres -d postgres -Xq < "$BACKUP_DIR/globals.sql" > /dev/null 2> "/tmp/$SUFFIX-globals.log"; then
  pass 'globals.sql applied'
else
  fail 'globals.sql failed'
fi
if grep -v 'already exists' "/tmp/$SUFFIX-globals.log" | grep -q ERROR; then
  fail 'globals.sql reported errors'
fi
rm -f "/tmp/$SUFFIX-globals.log"
for db in kurvenfunk keycloak; do
  psql_db postgres "CREATE DATABASE $db" >/dev/null
  if docker exec -i "$PG" pg_restore -U postgres -d "$db" --no-owner --no-acl --exit-on-error < "$BACKUP_DIR/$db.dump"; then
    pass "$db.dump restored"
  else
    fail "$db.dump restore failed"
  fi
done
step_end

step_start 'Check application data'
unfinished="$(psql_db kurvenfunk 'SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL')"
[[ "$unfinished" == 0 ]] && pass 'all migrations finished' || fail "$unfinished unfinished migrations"
unknown=0
while IFS= read -r name; do
  [[ -z "$name" ]] && continue
  if [[ ! -d "$ROOT_DIR/packages/database/prisma/migrations/$name" ]]; then
    unknown=$((unknown + 1))
    echo "      unknown migration: $name"
  fi
done < <(psql_db kurvenfunk 'SELECT migration_name FROM _prisma_migrations WHERE rolled_back_at IS NULL ORDER BY 1')
[[ "$unknown" == 0 ]] && pass 'every migration exists in this checkout' || fail "$unknown migrations newer than this checkout"
applied="$(psql_db kurvenfunk 'SELECT count(*) FROM _prisma_migrations WHERE rolled_back_at IS NULL')"
available="$(find "$ROOT_DIR/packages/database/prisma/migrations" -mindepth 1 -maxdepth 1 -type d | wc -l)"
echo "      migrations: $applied applied, $available in checkout (newer ones run on deploy)"

COUNTS="$(mktemp)"
for table in User Club Competition Match Standing Article Comment Reaction Thread Post ModerationReport ModerationCard Sanction Notification Media AuditLog ImportJob; do
  exists="$(psql_db kurvenfunk "SELECT to_regclass('public.\"$table\"') IS NOT NULL")"
  [[ "$exists" == t ]] || continue
  printf '%s=%s\n' "$table" "$(psql_db kurvenfunk "SELECT count(*) FROM \"$table\"")" >> "$COUNTS"
done
sed 's/^/      /' "$COUNTS"
if [[ -n "$WRITE_COUNTS" ]]; then cp "$COUNTS" "$WRITE_COUNTS"; fi
if [[ -n "$EXPECT_FILE" ]]; then
  if diff -u "$EXPECT_FILE" "$COUNTS"; then pass 'row counts match the source'; else fail 'row counts differ from the source'; fi
fi
rm -f "$COUNTS"
kc_users="$(psql_db keycloak "SELECT count(*) FROM user_entity u JOIN realm r ON r.id = u.realm_id WHERE r.name = '$REALM'" 2>/dev/null || echo 0)"
[[ "$kc_users" =~ ^[0-9]+$ ]] && pass "Keycloak realm $REALM: $kc_users users" || fail "Keycloak realm $REALM missing"
step_end

step_start 'Boot Keycloak on the restored database'
docker run -d --name "$KC" --network "$NET" \
  -e KC_DB=postgres -e KC_DB_URL="jdbc:postgresql://$PG:5432/keycloak" \
  -e KC_DB_USERNAME=postgres -e KC_DB_PASSWORD="$PG_PASSWORD" \
  -e KC_HEALTH_ENABLED=true -e KC_HOSTNAME_STRICT=false \
  "$KEYCLOAK_IMAGE" start-dev >/dev/null
ok=false
for _ in $(seq 1 90); do
  if docker exec "$KC" bash -c "exec 3<>/dev/tcp/127.0.0.1/8080; printf 'GET /realms/$REALM/.well-known/openid-configuration HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n' >&3; head -1 <&3" 2>/dev/null | grep -q ' 200'; then
    ok=true
    break
  fi
  sleep 2
done
$ok && pass "Keycloak serves realm $REALM" || { fail 'Keycloak did not serve the realm'; docker logs --tail 30 "$KC" 2>&1 | sed 's/^/      /'; }
step_end

if [[ -n "$API_IMAGE" ]]; then
  step_start 'Boot the API on the restored database'
  docker run -d --name "$REDIS" --network "$NET" "$REDIS_IMAGE" redis-server --requirepass "$REDIS_PASSWORD" >/dev/null
  docker run -d --name "$API" --network "$NET" \
    -e NODE_ENV=production -e PORT=3000 \
    -e DATABASE_URL="postgresql://postgres:$PG_PASSWORD@$PG:5432/kurvenfunk" \
    -e REDIS_HOST="$REDIS" -e REDIS_PORT=6379 -e REDIS_PASSWORD="$REDIS_PASSWORD" \
    -e WEB_URL=https://restore-drill.invalid \
    -e KEYCLOAK_ISSUER="http://$KC:8080/realms/$REALM" \
    -e KEYCLOAK_JWKS_URL="http://$KC:8080/realms/$REALM/protocol/openid-connect/certs" \
    -e KEYCLOAK_AUDIENCE=kurvenfunk-api \
    -e STORAGE_ENDPOINT=http://storage.invalid -e STORAGE_BUCKET=drill \
    -e STORAGE_ACCESS_KEY=drill -e STORAGE_SECRET_KEY=drill \
    "$API_IMAGE" >/dev/null
  ready=false
  for _ in $(seq 1 60); do
    if docker exec "$API" wget -q -O /dev/null http://127.0.0.1:3000/api/v1/health/ready 2>/dev/null; then
      ready=true
      break
    fi
    sleep 2
  done
  $ready && pass 'API /health/ready' || { fail 'API not ready'; docker logs --tail 30 "$API" 2>&1 | sed 's/^/      /'; }
  if $ready; then
    if docker exec "$API" wget -q -O - 'http://127.0.0.1:3000/api/v1/articles?limit=1' 2>/dev/null | grep -q '"items"'; then
      pass 'API lists articles from the restored data'
    else
      fail 'API article list failed'
    fi
  fi
  step_end
fi

echo
echo "Total restore drill: $(( $(date +%s) - START_ALL )) s"
if [[ "$FAILED" -eq 0 ]]; then
  echo "RESTORE_DRILL: PASS"
else
  echo "RESTORE_DRILL: FAIL ($FAILED checks)"
  exit 1
fi
