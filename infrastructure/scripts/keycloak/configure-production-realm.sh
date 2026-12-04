#!/usr/bin/env bash
# Phase 31.289: production settings of the Kurvenfunk and master realm that no
# other script sets: TLS requirement, password policy, login/admin events with
# a retention limit, token lifetime.
#
# Idempotent realm update; no secrets are written or printed. Usage (from the
# deployed checkout):
#   bash infrastructure/scripts/keycloak/configure-production-realm.sh dev|staging|prod
set -Eeuo pipefail
set +x
umask 077

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$ROOT_DIR"

case "${1:-}" in
  dev) ENV_FILE=.env.dev; OVERLAY=compose.dev.yml; PROJECT=kurvenfunk-dev ;;
  staging) ENV_FILE=.env.staging; OVERLAY=compose.staging.yml; PROJECT=kurvenfunk-staging ;;
  prod) ENV_FILE=.env.prod; OVERLAY=compose.prod.yml; PROJECT=kurvenfunk-prod ;;
  *) echo "REALM_SETTINGS_ENVIRONMENT_INVALID (use dev|staging|prod)" >&2; exit 1 ;;
esac

if [[ ! -f "$ENV_FILE" || -L "$ENV_FILE" ]]; then
  echo "REALM_SETTINGS_ENV_FILE_MISSING_OR_SYMLINK" >&2
  exit 1
fi

REALM=kurvenfunk
compose=(docker compose -p "$PROJECT" --env-file "$ENV_FILE" -f compose.yml -f "$OVERLAY")

echo "=== Keycloak production realm settings (${1}) ==="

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
  echo "REALM_SETTINGS_CONFIG_ADMIN_UNAVAILABLE" >&2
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
  echo "REALM_SETTINGS_KEYCLOAK_AUTH_FAILED" >&2
  exit 1
fi
unset CONFIG_ADMIN
kc=("${compose[@]}" exec -T keycloak /opt/keycloak/bin/kcadm.sh)

# Keycloak's own login pages are served over https behind Cloudflare; plain
# http is only accepted from private networks (container health checks).
for realm in "$REALM" master; do
  "${kc[@]}" update "realms/$realm" -s sslRequired=external </dev/null
done

# NIST-style policy: length over complexity rules; no reuse of the last 3.
"${kc[@]}" update "realms/$REALM" \
  -s 'passwordPolicy=length(10) and maxLength(128) and notUsername and notEmail and passwordHistory(3)' \
  -s accessTokenLifespan=300 \
  -s eventsEnabled=true \
  -s eventsExpiration=2592000 \
  -s 'enabledEventTypes=["LOGIN","LOGIN_ERROR","LOGOUT","REGISTER","REGISTER_ERROR","RESET_PASSWORD","RESET_PASSWORD_ERROR","UPDATE_PASSWORD","UPDATE_EMAIL","VERIFY_EMAIL","DELETE_ACCOUNT","REMOVE_TOTP","UPDATE_TOTP","CODE_TO_TOKEN_ERROR"]' \
  -s adminEventsEnabled=true \
  -s adminEventsDetailsEnabled=false </dev/null
# 30 days, like the IP hashes (docs/security/data-protection.md): events
# contain IP addresses.

"${kc[@]}" get "realms/$REALM" \
  --fields sslRequired,passwordPolicy,eventsEnabled,eventsExpiration,adminEventsEnabled,accessTokenLifespan \
  </dev/null | python3 -c '
import json, sys
r = json.load(sys.stdin)
ok = (
    r.get("sslRequired") == "external"
    and "length(10)" in (r.get("passwordPolicy") or "")
    and r.get("eventsEnabled") is True
    and r.get("eventsExpiration") == 2592000
    and r.get("accessTokenLifespan") == 300
)
if not ok:
    raise SystemExit("REALM_SETTINGS_NOT_APPLIED")
print("Realm settings applied (TLS external, password policy, events 30 days, token 5 min).")
'
