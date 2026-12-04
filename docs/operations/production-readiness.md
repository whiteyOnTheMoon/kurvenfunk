# Production Readiness (Phase 31, 288–293)

Go-Live-Ablauf für PROD (STAGING genauso mit `staging`). Alle Befehle laufen auf dem VPS im Checkout
der Umgebung (`~/www/kurvenfunk-production`). Kein Werkzeug gibt Secret-Werte aus.

## 1. Secrets (288)

```bash
node infrastructure/scripts/prod/prod-env.mjs generate .env.prod   # nur fehlende/Platzhalter
node infrastructure/scripts/prod/prod-env.mjs check .env.prod --compare ../kurvenfunk-staging/.env.staging
```

- `generate` erzeugt nur Werte, die fehlen oder Platzhalter sind (`change-me`, leer …): Passwörter für
  PostgreSQL, Keycloak-DB, Redis, Keycloak-Admins, `MEILI_MASTER_KEY`, `IP_HASH_HMAC_SECRET`,
  `MONITORING_TOKEN`, dazu `DATABASE_URL`. Vorher wird eine Sicherung `.env.prod.bak-…` (0600)
  angelegt. Bestehende echte Werte bleiben unangetastet.
- **Vorsicht bei laufender Datenbank:** Ein neues `POSTGRES_PASSWORD`/`KEYCLOAK_DB_PASSWORD` muss
  auch in PostgreSQL gesetzt werden (`ALTER ROLE … PASSWORD …`), sonst starten API und Keycloak nicht.
  Rotation siehe `docs/security/secrets-management.md`.
- Von Hand eintragen (kommen von außen): `CLOUDFLARE_TUNNEL_TOKEN`, `STORAGE_ACCESS_KEY`/
  `STORAGE_SECRET_KEY` (R2-Token), `MAIL_M365_*`, `MONITOR_TELEGRAM_*`, `MONITOR_MAIL_TO`,
  `NEWS_OTS_API_KEY`. `KEYCLOAK_REVOKER_CLIENT_SECRET`, `KEYCLOAK_MAILER_CLIENT_SECRET` und
  `MEILI_SEARCH_KEY` schreiben die Keycloak- bzw. Meilisearch-Skripte (Schritt 3/4).
- `check` prüft: Pflichtwerte, Platzhalter, Mindestlängen (Passwörter 24, Schlüssel 32),
  `DATABASE_URL` passend zu `POSTGRES_*`, https-URLs und Issuer, gefährliche Schalter (`SWAGGER`,
  Fake-Provider), Mail-/Monitoring-Angaben, R2-Endpunkt und dass kein Secret gleich wie in STAGING ist.
  `infrastructure/scripts/deploy/production.sh` bricht ab, wenn `check` fehlschlägt.

## 2. Dienste (290–292)

Bereits in `compose.yml`/`compose.prod.yml` festgelegt:

| Dienst | Einstellung |
| --- | --- |
| PostgreSQL 17 | eigenes Volume, `scram-sha-256`, `pg_stat_statements`, Slow-Query-Log ohne Parameterwerte, nur im internen Netz |
| Redis 7.4 | Passwort, AOF, `maxmemory 256mb`, `noeviction` (BullMQ verliert sonst Jobs), nur intern |
| Meilisearch 1.15 | **`MEILI_ENV=production`** (Master-Key Pflicht, keine Vorschau-UI), keine Telemetrie, nur `127.0.0.1` |
| Keycloak 26.6.3 | `start` (Produktionsmodus), `KC_HOSTNAME`, Proxy-Header von Cloudflare |

> `MEILI_ENV=production` startet nur mit einem Master-Key ab 16 Byte. Vor dem ersten Deploy mit
> diesem Stand `check` laufen lassen (Mindestlänge 32).

## 3. Keycloak (289)

```bash
for step in production-realm brute-force email-registration account-linking api-audience \
            transactional-email session-revoker notification-mailer; do
  bash infrastructure/scripts/keycloak/configure-$step.sh prod
done
```

Neu in Phase 31: `configure-production-realm.sh` setzt `sslRequired=external` (Realm und master),
Passwort-Richtlinie (mind. 10 Zeichen, nicht Benutzername/E-Mail, keine der letzten 3),
Access-Token 5 min, Login- und Admin-Events mit **30 Tagen** Aufbewahrung (Events enthalten
IP-Adressen; gleiche Frist wie die IP-Hashes).

## 4. Meilisearch-Suchschlüssel

```bash
bash infrastructure/scripts/meilisearch/configure-search-key.sh prod
```

## 5. R2 (293)

1. Cloudflare → R2 → Bucket `kurvenfunk-media` (Standort EU) anlegen, kein öffentlicher Zugriff (die API
   liefert Medien aus).
2. API-Token „Object Read & Write“ nur für diesen Bucket.
3. In `.env.prod`: `STORAGE_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com`,
   `STORAGE_REGION=auto`, `STORAGE_BUCKET`, `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY`.
4. Medien aus STAGING/MinIO nur bei Bedarf übernehmen (`rclone copy`), PROD startet leer.

## 6. Laufzeitprüfung

```bash
bash infrastructure/scripts/prod/runtime-preflight.sh prod
```

Prüft (nur lesend): alle Container laufen und sind healthy; PostgreSQL (`scram-sha-256`,
`pg_stat_statements`, keine `trust`-Regel über TCP, Migrationen fertig); Redis (Passwort Pflicht, AOF,
`noeviction`, Speichergrenze); Meilisearch (Production-Modus, ohne Key 401); Keycloak-Realm (TLS,
E-Mail-Bestätigung, Brute-Force, Passwort-Richtlinie, SMTP, Token-Laufzeit, Events); R2 (Bucket über
https mit den API-Zugangsdaten erreichbar); öffentliche URLs, Sicherheits-Header, `robots.txt` und
TLS-Zertifikate (mind. 14 Tage gültig). Ergebnis `PREFLIGHT: PASS` ist Voraussetzung für den Go-Live.

## Offen (außerhalb des Repos)

- Echte Werte setzen und Schritt 1–6 auf dem VPS ausführen.
- Google-Login in PROD manuell prüfen.
- Restore-Test (294), Lasttest (297), Security- und Privacy-Audit (295/296): eigene Dokumente.
