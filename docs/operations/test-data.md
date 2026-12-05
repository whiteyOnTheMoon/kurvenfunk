# Testdaten (Phase 32.303)

Vor der Beta dürfen STAGING und PROD keine Testdaten enthalten, also keine Seeds, kein Perf-Volumen, keine
Fake-Provider und keine QA-Konten. Dieses Dokument zeigt, woher Testdaten kommen können, wie sie verhindert
werden und wie man sie findet und entfernt.

## Quellen und Schutz

| Quelle | Schutz |
| --- | --- |
| Fake-Sportprovider (`fake-sports`) | Der Worker startet mit `NODE_ENV=production` nicht, wenn `SPORTS_FAKE_PROVIDER_ENABLED=true` ist. Der Sport-Scheduler läuft nur in development/test. `prod-env.mjs check` verlangt `false`. |
| Fake-Newsprovider (`fake`, Standardwert von `NEWS_IMPORT_PROVIDER`) | **Neu:** In Produktion plant der Worker den Fake-Provider nicht ein und lehnt schon eingereihte Fake-Jobs ab (`FAKE_NEWS_FORBIDDEN_ENVIRONMENT`). `prod-env.mjs check` bricht bei `fake` für PROD ab. |
| Perf-/Lasttest-Volumen (`seed-volume.sql`) | Läuft nur in Wegwerf-Containern. Die Skripte verweigern andere Datenbanken. |
| E2E- und CI-Testdaten | Nur in Wegwerf-Datenbanken der CI. |
| Alte DEV-Seeds und QA-Konten (Phase 0–21) | Auf DEV bereinigt (`docs/audits/phase0-21-synthetic-data-removal-2026-11-11.md`). Die Skripte gelten nur für DEV. |
| Demo-Seite `/design-system` mit Beispieldaten | **Neu:** in PROD (`SEO_INDEXING=true`) 404, auf DEV/STAGING weiter erreichbar |
| Request-ID-Testmodul der API | nur mit `NODE_ENV=development` und `REQUEST_ID_TEST_ENABLED=true` |
| Datenbank-Migrationen | Sie legen keine Daten an. Es gibt kein Seed-Skript im Deploy. |

## Prüfen

`infrastructure/scripts/verify/test-data-audit.sh` prüft nur lesend und gibt nur Zahlen aus:

| Prüfung | Merkmal |
| --- | --- |
| `users_without_keycloak_identity` | `keycloakSubject` ist keine UUID und kein `deleted:`-Platzhalter. Echte Nutzer entstehen nur über Keycloak und haben immer eine UUID. |
| `users_with_test_nickname` | Nickname beginnt mit `kf-p17-`, `kf-p19-`, `seed-`, `perf-`, `test-`, `e2e-`, `qa-` usw. |
| `*_with_test_slug` | Artikel, Vereine, Bewerbe, Forenkategorien, Foren und Themen, deren Slug mit `seed-`, `perf-`, `demo-`, `mock-`, `test-`, `e2e-`, `qa-`, `fixture-`, `sample-`, `fake-`, `synthetic-` oder `lasttest-` beginnt |
| `fake_*`, `*_from_fake_provider` | Provider mit `fake`, `mock`, `demo` oder `test` im Schlüssel und alles, was sie importiert haben |

„test“ mitten in einem Namen (z. B. „FC Testerhof“) löst keinen Alarm aus; nur Präfixe zählen. Die CI weist das
bei jedem PR nach (`infrastructure/tests/test-data/run-test-data-audit.sh`): leere Datenbank PASS, echt
wirkende Daten PASS, Perf-Volumen und Fake-Provider FAIL.

Aufrufe:

- **PROD/STAGING:** Teil von `bash infrastructure/scripts/prod/runtime-preflight.sh prod|staging`. Testdaten oder
  Keycloak-Testkonten (`@example.test`, `@example.com`, `@example.org`, `kf-p17-`, `kf-p19-`) lassen den
  PROD-Check fehlschlagen, auf STAGING gibt es eine Warnung. Außerdem prüft er, dass `/design-system` auf PROD
  404 liefert und das Impressum vollständig ist.
- **DEV:** Actions → „DEV operations“ → `phase32-dev-test-data-audit` (nur lesend).
- **Beliebige Datenbank:** `bash infrastructure/scripts/verify/test-data-audit.sh <psql-Befehl>`, siehe
  Kopf des Skripts.

## Entfernen

- **PROD für die Beta:** mit einer **leeren** Datenbank starten. Die Migrationen legen nur das Schema an. Echte
  Inhalte kommen über die Importe (Phase 32: Vereine, Saison, Spielplan) und die Redaktion. Bei einem
  Befund in PROD nichts von Hand löschen: Ursache klären, dann gezielt mit einem geprüften Skript und
  vorherigem Backup (`infrastructure/scripts/backup/postgres.sh`) bereinigen.
- **STAGING:** wie PROD. Für einen Neuanfang Datenbank-Volume entfernen, dann Deploy (Migrationen) und
  Keycloak-Realm neu einrichten.
- **DEV:** vorhandene, abgesicherte Operationen in „DEV operations“:
  - `dev-full-app-db-reset`: kompletter Neuanfang der App-Datenbank
  - `phase0-21-dev-synthetic-cleanup`: alte Seeds, QA-Konten und Kommentare
  - `phase21-dev-seed-cleanup`: alter Sport-Seed

  Danach `phase32-dev-test-data-audit` laufen lassen.
