# Lasttest Spieltag (Phase 31.297)

Stufenweiser Lasttest mit 100, 250, 500 und 1000 gleichzeitigen Fans gegen die gebaute API auf einer
Wegwerf-Datenbank mit produktionsnahem Volumen. Der Test berührt nie DEV, STAGING oder PROD.

## Ausführen

```bash
pnpm turbo build
bash infrastructure/tests/load/run-load-test.sh
```

Das Skript startet PostgreSQL 17 und Redis 7.4 als Wegwerf-Container und spielt alle Migrationen ein. Danach
lädt es das synthetische Volumen aus `infrastructure/tests/perf/seed-volume.sql`: 5000 Nutzer, ein Derby-Artikel
mit vielen Kommentaren, ein heißes Forenthema und ein Bundesliga-Spielplan. Dann startet es die API mit
Produktionseinstellungen: `NODE_ENV=production`, Lese-Cache an und ein lokaler JWKS für signierte Tokens. Zum
Schluss lässt es `matchday-load.mjs` laufen. Am Ende wird alles entfernt.

Die CI führt das Skript mit `bash -n` und `node --check` nur syntaktisch aus. Ein voller Lauf dauert gut
5 Minuten und gehört vor größere Releases.

| Variable | Standard | Bedeutung |
| --- | --- | --- |
| `LOAD_STAGES` | `100,250,500,1000` | Stufen gleichzeitiger Fans |
| `LOAD_STAGE_SECONDS` | `60` | Messdauer je Stufe (nach dem Hochfahren) |
| `LOAD_RAMP_SECONDS` | `10` | Hochfahren je Stufe, zählt nicht zur Messung |
| `LOAD_P95_MS` | `1000` | Grenze p95 je Stufe |
| `LOAD_MAX_ERROR_RATE` | `0.01` | Grenze Fehlerquote je Stufe |
| `LOAD_REQUIRED_USERS` | `500` | Mindestens so viele Fans müssen bestehen (Beta-Ziel) |
| `LOAD_WEB=1` | aus | startet zusätzlich die gebaute Web-App (standalone) und mischt Seitenaufrufe (Startseite, Spielseite) ein |

Eine Stufe besteht, wenn p95 ≤ `LOAD_P95_MS` und die Fehlerquote ≤ `LOAD_MAX_ERROR_RATE` ist. Beim ersten
Fehlschlag hört der Test auf.

## Szenario

Jeder virtuelle Fan wiederholt eine Spieltags-Sitzung mit 1–3 s Denkzeit pro Schritt:

| Schritt | Anteil | Route |
| --- | --- | --- |
| Live-Stand pollen | 20 % | `GET /matches/:id` |
| Kommentare zum Spielbericht | 12 % | `GET /articles/:id/comments` |
| Spielbericht | 10 % | `GET /articles/by-slug/…` |
| Ungelesene Benachrichtigungen | 10 % | `GET /notifications/unread-count` (angemeldet) |
| Spielplan, Tabelle, persönliche Startseite, Forenthema | je 8 % | `GET /matches`, `/standings/…`, `/articles/startpage`, `/forums/by-slug/…/threads/…` |
| News | 6 % | `GET /articles` |
| Kommentar schreiben | 2 % | `POST /articles/:id/comments` |
| Abstimmen | 2 % | `PUT /comments/:id/votes` |

Jeder Fan ist ein eigener Nutzer mit eigenem Token. Antworten mit 429 auf Schreibzugriffe zählen nicht als
Fehler, sondern als „throttled“, weil das der Spam-Schutz (10 Kommentare pro Minute, 5 s Abstand) ist.

## Ergebnis 2026-12-05

Gemessen auf einem Linux-Container mit 4 vCPU. Lastgenerator, API, PostgreSQL und Redis liefen auf derselben
Maschine; die API lief als **ein** Node-Prozess wie in `compose.prod.yml`.

| Fans | Anfragen | Anfragen/s | p50 | p95 | p99 | Fehler | gedrosselt |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 100 | 2 992 | 50 | 4 ms | 9 ms | 12 ms | 0,00 % | 2 |
| 250 | 7 469 | 124 | 3 ms | 9 ms | 14 ms | 0,00 % | 8 |
| 500 | 14 933 | 249 | 5 ms | 17 ms | 29 ms | 0,00 % | 11 |
| 1000 | 29 817 | 497 | 6 ms | 30 ms | 62 ms | 0,00 % | 27 |

- Alle vier Stufen haben mit großem Abstand bestanden. Bei 1000 Fans waren die Schreibzugriffe am
  langsamsten: Abstimmen mit p95 66 ms, Kommentar mit p95 56 ms.
- Der einzige Nicht-Erfolg bei 1000 Fans war ein 403 beim Abstimmen. Ein Fan hatte zufällig den eigenen
  Kommentar erwischt, und das ist fachlich so gewollt.
- Am Ende waren 16 PostgreSQL-Verbindungen offen; der Prisma-Pool wächst also nicht unkontrolliert.
- Der Lastgenerator selbst blieb unauffällig (Event-Loop-Verzögerung p99 ≤ 23 ms). Die Messung ist also nicht
  vom Generator begrenzt.

## Grenzen der Aussage

- Cloudflare-Tunnel, TLS und das Netz zwischen Fan und VPS sind nicht enthalten. Der Tunnel bringt pro Anfrage
  typischerweise einige zehn Millisekunden dazu, die Server-Kapazität ändert er nicht.
- Ohne `LOAD_WEB=1` misst der Test nur die API. Server-Rendering der Web-App kostet deutlich mehr CPU als ein
  API-Aufruf, wird aber für öffentliche Seiten aus dem Lese-Cache der API gespeist.
- Der VPS teilt sich CPU mit Keycloak, Meilisearch und Worker. Vor dem Beta-Start den Test einmal mit
  `LOAD_WEB=1` direkt auf dem VPS oder einer Maschine mit gleicher CPU laufen lassen. Er nutzt auch dort nur
  Wegwerf-Container und lokale Ports.
- Meilisearch (Suche) und Mail-Versand sind nicht Teil des Szenarios. Die Suche hat ein eigenes IP-Limit,
  Mails laufen asynchron über den Worker.
