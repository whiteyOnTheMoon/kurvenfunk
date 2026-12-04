#!/usr/bin/env bash
# Phase 24.233: search-only Meilisearch key for the API.
#
# Meilisearch derives a key from its uid and the master key
# (HMAC-SHA256(master, uid), hex). This script computes the value locally and
# stores MEILI_SEARCH_KEY in the private .env.<target> (0600). The worker
# (master key) creates the key in Meilisearch with exactly the `search` action
# on the public indexes. The API never receives the master key.
# Idempotent; no network access; the key is never printed. Usage:
#   bash infrastructure/scripts/meilisearch/configure-search-key.sh dev|staging|prod
set -Eeuo pipefail
set +x
umask 077

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$ROOT_DIR"

case "${1:-}" in
  dev) ENV_FILE=.env.dev ;;
  staging) ENV_FILE=.env.staging ;;
  prod) ENV_FILE=.env.prod ;;
  *) echo "SEARCH_KEY_ENVIRONMENT_INVALID (use dev|staging|prod)" >&2; exit 1 ;;
esac

if [[ ! -f "$ENV_FILE" || -L "$ENV_FILE" ]]; then
  echo "SEARCH_KEY_ENV_FILE_MISSING_OR_SYMLINK" >&2
  exit 1
fi
if [[ "$(stat -c %a "$ENV_FILE")" != 600 ]]; then
  echo "SEARCH_KEY_ENV_FILE_MUST_BE_0600" >&2
  exit 1
fi

python3 - "$ENV_FILE" <<'PY'
import hashlib
import hmac
import os
import sys
import tempfile
from pathlib import Path

# Must match SEARCH_API_KEY_UID in packages/types/src/search.ts.
KEY_UID = "5f1e3c3a-6b7d-4c56-9a2b-24a0c0de5ea5"

path = Path(sys.argv[1])
lines = path.read_text().splitlines()
master = None
for raw in lines:
    line = raw.strip()
    if line.startswith("MEILI_MASTER_KEY="):
        if master is not None:
            raise SystemExit("Duplicate environment key: MEILI_MASTER_KEY")
        master = line.split("=", 1)[1].strip().strip('"').strip("'")
if not master:
    raise SystemExit("SEARCH_KEY_MASTER_KEY_MISSING")

value = hmac.new(master.encode(), KEY_UID.encode(), hashlib.sha256).hexdigest()
seen = False
updated = []
for line in lines:
    key = line.split("=", 1)[0].strip() if "=" in line and not line.lstrip().startswith("#") else None
    if key == "MEILI_SEARCH_KEY":
        if seen:
            raise SystemExit("Duplicate environment key: MEILI_SEARCH_KEY")
        seen = True
        updated.append("MEILI_SEARCH_KEY=" + value)
    else:
        updated.append(line)
if not seen:
    updated.extend(["", "# Phase 24 search-only Meilisearch key (derived, API only)", "MEILI_SEARCH_KEY=" + value])
payload = ("\n".join(updated).rstrip() + "\n").encode()
with tempfile.NamedTemporaryFile(prefix=path.name + ".", dir=str(path.parent), delete=False) as tmp:
    tmp.write(payload)
    tmp.flush()
    os.fsync(tmp.fileno())
    temp_path = Path(tmp.name)
os.chmod(temp_path, 0o600)
os.replace(temp_path, path)
PY

echo "SEARCH_API_KEY: READY (search-only, stored privately in $ENV_FILE)"
