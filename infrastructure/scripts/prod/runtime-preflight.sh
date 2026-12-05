#!/usr/bin/env bash
# Phase 31.289–293: read-only go-live check of a running STAGING/PROD stack on
# the VPS. Prints PASS/FAIL per check and never a secret value. Changes
# nothing (the storage check only lists one object key).
#
#   bash infrastructure/scripts/prod/runtime-preflight.sh prod|staging
#
# Exit code 1 if any check fails. See docs/operations/production-readiness.md.
set -Eeuo pipefail
set +x
umask 077

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$ROOT_DIR"

case "${1:-}" in
  staging) ENV_FILE=.env.staging; OVERLAY=compose.staging.yml; PROJECT=kurvenfunk-staging ;;
  prod) ENV_FILE=.env.prod; OVERLAY=compose.prod.yml; PROJECT=kurvenfunk-prod ;;
  *) echo "PREFLIGHT_ENVIRONMENT_INVALID (use staging|prod)" >&2; exit 1 ;;
esac
if [[ ! -f "$ENV_FILE" || -L "$ENV_FILE" ]]; then
  echo "PREFLIGHT_ENV_FILE_MISSING_OR_SYMLINK" >&2
  exit 1
fi

compose=(docker compose -p "$PROJECT" --env-file "$ENV_FILE" -f compose.yml -f "$OVERLAY")
FAILED=0
pass() { printf 'PASS  %s\n' "$1"; }
fail() { printf 'FAIL  %s\n' "$1"; FAILED=$((FAILED + 1)); }
warn() { printf 'WARN  %s\n' "$1"; }
check() { # check "<label>" <command...>: PASS when the command succeeds
  local label="$1"; shift
  if "$@" >/dev/null 2>&1; then pass "$label"; else fail "$label"; fi
}

# Non-secret values only (URLs, names).
env_value() {
  python3 - "$ENV_FILE" "$1" <<'PY'
import sys
from pathlib import Path
key = sys.argv[2]
value = ''
for raw in Path(sys.argv[1]).read_text().splitlines():
    line = raw.strip()
    if line.startswith('export '):
        line = line[7:]
    if line.startswith(key + '='):
        value = line.split('=', 1)[1].strip().strip('"').strip("'")
print(value)
PY
}
WEB_URL="$(env_value WEB_URL)"
API_URL="$(env_value API_URL)"
AUTH_URL="$(env_value AUTH_URL)"
REALM=kurvenfunk

echo "=== Containers ($PROJECT) ==="
for service in postgres redis keycloak meilisearch api web worker monitor cloudflared; do
  id="$("${compose[@]}" ps -q "$service" 2>/dev/null || true)"
  if [[ -z "$id" ]]; then fail "$service: not running"; continue; fi
  state="$(docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}} {{.RestartCount}}' "$id")"
  read -r status health restarts <<<"$state"
  if [[ "$status" == running && ( "$health" == healthy || "$health" == none ) ]]; then
    pass "$service: $status/$health"
  else
    fail "$service: $status/$health"
  fi
  [[ "$restarts" -gt 0 ]] && warn "$service: restarted $restarts times"
done

echo "=== 290 PostgreSQL ==="
psql_value() {
  "${compose[@]}" exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -XAtqc "$1"' _ "$1"
}
[[ "$(psql_value 'SHOW password_encryption')" == scram-sha-256 ]] \
  && pass 'password_encryption = scram-sha-256' || fail 'password_encryption is not scram-sha-256'
[[ "$(psql_value 'SHOW shared_preload_libraries')" == *pg_stat_statements* ]] \
  && pass 'pg_stat_statements loaded' || fail 'pg_stat_statements not loaded'
[[ "$(psql_value 'SHOW log_parameter_max_length')" == 0 ]] \
  && pass 'slow-query log without parameter values' || fail 'log_parameter_max_length is not 0'
trust="$(psql_value "SELECT count(*) FROM pg_hba_file_rules WHERE type LIKE 'host%' AND auth_method = 'trust'")"
[[ "$trust" == 0 ]] && pass 'no trust authentication over TCP' || fail "pg_hba: $trust TCP rules with trust"
failed_migrations="$(psql_value "SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL")"
[[ "$failed_migrations" == 0 ]] && pass 'all migrations finished' || fail "$failed_migrations unfinished migrations"
keycloak_db="$(psql_value "SELECT count(*) FROM pg_database WHERE datname = '$(env_value KEYCLOAK_DB_NAME)'")"
[[ "$keycloak_db" == 1 ]] && pass 'Keycloak database present' || fail 'Keycloak database missing'
pass "PostgreSQL $(psql_value 'SHOW server_version'), max_connections $(psql_value 'SHOW max_connections'), shared_buffers $(psql_value 'SHOW shared_buffers')"

echo "=== 303 Testdaten ==="
audit_output="$(bash infrastructure/scripts/verify/test-data-audit.sh "${compose[@]}" exec -T postgres \
  sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -XAtq' 2>&1)" && audit_status=0 || audit_status=$?
