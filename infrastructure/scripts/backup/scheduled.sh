#!/usr/bin/env bash
# Phase 29.278: nightly backup run for STAGING or PRODUCTION, started by the
# systemd timer from install-timer.sh. PostgreSQL and Keycloak backups, then
# rotation. Any failure exits non-zero (visible in `systemctl status`), and
# the monitor alerts when no fresh backup appears (MONITOR_BACKUP_DIRS).
set -Eeuo pipefail

usage() {
  echo "Usage: $0 <staging|production>" >&2
  exit 1
}
[[ $# -eq 1 ]] || usage
ENVIRONMENT="$1"
[[ "$ENVIRONMENT" == staging || "$ENVIRONMENT" == production ]] || usage

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
status=0

echo "=== $(date -Is) scheduled backup: $ENVIRONMENT ==="
"$SCRIPT_DIR/postgres.sh" "$ENVIRONMENT" || status=1
"$SCRIPT_DIR/keycloak.sh" "$ENVIRONMENT" || status=1

# Rotate only after a successful run, so a failing night never deletes the
# last good backups.
if [[ "$status" -eq 0 ]]; then
  BACKUP_KIND=postgres "$SCRIPT_DIR/rotation.sh" "$ENVIRONMENT" --apply || status=1
  BACKUP_KIND=keycloak "$SCRIPT_DIR/rotation.sh" "$ENVIRONMENT" --apply || status=1
fi

if [[ "$status" -ne 0 ]]; then
  echo "ERROR: scheduled backup for $ENVIRONMENT failed" >&2
fi
exit "$status"
