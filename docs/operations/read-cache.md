# Lesecache (Phase 27.258)

Öffentliche, nutzerunabhängige Sportdaten liest die API über einen kurzen Redis-Cache.

| Route | TTL |
| --- | --- |
| `GET /api/v1/standings/:competitionSlug` | 60 s |
| `GET /api/v1/matches`, `GET /api/v1/matches/:id` | 60 s |
| `GET /api/v1/clubs`, `GET /api/v1/clubs/:slug` | 300 s |
| `GET /api/v1/clubs/:slug/overview` (enthält News) | 30 s |
| `GET /api/v1/competitions`, `GET /api/v1/competitions/:slug` | 300 s |
| `GET /api/v1/seasons/competition/…` (alle drei) | 300 s |

## Funktionsweise

- **Schlüssel**: `kurvenfunk:read-cache:v1:<namespace>:<version>:<sha256(Pfad + sortierte Query)>`. Dieselbe
  Anfrage liefert für alle Aufrufer dieselbe Antwort, deshalb ist der Cache nur für Routen zulässig, die weder
  vom Nutzer noch von Cookies oder Headern abhängen (`@ReadCached`).
- **Invalidierung**: Jede erfolgreiche schreibende Anfrage an die Sport-Controller zählt den Versionszähler des
  Namespace `sport` hoch (`@InvalidatesReadCache`). Betroffen sind Vereine, Wettbewerbe, Saisons,
  Spielverwaltung, Ergebnisse, Tabellenverwaltung und -berechnung. Ab dann gelten neue Schlüssel, alte Einträge
  laufen per TTL aus. Abgelehnte Anfragen (4xx/5xx) invalidieren nicht, Fehlerantworten werden nie gecacht.
- **Schreiben an der API vorbei** (Seeds, SQL, Migrationen): Der Cache bleibt höchstens bis zur TTL veraltet.
  Sofort leeren mit
  `docker compose exec redis redis-cli -a "$REDIS_PASSWORD" INCR kurvenfunk:read-cache:v1:sport:version`.
- **Ausfallsicher**: Ist Redis nicht erreichbar (Timeout 250 ms), kommen die Daten wie bisher direkt aus
  PostgreSQL.
- Der Header `X-Read-Cache: hit|miss` zeigt, ob eine Antwort aus dem Cache kam.
- `READ_CACHE_ENABLED=false` schaltet den Cache ab. Die API-e2e-Tests tun das standardmäßig, weil Suites Daten
  direkt in die Datenbank schreiben. `phase27-read-cache.e2e-spec.ts` schaltet ihn gezielt ein.
