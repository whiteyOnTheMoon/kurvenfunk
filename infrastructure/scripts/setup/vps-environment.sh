#!/usr/bin/env bash
# Prepares ONE Kurvenfunk environment on a fresh VPS. Everything stays in one folder:
#
#   ~/www/kurvenfunk/
#   ├── dev/  staging/  prod/      one Git checkout per environment (+ its .env file)
#   └── data/dev|staging|prod/     persistent data, backups, release state
#
# Usage, from the checkout of the environment:
#   cd ~/www/kurvenfunk/dev && bash infrastructure/scripts/setup/vps-environment.sh dev
#
# Creates the data folders (0750) and, only if missing, the private .env.<env> file (0600)
# from .env.example with the public URLs of the environment, random secrets
# (prod-env.mjs generate) and the Cloudflare tunnel token (hidden input).
# Never prints a secret, never overwrites an existing .env file, starts no container.
set -Eeuo pipefail
umask 077

stop() { echo "STOP: $*" >&2; exit 1; }
[[ $# -eq 1 ]] || stop "usage: $0 <dev|staging|prod>"
ENVIRONMENT="$1"

case "$ENVIRONMENT" in
  dev)
    BRANCH=develop APP_ENV=development
    WEB=https://dev.kurvenfunk.at API=https://api-dev.kurvenfunk.at AUTH=https://auth-dev.kurvenfunk.at ;;
  staging)
    BRANCH=main APP_ENV=staging
    WEB=https://staging.kurvenfunk.at API=https://api-staging.kurvenfunk.at AUTH=https://auth-staging.kurvenfunk.at ;;
  prod)
    BRANCH=main APP_ENV=production
    WEB=https://kurvenfunk.at API=https://api.kurvenfunk.at AUTH=https://auth.kurvenfunk.at ;;
  *) stop "environment must be dev, staging or prod" ;;
esac

ROOT="$HOME/www/kurvenfunk"
CHECKOUT="$ROOT/$ENVIRONMENT"
DATA="$ROOT/data/$ENVIRONMENT"
ENV_FILE=".env.$ENVIRONMENT"

[[ "$(id -u)" != 0 ]] || stop "run as your normal user (e.g. ap), not root"
[[ -d "$CHECKOUT/.git" ]] || stop "clone first: git clone -b $BRANCH https://github.com/whiteyOnTheMoon/kurvenfunk.git $CHECKOUT"
[[ "$(pwd -P)" == "$(cd "$CHECKOUT" && pwd -P)" ]] || stop "run inside $CHECKOUT"
case "$(git remote get-url origin)" in
  https://github.com/whiteyOnTheMoon/kurvenfunk|https://github.com/whiteyOnTheMoon/kurvenfunk.git) ;;
  *) stop "unexpected Git remote" ;;
esac
current="$(git branch --show-current)"
if [[ "$ENVIRONMENT" == prod ]]; then
  [[ -z "$current" || "$current" == main ]] || stop "prod checkout must be main (or a detached release commit)"
else
  [[ "$current" == "$BRANCH" ]] || stop "expected branch $BRANCH, currently on '${current:-detached}'"
fi
command -v docker >/dev/null || stop "Docker missing"
docker info >/dev/null 2>&1 || stop "no Docker access (docker group, then log in again)"
git check-ignore -q "$ENV_FILE" || stop "$ENV_FILE is not Git-ignored"

# --- 1. Data folders inside ~/www/kurvenfunk/data ------------------------------
mkdir -p "$DATA"/{postgres,redis,meilisearch,minio,mailpit,backups,logs}
chmod 750 "$ROOT" "$ROOT/data" "$DATA"
echo "OK: data folder $DATA"

# --- 2. Private environment file (created once, never overwritten) -------------
set_kv() {
  KEY="$1" VAL="$2" awk 'BEGIN { k = ENVIRON["KEY"]; v = ENVIRON["VAL"]; done = 0 }
    $0 ~ "^" k "=" { print k "=" v; done = 1; next } { print }
    END { if (!done) print k "=" v }' "$ENV_FILE" > "$ENV_FILE.tmp"
  chmod 600 "$ENV_FILE.tmp"
  mv "$ENV_FILE.tmp" "$ENV_FILE"
}
run_node() {
  if command -v node >/dev/null; then
    node "$@"
  else
    docker run --rm --network none --user "$(id -u):$(id -g)" \
      -v "$CHECKOUT:/w" -w /w node:22-alpine node "$@"
  fi
}

if [[ -e "$ENV_FILE" ]]; then
  echo "OK: existing $ENV_FILE kept (nothing changed)."
else
  [[ -t 0 ]] || stop "interactive terminal required for the tunnel token"
  cp .env.example "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  set_kv APP_ENV "$APP_ENV"
  set_kv NODE_ENV production
  set_kv WEB_URL "$WEB"
  set_kv API_URL "$API"
  set_kv AUTH_URL "$AUTH"
  set_kv KEYCLOAK_ISSUER "$AUTH/realms/kurvenfunk"
  set_kv KEYCLOAK_JWKS_URL "$AUTH/realms/kurvenfunk/protocol/openid-connect/certs"
  set_kv KEYCLOAK_ADMIN kf-admin
  set_kv KEYCLOAK_CONFIG_ADMIN_USERNAME kf-config-admin
  if [[ "$ENVIRONMENT" != prod ]]; then
    # DEV/STAGING use the local MinIO; PROD uses Cloudflare R2 (keys entered by hand).
    minio_secret="$(openssl rand -hex 32 2>/dev/null || head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
    set_kv MINIO_ROOT_PASSWORD "$minio_secret"
    set_kv STORAGE_ACCESS_KEY kurvenfunk
    set_kv STORAGE_SECRET_KEY "$minio_secret"
    unset minio_secret
  fi
  run_node infrastructure/scripts/prod/prod-env.mjs generate "$ENV_FILE" >/dev/null
  rm -f "$ENV_FILE".bak-*
  printf '%s' "Paste the token of the Cloudflare tunnel 'kurvenfunk-$ENVIRONMENT' (input hidden): "
  IFS= read -r -s token
  printf '\n'
  [[ -n "$token" && ! "$token" =~ [[:space:]] ]] || { unset token; stop "token empty or contains spaces ($ENV_FILE kept, token still missing)"; }
  set_kv CLOUDFLARE_TUNNEL_TOKEN "$token"
  unset token
  echo "OK: $ENV_FILE created (0600, values not printed)."
fi
[[ "$(stat -c %a "$ENV_FILE")" == 600 ]] || stop "$ENV_FILE must have mode 600"

# --- 3. What is still missing (key names only) ----------------------------------
echo
echo "=== Still to enter by hand in $ENV_FILE (external services) ==="
if [[ "$ENVIRONMENT" == dev ]]; then
  grep -E '^(NEWS_OTS_API_KEY|MAIL_[A-Z0-9_]+|MONITOR_[A-Z_]+|LEGAL_[A-Z_]+)=(change-me)?$' "$ENV_FILE" | cut -d= -f1 || true
else
  profile=production; [[ "$ENVIRONMENT" == staging ]] && profile=staging
  run_node infrastructure/scripts/prod/prod-env.mjs check "$ENV_FILE" --profile "$profile" || true
fi
echo
echo "DONE: $ENVIRONMENT prepared. Next: see docs/operations/vps-setup.md"
