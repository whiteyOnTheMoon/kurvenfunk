# Phase 31.295 – Security Audit (Stand 2026-12-05)

Prüfung von `develop` vor dem Beta-Start. Grundlage sind die Phase-20- und Phase-26-Dokumente in diesem
Ordner, die Prod-Vorbereitung (`docs/operations/production-readiness.md`) und neue automatische Prüfungen.
Rechtliche Bewertung und Pentest durch Dritte sind nicht Teil dieses Audits.

## Ergebnis

| Bereich | Ergebnis | Nachweis |
| --- | --- | --- |
| Authentifizierung | ok | Keycloak 26.6.3. Die API prüft RS256-Signatur, Issuer, Audience, Ablauf und `email_verified`. Tokens liegen nur im Speicher der Seite. Brute-Force-Schutz ist aktiv, Passwort-Richtlinie und kurze Token-Laufzeit (5 min) setzt `configure-production-realm.sh`. |
| Autorisierung | ok, **neu automatisch geprüft** | `route-audit.mjs`: 156 Routen, 122 mit Authentifizierung, 34 öffentliche Leserouten, alle einzeln geprüft (siehe unten). |
| Kontostatus | ok | LIMITED/BANNED wirken in `AuthGuard` und den Schreibpfaden. Einsprüche laufen über den eng begrenzten `AppealIdentityGuard`. Session-Widerruf beim Bann. |
| Eingaben | ok | Zod-Schemas auf allen Schreibrouten. Rich-Text nur mit erlaubten Knoten, Links nur HTTP(S). Uploads per Magic-Bytes geprüft und neu kodiert. |
| Ausgabe/XSS | ok | Kein `dangerouslySetInnerHTML` außer JSON-LD. JSON-LD maskiert `< > & U+2028 U+2029`. CSP erzwungen. |
| Header, CSP, CORS | ok | Siehe `phase26-security-review.md`. `X-Robots-Tag` außerhalb von PROD. HSTS an der Cloudflare-Edge. |
| Rate-Limits und Missbrauch | ok | Kommentar-Spamschutz, IP-Limits (HMAC), Suche 60/min, Export 1 pro 5 min, temporäre und manuelle IP-Sperren. |
| Secrets | ok | Keine Secrets im Repository und in der Git-Historie (Scan auf Private Keys, Cloud-, GitHub-, Slack-, Telegram- und API-Token-Muster). `.env` ist nicht versioniert. `prod-env.mjs check` prüft vor jedem PROD-Build Platzhalter, Längen und Konsistenz und gibt nur Schlüsselnamen aus. |
| Abhängigkeiten | ok | `pnpm audit --prod`: keine bekannten Schwachstellen. Die CI bricht bei high/critical ab. Fünf moderate Hinweise betreffen nur Build- und Testwerkzeuge (`glob`/`minimatch` unter `@nestjs/cli` und `jest`), verarbeiten keine fremden Eingaben und laufen nicht in Produktion. Akzeptiert; sie verschwinden mit dem nächsten Update der Werkzeuge. |
| Container | ok, **neu gehärtet** | API, Worker, Web und Migration laufen als Nicht-Root (`node` bzw. `nextjs`), jetzt zusätzlich mit `no-new-privileges` und ohne Linux-Capabilities (`cap_drop: ALL`). Der Monitor behält seine Capabilities, aber ebenfalls `no-new-privileges`. |
| Netz | ok | Nur der Cloudflare-Tunnel ist öffentlich. Ports sind höchstens an `127.0.0.1` gebunden. PostgreSQL, Redis und Meilisearch liegen im internen `backend`-Netz. |
| Logs | ok | Request-Logs enthalten Methode, Pfad ohne Query-String, Status und Dauer, aber keine IP, keine Header und keine Tokens. Rotation 5 × 10 MB. |
| Backups | ok mit Einschränkung | Restore-Drill wöchentlich in CI (`phase31-restore-drill.yml`). **Offen:** keine Kopie außerhalb des VPS, Medien nicht im Backup (Betreiberentscheidung). |

## Neue automatische Prüfungen (CI, Job „Format, Lint, Typecheck, Test & Build“)

### `infrastructure/tests/security/route-audit.mjs`

Liest die Routing-Metadaten aller Controller aus `apps/api/dist`. Die Prüfung schlägt fehl, wenn

- eine schreibende Route (POST/PUT/PATCH/DELETE) keinen authentifizierenden Guard (`AuthGuard`,
  `AppealIdentityGuard`) hat,
- eine Route unter `/admin` oder `/management` ungeschützt ist,
- Guards ohne Authentifizierung laufen oder `PermissionsGuard` nicht nach `AuthGuard` kommt,
- eine öffentliche Leseroute nicht auf der geprüften Allowlist steht oder ein Allowlist-Eintrag keine Route
  mehr hat.

Wer eine neue öffentliche Route anlegt, muss sie dort bewusst eintragen. `--list` gibt das ganze Inventar aus.

Geprüfte öffentliche Leserouten (34): veröffentlichte Artikel, Kategorien, Tags, Medien, Kommentar-Listen und
Stimmen-Summen (nur Zahlen, nie wer abgestimmt hat), Vereine, Bewerbe, Spiele, Saisonen, Tabellen, öffentliche
Foren und Themen samt Weiterleitung zusammengeführter Themen, Suche, Health. `/health/traffic` antwortet ohne
`X-Monitoring-Token` mit 404.

### `infrastructure/tests/security/privacy-inventory.mjs`

Siehe `phase31-privacy-audit.md`.

## Befunde und Maßnahmen

| # | Befund | Schwere | Maßnahme |
| --- | --- | --- | --- |
| S1 | Container durften Rechte erweitern (setuid) und hatten die Docker-Standard-Capabilities | niedrig | behoben: `x-hardening` in `compose.yml` |
| S2 | Öffentliche Routen waren nur durch Code-Review abgesichert | mittel (Prozess) | behoben: `route-audit.mjs` in der CI |
| S3 | CSP mit `'unsafe-inline'` für Skripte (Next.js) | niedrig | offen, bewusst: Nonces brauchen dynamisches Rendering jeder Seite. Ausgleich: kein fremder Skript-Host erlaubt, kein Framing. |
| S4 | Keine Backup-Kopie außerhalb des VPS | mittel (Verfügbarkeit) | offen: Entscheidung des Betreibers (z. B. verschlüsselt nach R2) |
| S5 | Meilisearch in PROD braucht einen Master-Key ≥ 16 Byte | Pflicht vor PROD | `prod-env.mjs check` erzwingt das |
| S6 | Moderate Advisories in Dev-Werkzeugen | niedrig | akzeptiert, siehe oben |

## Vor dem Beta-Start manuell

- `runtime-preflight.sh prod` auf dem VPS. Es prüft TLS, HSTS, Header, Keycloak-Realm und die Dienste.
- Cloudflare: WAF-/Rate-Limit-Regel für `/realms/*/login-actions/registration` und Passwort-Reset wie auf DEV
  (`phase20-182-cloudflare-free.md`).
- Google-Login einmal manuell gegen PROD testen.
