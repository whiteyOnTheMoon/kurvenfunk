#!/usr/bin/env bash
# Phase 23.228: dedicated read-only Keycloak client for notification e-mail.
#
# The worker looks up a recipient's VERIFIED e-mail address in Keycloak at
# send time; Kurvenfunk stores no e-mail addresses itself. This client gets
# exactly realm-management/view-users and nothing else.
#
# Idempotent: creates or verifies the client, grants the single role and
# writes KEYCLOAK_MAILER_* into the private .env.<target> (0600). The secret
# is never printed. Usage (from the deployed checkout):
#   bash infrastructure/scripts/keycloak/configure-notification-mailer.sh dev|staging|prod
set -Eeuo pipefail
set +x
umask 077

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$ROOT_DIR"

case "${1:-}" in
  dev) ENV_FILE=.env.dev; OVERLAY=compose.dev.yml; PROJECT=kurvenfunk-dev ;;
  staging) ENV_FILE=.env.staging; OVERLAY=compose.staging.yml; PROJECT=kurvenfunk-staging ;;
  prod) ENV_FILE=.env.prod; OVERLAY=compose.prod.yml; PROJECT=kurvenfunk-prod ;;
  *) echo "MAILER_ENVIRONMENT_INVALID (use dev|staging|prod)" >&2; exit 1 ;;
esac

if [[ ! -f "$ENV_FILE" || -L "$ENV_FILE" ]]; then
  echo "MAILER_ENV_FILE_MISSING_OR_SYMLINK" >&2
  exit 1
fi
if [[ "$(stat -c %a "$ENV_FILE")" != 600 ]]; then
  echo "MAILER_ENV_FILE_MUST_BE_0600" >&2
  exit 1
fi

REALM=kurvenfunk
CLIENT_NAME=kurvenfunk-notification-mailer
compose=(docker compose -p "$PROJECT" --env-file "$ENV_FILE" -f compose.yml -f "$OVERLAY")

echo "=== Keycloak notification-mailer client (${1}) ==="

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
  echo "MAILER_CONFIG_ADMIN_UNAVAILABLE" >&2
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
  echo "MAILER_KEYCLOAK_AUTH_FAILED" >&2
  exit 1
fi
unset CONFIG_ADMIN
kc=("${compose[@]}" exec -T keycloak /opt/keycloak/bin/kcadm.sh)

CLIENT_UUID="$(
  "${kc[@]}" get clients -r "$REALM" -q "clientId=$CLIENT_NAME" </dev/null |
    python3 -c '
import json, sys
matches = json.load(sys.stdin)
if len(matches) > 1:
    raise SystemExit("Ambiguous Keycloak clientId")
print(matches[0]["id"] if matches else "")
'
)"
if [[ -z "$CLIENT_UUID" ]]; then
  echo "Creating dedicated confidential service-account client..."
  CLIENT_UUID="$(
    "${kc[@]}" create clients -r "$REALM" \
      -s "clientId=$CLIENT_NAME" \
      -s enabled=true \
      -s publicClient=false \
      -s serviceAccountsEnabled=true \
      -s standardFlowEnabled=false \
      -s implicitFlowEnabled=false \
      -s directAccessGrantsEnabled=false \
      -s clientAuthenticatorType=client-secret \
      -i </dev/null
  )"
else
  "${kc[@]}" get "clients/$CLIENT_UUID" -r "$REALM" </dev/null |
    python3 -c '
import json, sys
c = json.load(sys.stdin)
if not c.get("enabled") or c.get("publicClient") or not c.get("serviceAccountsEnabled"):
    raise SystemExit("Existing client is not an enabled confidential service-account client")
if c.get("standardFlowEnabled") or c.get("directAccessGrantsEnabled") or c.get("implicitFlowEnabled"):
    raise SystemExit("Existing client allows interactive flows")
'
fi

SERVICE_USER="$(
  "${kc[@]}" get "clients/$CLIENT_UUID/service-account-user" -r "$REALM" </dev/null |
    python3 -c 'import json,sys; print(json.load(sys.stdin)["username"])'
)"
HAS_ROLE="$(
  "${kc[@]}" get-roles -r "$REALM" --uusername "$SERVICE_USER" --cclientid realm-management \
    </dev/null |
    python3 -c '
import json, sys
roles = {r["name"] for r in json.load(sys.stdin)}
if roles - {"view-users"}:
    raise SystemExit("Service account has unexpected realm-management roles")
print("yes" if "view-users" in roles else "no")
'
)"
if [[ "$HAS_ROLE" == no ]]; then
  echo "Granting only realm-management/view-users..."
  "${kc[@]}" add-roles -r "$REALM" --uusername "$SERVICE_USER" \
    --cclientid realm-management --rolename view-users </dev/null >/dev/null
fi

SECRET="$(
  "${kc[@]}" get "clients/$CLIENT_UUID/client-secret" -r "$REALM" </dev/null |
    python3 -c '
import json, sys
secret = json.load(sys.stdin).get("value")
if not isinstance(secret, str) or not secret or "\n" in secret or "\r" in secret:
    raise SystemExit("Client secret is missing or invalid")
print(secret)
'
)"

KEYCLOAK_MAILER_SECRET="$SECRET" python3 - "$ENV_FILE" <<'PY'
import os
import sys
import tempfile
from pathlib import Path

path = Path(sys.argv[1])
lines = path.read_text().splitlines()
values = {
    "KEYCLOAK_MAILER_REALM": "kurvenfunk",
    "KEYCLOAK_MAILER_CLIENT_ID": "kurvenfunk-notification-mailer",
    "KEYCLOAK_MAILER_CLIENT_SECRET": os.environ["KEYCLOAK_MAILER_SECRET"],
}
seen = set()
updated = []
for line in lines:
    key = line.split("=", 1)[0].strip() if "=" in line and not line.lstrip().startswith("#") else None
    if key in values:
        if key in seen:
            raise SystemExit(f"Duplicate environment key: {key}")
        seen.add(key)
        updated.append(f"{key}={values[key]}")
    else:
        updated.append(line)
missing = [f"{key}={value}" for key, value in values.items() if key not in seen]
if missing:
    updated.extend(["", "# Phase 23.228 notification e-mail lookup (view-users only)", *missing])
payload = ("\n".join(updated).rstrip() + "\n").encode()
with tempfile.NamedTemporaryFile(prefix=path.name + ".", dir=str(path.parent), delete=False) as tmp:
    tmp.write(payload)
    tmp.flush()
    os.fsync(tmp.fileno())
    temp_path = Path(tmp.name)
os.chmod(temp_path, 0o600)
os.replace(temp_path, path)
PY
unset SECRET

echo "NOTIFICATION_MAILER_CLIENT: READY (view-users only, secret stored privately in $ENV_FILE)"
