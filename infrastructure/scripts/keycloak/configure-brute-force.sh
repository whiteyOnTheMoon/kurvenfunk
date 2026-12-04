#!/usr/bin/env bash
# Phase 26.257: Keycloak brute-force detection for login, so password guessing
# is throttled at the identity provider. Temporary lockouts only, never a
# permanent one, so an attacker cannot lock a fan out for good.
#
# Idempotent realm update; no secrets are written or printed. Usage (from the
# deployed checkout):
#   bash infrastructure/scripts/keycloak/configure-brute-force.sh dev|staging|prod
set -Eeuo pipefail
set +x
umask 077

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$ROOT_DIR"

case "${1:-}" in
  dev) ENV_FILE=.env.dev; OVERLAY=compose.dev.yml; PROJECT=kurvenfunk-dev ;;
  staging) ENV_FILE=.env.staging; OVERLAY=compose.staging.yml; PROJECT=kurvenfunk-staging ;;
  prod) ENV_FILE=.env.prod; OVERLAY=compose.prod.yml; PROJECT=kurvenfunk-prod ;;
  *) echo "BRUTE_FORCE_ENVIRONMENT_INVALID (use dev|staging|prod)" >&2; exit 1 ;;
esac

if [[ ! -f "$ENV_FILE" || -L "$ENV_FILE" ]]; then
  echo "BRUTE_FORCE_ENV_FILE_MISSING_OR_SYMLINK" >&2
  exit 1
fi

REALM=kurvenfunk
compose=(docker compose -p "$PROJECT" --env-file "$ENV_FILE" -f compose.yml -f "$OVERLAY")

echo "=== Keycloak brute-force detection (${1}) ==="

mapfile -t CONFIG_ADMIN < <(
  python3 - "$ENV_FILE" <<'PYADMIN'
from pathlib import Path
import sys

values = {}
for raw in Path(sys.argv[1]).read_text().splitlines():
    line = raw.strip()
    if not line or line.startswith("#") or "=" not in line:
        continue
    key, value = line.split("=", 1)
    if key in ("KEYCLOAK_CONFIG_ADMIN_USERNAME", "KEYCLOAK_CONFIG_ADMIN_PASSWORD"):
        if key in values:
            raise SystemExit(f"Duplicate configuration variable: {key}")
        values[key] = value.strip().strip('"').strip("'")
for key in ("KEYCLOAK_CONFIG_ADMIN_USERNAME", "KEYCLOAK_CONFIG_ADMIN_PASSWORD"):
    if not values.get(key):
        raise SystemExit(f"Missing Keycloak configuration administrator: {key}")
    print(values[key])
PYADMIN
)
if [[ "${#CONFIG_ADMIN[@]}" -ne 2 ]]; then
  echo "BRUTE_FORCE_CONFIG_ADMIN_UNAVAILABLE" >&2
  exit 1
fi

if ! "${compose[@]}" exec -T \
  -e "KEYCLOAK_CONFIG_ADMIN_USERNAME=${CONFIG_ADMIN[0]}" \
  -e "KEYCLOAK_CONFIG_ADMIN_PASSWORD=${CONFIG_ADMIN[1]}" \
  keycloak sh -lc '
    /opt/keycloak/bin/kcadm.sh config credentials \
      --server http://127.0.0.1:8080 \
      --realm master \
      --user "$KEYCLOAK_CONFIG_ADMIN_USERNAME" \
      --password "$KEYCLOAK_CONFIG_ADMIN_PASSWORD"
  ' >/dev/null; then
  unset CONFIG_ADMIN
  echo "BRUTE_FORCE_KEYCLOAK_AUTH_FAILED" >&2
  exit 1
fi
unset CONFIG_ADMIN
kc=("${compose[@]}" exec -T keycloak /opt/keycloak/bin/kcadm.sh)

# 10 failures within 12 h lock the account for 1 min, growing by 1 min per
# further failure up to 15 min. Logins faster than 1 s apart count as a bot
# and wait 1 min. Successful login resets the counter.
"${kc[@]}" update "realms/$REALM" \
  -s bruteForceProtected=true \
  -s permanentLockout=false \
  -s maxTemporaryLockouts=0 \
  -s failureFactor=10 \
  -s waitIncrementSeconds=60 \
  -s maxFailureWaitSeconds=900 \
  -s maxDeltaTimeSeconds=43200 \
  -s quickLoginCheckMilliSeconds=1000 \
  -s minimumQuickLoginWaitSeconds=60 </dev/null

"${kc[@]}" get "realms/$REALM" --fields bruteForceProtected,permanentLockout,failureFactor \
  </dev/null | python3 -c '
import json, sys
r = json.load(sys.stdin)
if r.get("bruteForceProtected") is not True or r.get("permanentLockout") is not False:
    raise SystemExit("BRUTE_FORCE_NOT_ACTIVE")
print("Brute-force detection active (failureFactor=%s, temporary lockout only)." % r.get("failureFactor"))
'