if [[ "$audit_status" -eq 0 ]]; then
  pass 'no test data (seeds, perf volume, fake providers, synthetic accounts)'
else
  grep -E 'FOUND|incomplete' <<<"$audit_output" | sed 's/^ */      /' || true
  if [[ "$1" == prod ]]; then fail 'test data in PROD'; else warn 'test data in STAGING'; fi
fi

echo "=== 291 Redis ==="
redis_config() {
  "${compose[@]}" exec -T redis sh -c 'REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli --no-auth-warning CONFIG GET "$1" | tail -1' _ "$1"
}
noauth="$("${compose[@]}" exec -T redis redis-cli PING 2>&1 || true)"
[[ "$noauth" == *NOAUTH* ]] && pass 'password required' || fail 'Redis answers without password'
[[ "$(redis_config appendonly)" == yes ]] && pass 'AOF persistence on' || fail 'appendonly is not yes'
[[ "$(redis_config maxmemory-policy)" == noeviction ]] \
  && pass 'maxmemory-policy noeviction (BullMQ needs it)' || fail 'maxmemory-policy is not noeviction'
[[ "$(redis_config maxmemory)" != 0 ]] && pass 'maxmemory limited' || fail 'maxmemory unlimited'

echo "=== 292 Meilisearch ==="
meili() { "${compose[@]}" exec -T meilisearch sh -c "$1"; }
check 'health' meili 'wget -q -O /dev/null http://127.0.0.1:7700/health'
code="$(meili 'wget -S -O /dev/null http://127.0.0.1:7700/indexes 2>&1 | grep -o "HTTP/[0-9.]* [0-9]*" | tail -1' || true)"
[[ "$code" == *401 ]] && pass 'requests without key are refused (production mode)' || fail "GET /indexes without key: ${code:-no answer}"
env_mode="$("${compose[@]}" exec -T meilisearch sh -c 'printf %s "${MEILI_ENV:-development}"')"
[[ "$env_mode" == production ]] && pass 'MEILI_ENV=production' || fail "MEILI_ENV=$env_mode"

echo "=== 289 Keycloak ==="
read -r -d '' KEYCLOAK_REALM_CHECK <<'PY' || true
import json, sys
master = json.loads(sys.argv[1])
realm = json.loads(sys.argv[2])
smtp = realm.get('smtpServer') or {}
policy = realm.get('passwordPolicy') or ''
checks = [
    ('realm sslRequired external/all', realm.get('sslRequired') in ('external', 'all')),
    ('master sslRequired external/all', master.get('sslRequired') in ('external', 'all')),
    ('email verification required', realm.get('verifyEmail') is True),
    ('brute-force protection on', realm.get('bruteForceProtected') is True),
    ('password reset allowed', realm.get('resetPasswordAllowed') is True),
    ('duplicate e-mails forbidden', realm.get('duplicateEmailsAllowed') is False),
    ('password policy has length >= 10', any(p.startswith('length(') and int(p[7:-1]) >= 10 for p in policy.split(' and ') if p.startswith('length('))),
    ('SMTP configured', bool(smtp.get('host')) and bool(smtp.get('from'))),
    ('access token <= 15 min', int(realm.get('accessTokenLifespan') or 300) <= 900),
    ('login events stored', realm.get('eventsEnabled') is True),
]
failed = 0
for label, ok in checks:
    print(('PASS  ' if ok else 'FAIL  ') + label)
    failed += 0 if ok else 1
sys.exit(1 if failed else 0)
PY
mapfile -t CONFIG_ADMIN < <(
  python3 - "$ENV_FILE" <<'PY'
import sys
from pathlib import Path
values = {}
for raw in Path(sys.argv[1]).read_text().splitlines():
    line = raw.strip()
    if '=' in line and not line.startswith('#'):
        key, value = line.split('=', 1)
        values[key.strip()] = value.strip().strip('"').strip("'")
print(values.get('KEYCLOAK_CONFIG_ADMIN_USERNAME', ''))
print(values.get('KEYCLOAK_CONFIG_ADMIN_PASSWORD', ''))
PY
)
if "${compose[@]}" exec -T \
  -e "KEYCLOAK_CONFIG_ADMIN_USERNAME=${CONFIG_ADMIN[0]:-}" \
  -e "KEYCLOAK_CONFIG_ADMIN_PASSWORD=${CONFIG_ADMIN[1]:-}" \
  keycloak sh -lc '/opt/keycloak/bin/kcadm.sh config credentials --server http://127.0.0.1:8080 --realm master --user "$KEYCLOAK_CONFIG_ADMIN_USERNAME" --password "$KEYCLOAK_CONFIG_ADMIN_PASSWORD"' >/dev/null 2>&1; then
  unset CONFIG_ADMIN
  realm_json="$("${compose[@]}" exec -T keycloak /opt/keycloak/bin/kcadm.sh get "realms/$REALM")"
  master_ssl="$("${compose[@]}" exec -T keycloak /opt/keycloak/bin/kcadm.sh get realms/master --fields sslRequired)"
  if ! python3 -c "$KEYCLOAK_REALM_CHECK" "$master_ssl" "$realm_json"; then
    FAILED=$((FAILED + 1))
  fi
  # 303: test identities (QA accounts use @example.test and kf-p17-/kf-p19-). Counts only.
  test_accounts=0
  # Keycloak searches by prefix; '*' makes it a substring search. A user can match twice.
  for term in '*@example.test' '*@example.com' '*@example.org' 'kf-p17-*' 'kf-p19-*'; do
    n="$("${compose[@]}" exec -T keycloak /opt/keycloak/bin/kcadm.sh get users -r "$REALM" \
      -q "search=$term" -q max=1000 --fields id 2>/dev/null | grep -c '"id"' || true)"
    test_accounts=$((test_accounts + ${n:-0}))
  done
  if [[ "$test_accounts" -eq 0 ]]; then
    pass 'no test accounts in Keycloak'
  elif [[ "$1" == prod ]]; then
    fail "$test_accounts test-account hits in Keycloak (@example.*, kf-p17-, kf-p19-)"
  else
    warn "$test_accounts test-account hits in Keycloak"
  fi
