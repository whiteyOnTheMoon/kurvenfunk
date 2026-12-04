# Frontend-Performance (Phase 27.262)

## Messung

`infrastructure/tests/perf/web-vitals.mjs` misst den **produktiven** Next-Build (Standalone-Ausgabe wie im
Docker-Image) gegen die gebaute API auf dem synthetischen Datenbestand des Query-Budgets
(`docs/operations/query-budget.md`). Gestartet wird es über das Query-Budget:

```bash
WEB_URL=http://127.0.0.1:38300 API_URL=http://127.0.0.1:38080 AUTH_URL=http://127.0.0.1:38999 \
  NODE_ENV=production pnpm turbo build --filter=api --filter=web
PERF_WEB=1 PLAYWRIGHT_MODULE_DIR=<pfad>/node_modules bash infrastructure/tests/perf/run-query-budget.sh
```

Die URLs beim Build sind Pflicht, weil die Content-Security-Policy (`connect-src`) beim Build feststeht.

Profil: Chromium als Mittelklasse-Smartphone (412×915), langsames 4G (150 ms RTT, 1,6 Mbit/s down),
4-fach gedrosselte CPU, leerer Cache (Erstbesuch), Median aus drei Läufen je Seite.

| Kennzahl                               | Budget  | Umgebungsvariable   |
| -------------------------------------- | ------- | ------------------- |
| Largest Contentful Paint               | 2500 ms | `WEB_BUDGET_LCP_MS` |
| Cumulative Layout Shift                | 0,1     | `WEB_BUDGET_CLS`    |
| Total Blocking Time (Long Tasks)       | 300 ms  | `WEB_BUDGET_TBT_MS` |
| übertragenes JavaScript (komprimiert)  | 260 KB  | `WEB_BUDGET_JS_KB`  |

Der Workflow `phase27-query-budget.yml` prüft das wöchentlich und bei Änderungen unter `apps/web/**`.

## Ergebnis (lokal, 2026-12-04)

| Seite                | LCP    | CLS | TBT    | JS     |
| -------------------- | ------ | --- | ------ | ------ |
| Startseite           | 704 ms | 0   | 77 ms  | 156 KB |
| News                 | 612 ms | 0   | 113 ms | 147 KB |
| Artikel (Hotspot)    | 744 ms | 0   | 81 ms  | 160 KB |
| Tabelle              | 696 ms | 0   | 43 ms  | 156 KB |
| Verein               | 728 ms | 0   | 70 ms  | 157 KB |
| Forenthema (Hotspot) | 660 ms | 0   | 49 ms  | 158 KB |

Der GitHub-Runner ist langsamer und seine ältere Chromium-Version zählt etwa 40 % mehr JavaScript-Bytes;
die Budgets lassen dafür Luft. LCP 2500 ms und CLS 0,1 sind die „gut“-Grenzen der Core Web Vitals.

## Behobene Ursache: Inhalte erst nach JavaScript

Startseite, News und Tabelle haben ihre Daten erst im Browser geladen, nach JavaScript-Download, Hydration
und API-Aufruf. Auf dem Runner lag das LCP dadurch bei bis zu 2,3 s, auf der Tabelle verschob der Wechsel
vom Ladezustand zur Tabelle das Layout (CLS 0,2). Suchmaschinen sahen nur Ladeplatzhalter.

Jetzt laden die Server-Komponenten die öffentlichen Daten (`apps/web/src/lib/server-api.ts`, 2,5 s
Zeitlimit) und geben sie als Erstdaten an die bestehenden Client-Komponenten. Scheitert der Abruf, laden
die Komponenten wie bisher im Browser.

- **Tabelle**: Tabelle im HTML.
- **News**: erste Seite plus Vereins- und Wettbewerbsfilter im HTML; Filter und „Mehr laden“ wie bisher.
- **Startseite**: Browser ohne Sitzungshinweis erhalten die neutrale Startseite inklusive Spielen und
  Tabelle im HTML. Mit Sitzungshinweis rendert der Server den Ladezustand und der Browser lädt die
  personalisierte Startseite, damit eingeloggte Fans nicht kurz die neutrale Seite sehen.

## Behobene Ursache: Keycloak-Weiterleitung bei jedem Erstaufruf

Der Auth-Provider startete Keycloak mit `onLoad: 'check-sso'` ohne stilles iframe. Das ist eine
vollständige Weiterleitung zu Keycloak (`prompt=none`) und zurück, bei **jedem** harten Seitenaufruf, auch
für anonyme Besucher und Suchmaschinen. Die Seite wurde dadurch doppelt geladen, zwei zusätzliche
Roundtrips lagen vor dem ersten sinnvollen Inhalt.

Jetzt läuft `check-sso` nur, wenn der Browser einen Sitzungshinweis trägt (Cookie `kf_session_hint=1`,
`SameSite=Lax`, enthält weder Token noch Identität; ein Cookie, damit auch der Server ihn lesen kann):

- gesetzt vor jedem Login-Redirect und nach erfolgreicher Initialisierung,
- entfernt beim Logout und wenn Keycloak keine Sitzung mehr meldet,
- Login-Rückläufer (`#state=…`) werden immer verarbeitet.

Folge: Wer sich in einem anderen Browser bzw. nach gelöschtem Speicher anmelden will, sieht zuerst den
abgemeldeten Zustand. Ein Klick auf „Anmelden“ meldet über die bestehende Keycloak-Sitzung ohne
Passworteingabe an.

## Bilder

Vereinswappen sind SVG-Dateien bzw. externe URLs; `next/image` kann sie nicht optimieren. Sie haben feste
Maße (kein Layout-Shift), `loading="lazy"` und `decoding="async"`. Die Lint-Ausnahmen sind im Code begründet.
