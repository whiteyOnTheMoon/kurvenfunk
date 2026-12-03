# DEV-Operationen (manueller Workflow)

DEV-Abnahmen, Audits und Wartungsaufgaben laufen über den Workflow
[`DEV operations`](../../.github/workflows/dev-operations.yml), **nicht mehr über
Marker in Commit-Messages**.

Früher startete `ci.yml` diese Jobs, sobald eine Commit-Message auf `develop`
einen Marker wie `[dev-full-app-reset]` enthielt. Bei Squash-Merges reichte dafür
der PR-Titel, d. h. ein Titel konnte Datenbank-Resets oder Branch-Löschungen
auslösen. Ältere Abnahmeprotokolle unter `docs/` nennen noch die alten Marker;
die Tabellen unten ordnen sie den neuen Operationen zu.

## Ausführen

1. GitHub → **Actions** → **DEV operations** → **Run workflow**.
2. Branch **`develop`** wählen (andere Branches werden ignoriert).
3. Unter `operation` die Operation wählen.
4. **Schreibende Operationen:** denselben Namen zusätzlich in `confirm` eintippen.
   Ohne exakte Bestätigung wird der Job übersprungen.

Die Skripte prüfen weiterhin, dass DEV exakt den Commit `github.sha` (aktueller
Stand von `develop`) ausführt. Vorher also den automatischen DEV-Deploy abwarten.

## Freigabe durch eine zweite Person

Schreibende Operationen laufen in der GitHub-Environment **`dev-operations`**.
Unter *Settings → Environments → dev-operations* können Pflicht-Reviewer
eingetragen werden; dann wartet jeder schreibende Lauf auf deren Freigabe.
Ohne Konfiguration legt GitHub die Environment beim ersten Lauf ohne Schutz an.

## Nur lesend (direkt ausführbar)

| Operation | alter Marker | Beschreibung |
|---|---|---|
| `dev-keycloak-delete-plan` | `[dev-keycloak-cleanup-plan]` | Read-only DEV Keycloak candidate enumeration with SQL/API parity |
| `dev-residual-reset-preflight` | `[dev-residual-plan]` | DEV-only external data reset preflight (strictly read-only) |
| `dev-residual-services-inventory` | `[dev-residual-inventory]` | Read-only DEV identity, objects, search, cache and mail inventory |
| `dev-storage-cache-deep-inventory` | `[dev-storage-deep-audit]` | Verify all DEV MinIO buckets and Redis key classes (read-only) |
| `phase0-21-dev-data-audit` | `[phase0-21-dev-readonly-audit]` | Phase 0-21 DEV cross-module synthetic-data inventory (read-only) |
| `phase20-181-dev-hmac` | `[phase20-181-dev-hmac]` | Task 181 DEV HMAC runtime verification (ephemeral keys only) |
| `phase20-182-free-dev-preflight` | `[phase20-182-free-preflight]` | Task 182 Cloudflare Free DEV gateway safety preflight |
| `phase20-187-dev-dashboard` | `[phase20-187-dev-dashboard]` | Task 187 DEV read-only moderation dashboard RBAC/privacy |
| `phase20-188-dev-history` | `[phase20-188-dev-history]` | Task 188 DEV read-only account history RBAC/privacy |
| `phase20-189-dev-appeals` | `[phase20-189-dev-appeals]` | Task 189 DEV read-only appeals identity and privacy |
| `phase20-190-dev-four-eyes` | `[phase20-190-dev-four-eyes]` | Task 190 DEV read-only four-eyes policy and permissions |
| `phase21-dev-seed-audit` | `[phase21-dev-seed-audit]` | Phase 21 DEV sport-data provenance audit (read-only) |

## Schreibend (Bestätigung + Environment `dev-operations`)

Daten-Resets, Bereinigungen, Branch-Löschungen, Cloudflare-/Keycloak-Änderungen
und Abnahmen, die synthetische Testdaten anlegen und wieder entfernen.

| Operation | alter Marker | Beschreibung |
|---|---|---|
| `apply-dev-keycloak-branding` | `[auth-dev-branding-apply]` | Apply branded DEV Keycloak login theme (safe rollback) |
| `dev-full-app-db-reset` | `[dev-full-app-reset]` | Reset DEV application database with verified private backups |
| `dev-keycloak-mailpit` | `[email-dev-mailpit]` | Configure DEV Keycloak email delivery to private Mailpit |
| `dev-residual-reset-apply` | `[dev-residual-reset]` | DEV-only complete residual data reset (private backups, explicit approval) |
| `phase0-21-dev-synthetic-cleanup` | `[phase0-21-dev-synthetic-cleanup]` | Phase 0-21 DEV guarded synthetic accounts, articles and comments cleanup |
| `phase20-178-dev-http` | `[phase20-178-dev-http]` | Task 178 real DEV Keycloak HTTP acceptance (synthetic users) |
| `phase20-179-dev-http` | `[phase20-179-dev-http]` | Task 179 real DEV LIMITED matrix acceptance (synthetic users) |
| `phase20-180-dev-http` | `[phase20-180-dev-http]` | Task 180 real DEV BANNED handling acceptance (synthetic users) |
| `phase20-182-cloudflare` | `[phase20-182-cf-finalize]` | Task 182 Cloudflare DEV auth WAF apply and readback |
| `phase20-182-dev-api-activate` | `[phase20-182-api-activate]` | Task 182 activate DEV API write-IP quotas with rollback |
| `phase20-182-dev-api` | `[phase20-182-dev-api]` | Task 182 DEV API rate-limit smoke (synthetic Redis data) |
| `phase20-182-final-dev` | `[phase20-182-final-dev]` | Task 182 final bounded public DEV 429 acceptance |
| `phase20-182-free-dev-verify` | `[phase20-182-free-verify]` | Task 182 Cloudflare Free public and private DEV acceptance |
| `phase20-183-dev-smoke` | `[phase20-183-dev-smoke]` | Task 183 DEV synthetic runtime smoke (no active IP blocks) |
| `phase20-184-dev-smoke` | `[phase20-184-dev-smoke]` | Task 184 DEV synthetic manual IP ban and revoke (cleanup required) |
| `phase20-185-dev-smoke` | `[phase20-185-dev-smoke]` | Task 185 DEV synthetic RED-linked temporary IP protection (cleanup required) |
| `phase20-186-dev-session-revoke` | `[phase20-186-dev-session-revoke]` | Task 186 DEV real Keycloak PKCE session revocation & recovery (synthetic users) |
| `phase20-191-dev-worker` | `[phase20-191-dev-worker]` | Task 191 DEV synthetic live worker expiration and cleanup |
| `phase21-branch-cleanup` | `[phase21-branch-cleanup]` | Prune verified merged branches after authorized Phase 21 merge |
| `phase21-dev-seed-cleanup` | `[phase21-dev-seed-cleanup]` | Phase 21 DEV guarded seed cleanup (private backup, exact fingerprints) |
| `phase22-archive-branches` | `[phase22-archive-branches]` | Archive and prune 11 explicitly reviewed stale branches |
| `prune-merged-branches` | `[phase20-182-cleanup]` | Remove safely verifiable obsolete PR branches |