else
  unset CONFIG_ADMIN
  fail 'kcadm login with KEYCLOAK_CONFIG_ADMIN_* failed'
fi

echo "=== 293 Object storage (R2) ==="
if "${compose[@]}" exec -T api node -e '
  const { S3Client, HeadBucketCommand, ListObjectsV2Command } = require("@aws-sdk/client-s3");
  const client = new S3Client({
    endpoint: process.env.STORAGE_ENDPOINT,
    region: process.env.STORAGE_REGION || "auto",
    forcePathStyle: process.env.STORAGE_FORCE_PATH_STYLE !== "false",
    credentials: { accessKeyId: process.env.STORAGE_ACCESS_KEY, secretAccessKey: process.env.STORAGE_SECRET_KEY },
  });
  (async () => {
    await client.send(new HeadBucketCommand({ Bucket: process.env.STORAGE_BUCKET }));
    await client.send(new ListObjectsV2Command({ Bucket: process.env.STORAGE_BUCKET, MaxKeys: 1 }));
    if (!process.env.STORAGE_ENDPOINT.startsWith("https://")) throw new Error("not https");
  })().then(() => process.exit(0), () => process.exit(1));
' >/dev/null 2>&1; then
  pass 'bucket reachable over https with the API credentials'
else
  fail 'bucket not reachable (endpoint, credentials or https)'
fi

echo "=== Public endpoints ==="
check "web $WEB_URL" curl -fsS -o /dev/null --max-time 15 "$WEB_URL/"
check 'api /health/ready' curl -fsS -o /dev/null --max-time 15 "$API_URL/api/v1/health/ready"
check 'keycloak discovery' curl -fsS -o /dev/null --max-time 15 "$AUTH_URL/realms/$REALM/.well-known/openid-configuration"
headers="$(curl -fsSI --max-time 15 "$WEB_URL/" | tr 'A-Z' 'a-z' || true)"
for header in strict-transport-security content-security-policy x-content-type-options referrer-policy; do
  [[ "$headers" == *"$header:"* ]] && pass "header $header" || fail "header $header missing"
done
robots="$(curl -fsS --max-time 15 "$WEB_URL/robots.txt" || true)"
if [[ "$1" == prod ]]; then
  [[ "$robots" == *Sitemap:* ]] && pass 'robots.txt allows indexing with sitemap' || fail 'robots.txt blocks PROD'
  demo_status="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 15 "$WEB_URL/design-system" || true)"
  [[ "$demo_status" == 404 ]] && pass 'demo page /design-system hidden' || fail "demo page /design-system answers $demo_status"
  legal="$(curl -fsS --max-time 15 "$WEB_URL/impressum" || true)"
  [[ -n "$legal" && "$legal" != *'Angabe fehlt'* ]] && pass 'Impressum complete' || fail 'Impressum missing operator details'
else
  [[ "$robots" == *'Disallow: /'* && "$robots" != *Sitemap:* ]] && pass 'robots.txt blocks STAGING' || fail 'STAGING is indexable'
fi
for url in "$WEB_URL" "$AUTH_URL"; do
  host="${url#https://}"; host="${host%%/*}"
  end="$(echo | openssl s_client -servername "$host" -connect "$host:443" 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2 || true)"
  if [[ -z "$end" ]]; then fail "TLS $host: no certificate"; continue; fi
  days=$(( ($(date -d "$end" +%s) - $(date +%s)) / 86400 ))
  [[ "$days" -ge 14 ]] && pass "TLS $host valid for $days days" || fail "TLS $host expires in $days days"
done

echo
if [[ "$FAILED" -eq 0 ]]; then
  echo "PREFLIGHT: PASS"
else
  echo "PREFLIGHT: FAIL ($FAILED checks)"
  exit 1
fi
