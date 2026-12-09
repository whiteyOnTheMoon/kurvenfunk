#!/usr/bin/env bash
# Phase 32.303: read-only test-data audit of DEV (counts only, no personal data).
set -Eeuo pipefail
set +x
PROJECT_DIR="${PROJECT_DIR:-$HOME/www/kurvenfunk/dev}"
EXPECTED_COMMIT="${EXPECTED_COMMIT:?EXPECTED_COMMIT is required}"
cd "$PROJECT_DIR"
if [[ "$(git branch --show-current)" != develop || ! -f .env.dev ]]; then
  echo "ERROR: exact DEV develop checkout and .env.dev required"
  exit 1
fi
if [[ -n "$(git status --porcelain)" || "$(git rev-parse HEAD)" != "$EXPECTED_COMMIT" ]]; then
  echo "ERROR: unclean or unexpected DEV checkout"
  exit 1
fi
compose=(docker compose -p kurvenfunk-dev --env-file .env.dev -f compose.yml -f compose.dev.yml)
"${compose[@]}" config --quiet
echo "=== Phase 32.303 DEV test-data audit (read-only) ==="
bash infrastructure/scripts/verify/test-data-audit.sh "${compose[@]}" exec -T postgres \
  sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -XAtq'
