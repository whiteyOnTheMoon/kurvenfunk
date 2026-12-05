#!/usr/bin/env bash
# Phase 32.303: read-only test-data audit (see test-data-audit.sql).
#
# Usage: test-data-audit.sh <psql command that reads SQL from stdin>
#   test-data-audit.sh docker exec -i kf-pg psql -U perf -d perf -XAtq
#   test-data-audit.sh docker compose -f compose.yml -f compose.prod.yml \
#     exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -XAtq'
# Prints every check with its count and exits 1 when any count is not 0.
set -Eeuo pipefail

[[ $# -gt 0 ]] || { echo "usage: $0 <psql command>" >&2; exit 2; }
SQL="$(dirname "${BASH_SOURCE[0]}")/test-data-audit.sql"

output="$("$@" <"$SQL")"
found=0
checks=0
while IFS='|' read -r check count; do
  [[ -n "$check" ]] || continue
  checks=$((checks + 1))
  if [[ "$count" =~ ^[0-9]+$ && "$count" -eq 0 ]]; then
    printf '  ok    %-36s 0\n' "$check"
  else
    printf '  FOUND %-36s %s\n' "$check" "$count"
    found=1
  fi
done <<<"$output"

if [[ "$checks" -lt 13 ]]; then
  echo "TEST_DATA_AUDIT: incomplete output ($checks checks)" >&2
  exit 1
fi
if [[ "$found" -ne 0 ]]; then
  echo "TEST_DATA_AUDIT: test data found (see docs/operations/test-data.md)" >&2
  exit 1
fi
echo "TEST_DATA_AUDIT: PASS ($checks checks, no test data)"
