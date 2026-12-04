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
| Largest Contentful Paint               | 1800 ms | `WEB_BUDGET_LCP_MS` |
| Cumulative Layout Shift                | 0,1     | `WEB_BUDGET_CLS`    |
| Total Blocking Time (Long Tasks)       | 300 ms  | `WEB_BUDGET_TBT_MS` |
| übertragenes JavaScript (komprimiert)  | 220 KB  | `WEB_BUDGET_JS_KB`  |

Der Workflow `phase27-query-budget.yml` prüft das wöchentlich und bei Änderungen unter `apps/web/**`.

## Ergebnis (lokal, 2026-12-04)

| Seite                      | LCP    | CLS | TBT    | JS     |
| -------------------------- | ------ | --- | ------ | ------ |
| Startseite                 | 692 ms | 0   | 66 ms  | 161 KB |
| News                       | 628 ms | 0   | 59 ms  | 151 KB |
| Artikel (Hotspot)          | 756 ms | 0   | 69 ms  | 160 KB |
| Tabelle                    | 688 ms | 0   | 60 ms  | 159 KB |
| Verein                     | 752 ms | 0   | 105 ms | 157 KB |
| Forenthema (Hotspot)       | 680 ms | 0   | 60 ms  | 158 KB |

## Behobene Ursache: Keycloak-Weiterleitung bei jedem Erstaufruf

Der Auth-Provider startete Keycloak mit `onLoad: 'check-sso'` ohne stilles iframe. Das ist eine
vollständige Weiterleitung zu Keycloak (`prompt=none`) und zurück, bei **jedem** harten Seitenaufruf, auch
für anonyme Besucher und Suchmaschinen. Die Seite wurde dadurch doppelt geladen, zwei zusätzliche
Roundtrips lagen vor dem ersten sinnvollen Inhalt.

Jetzt läuft `check-sso` nur, wenn der Browser einen Sitzungshinweis trägt
(`localStorage["kurvenfunk.auth.session-hint"] = "1"`, enthält weder Token noch Identität):

- gesetzt vor jedem Login-Redirect und nach erfolgreicher Initialisierung,
- entfernt beim Logout und wenn Keycloak keine Sitzung mehr meldet,
- Login-Rückläufer (`#state=…`) werden immer verarbeitet.

Folge: Wer sich in einem anderen Browser bzw. nach gelöschtem Speicher anmelden will, sieht zuerst den
abgemeldeten Zustand. Ein Klick auf „Anmelden“ meldet über die bestehende Keycloak-Sitzung ohne
Passworteingabe an.

## Bilder

Vereinswappen sind SVG-Dateien bzw. externe URLs; `next/image` kann sie nicht optimieren. Sie haben feste
Maße (kein Layout-Shift), `loading="lazy"` und `decoding="async"`. Die Lint-Ausnahmen sind im Code begründet.
