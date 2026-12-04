#!/usr/bin/env bash
# Phase 29.278: installs a systemd timer that runs scheduled.sh nightly at
# 03:15 (Europe/Vienna, randomized by up to 10 minutes). Run once per
# environment on the VPS from the repository checkout of that environment:
#   sudo infrastructure/scripts/backup/install-timer.sh production
set -Eeuo pipefail

usage() {
  echo "Usage: sudo $0 <staging|production>" >&2
  exit 1
}
[[ $# -eq 1 ]] || usage
ENVIRONMENT="$1"
[[ "$ENVIRONMENT" == staging || "$ENVIRONMENT" == production ]] || usage
[[ "$(id -u)" -eq 0 ]] || { echo "ERROR: run with sudo" >&2; exit 1; }

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
RUN_USER="${SUDO_USER:-root}"
UNIT="kurvenfunk-backup-${ENVIRONMENT}"

cat >"/etc/systemd/system/${UNIT}.service" <<UNIT
[Unit]
Description=Kurvenfunk ${ENVIRONMENT} backup (PostgreSQL, Keycloak, rotation)
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
User=${RUN_USER}
WorkingDirectory=${REPO_DIR}
ExecStart=${REPO_DIR}/infrastructure/scripts/backup/scheduled.sh ${ENVIRONMENT}
Nice=10
IOSchedulingClass=idle
UNIT

cat >"/etc/systemd/system/${UNIT}.timer" <<UNIT
[Unit]
Description=Nightly Kurvenfunk ${ENVIRONMENT} backup

[Timer]
OnCalendar=*-*-* 03:15:00 Europe/Vienna
RandomizedDelaySec=600
Persistent=true

[Install]
WantedBy=timers.target
UNIT

systemctl daemon-reload
systemctl enable --now "${UNIT}.timer"
systemctl list-timers "${UNIT}.timer" --no-pager
echo "Installed ${UNIT}.timer (runs as ${RUN_USER} from ${REPO_DIR})."
