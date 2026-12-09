#!/usr/bin/env bash
# Runs ONLY on the very first start with an empty data folder (official postgres
# image, /docker-entrypoint-initdb.d). Creates the separate Keycloak role and database
# that compose.yml expects (KC_DB_URL). Existing databases are never touched.
set -Eeuo pipefail

if [[ -z "${KEYCLOAK_DB_NAME:-}" || -z "${KEYCLOAK_DB_USER:-}" || -z "${KEYCLOAK_DB_PASSWORD:-}" ]]; then
  echo "initdb: KEYCLOAK_DB_* not set, Keycloak database not created."
  exit 0
fi

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v kc_user="$KEYCLOAK_DB_USER" -v kc_pass="$KEYCLOAK_DB_PASSWORD" -v kc_db="$KEYCLOAK_DB_NAME" <<'SQL'
CREATE ROLE :"kc_user" LOGIN PASSWORD :'kc_pass';
CREATE DATABASE :"kc_db" OWNER :"kc_user";
SQL
echo "initdb: Keycloak role and database created (password not printed)."
