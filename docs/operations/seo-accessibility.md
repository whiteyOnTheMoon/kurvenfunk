# SEO und Barrierefreiheit (Phase 30, 279–287)

## Prüfung

`infrastructure/tests/perf/web-quality.mjs` läuft im Workflow **Phase 27 Query Budget** gegen die
gebaute Web-App (Next standalone) mit der API auf der Perf-Datenbank (~1,2 Mio. Zeilen, 12 Vereine in
schwierigen Farben, Spielplan und Tabelle). Jede Seite wird zweimal geprüft: Desktop/hell und
Mobil/dunkel.

| Prüfung | schlägt fehl bei |
| --- | --- |
| axe-core 4.10 (WCAG 2.0/2.1 A + AA) | Verstoß mit Auswirkung „serious“ oder „critical“ |
| Landmarken | nicht genau ein `<main>`, nicht genau ein `<h1>`, `lang` nicht `de-*` |
| Tastatur (280) | erster Tab-Stopp ist kein sichtbarer Skip-Link oder Enter fokussiert `<main>` nicht |
| Canonical/OpenGraph (285/286) | Canonical fehlt oder ist nicht absolut, `og:title`/`og:url` fehlen |
| JSON-LD (287) | kein gültiges JSON, kein schema.org-Kontext, erwarteter Typ fehlt |
| robots.txt/Sitemap (283/284) | keine Sitemap-Zeile, `/admin` erlaubt, Sitemap leer oder ohne News/Tabelle/Artikel/Vereine/Spiele, private Seite gelistet, Stichprobe nicht 200 |
| X-Robots-Tag | `/admin`, `/profil`, `/suche` ohne `noindex`; `/news` mit Header |

Lokal (Docker, Playwright und axe-core im `PLAYWRIGHT_MODULE_DIR`):

```bash
WEB_URL=http://127.0.0.1:38300 API_URL=http://127.0.0.1:38080 AUTH_URL=http://127.0.0.1:38999 \
  pnpm turbo build --filter=api --filter=web
PERF_WEB=1 PLAYWRIGHT_MODULE_DIR=… bash infrastructure/tests/perf/run-query-budget.sh
```

Unit-Tests: `apps/web/src/lib/seo.spec.mjs` (URLs, Metadaten, JSON-LD-Escaping, Sitemap,
Robots-Header) und `club-theme.spec.mjs` (282: 14 schwierige Vereinsfarben × 4 Akzente, alle
Text-Paare ≥ 4,5:1 hell und dunkel).

## Umsetzung

- **279 Semantik:** eine `<main id="main-content">` im App- und Admin-Layout; Feature-Seiten nutzen
  `<div>` statt verschachtelter `<main>`; Spielseite mit `<h1>` (visuell versteckt) und
  Brotkrümel-`<nav>`.
- **280 Tastatur:** „Zum Inhalt springen“ als erster Tab-Stopp, sichtbar bei Fokus.
- **281 Screenreader:** Landmarken, `aria-labelledby` auf der Anzeigetafel, `aria-current` in der
  Navigation (bestehend), axe ohne schwere Befunde.
- **282 Vereinsfarben:** `--kf-text-muted`/`--kf-text-subtle` auf ≥ 4,5:1 angehoben; 23 verwendete,
  aber nie definierte CSS-Variablen (u. a. Fokusring, Rahmen, Button-Textfarbe) als Aliase in
  `tokens.css` definiert.
- **283 Sitemap:** `/sitemap.xml` zur Laufzeit: Startseiten, Vereine, Vereinsforen,
  Forenkategorien, Spiele der aktiven Saison, bis zu 5000 neueste Artikel. Eine ausgefallene Quelle
  lässt nur ihre Einträge weg.
- **284 robots.txt:** PROD erlaubt alles außer privaten Pfaden und verweist auf die Sitemap; DEV und
  STAGING sperren alles. Zusätzlich setzt `src/proxy.ts` `X-Robots-Tag: noindex, nofollow` für
  private Pfade und in allen Umgebungen außer PROD.
- **285 Canonicals:** jede öffentliche Seite über `pageMetadata()` (`src/lib/seo.ts`); ein
  redaktionelles Canonical eines Artikels hat Vorrang. Suche und Artikel-Diskussionen sind
  `noindex, follow`.
- **286 OpenGraph:** Titel, Beschreibung, URL, `de_AT`, Site-Name, Bild beim Artikel; Twitter Card.
- **287 Structured Data:** `Organization` und `WebSite` (mit `SearchAction`) überall,
  `NewsArticle` + `BreadcrumbList` auf Artikeln, `SportsEvent` + `BreadcrumbList` auf Spielen,
  `SportsTeam` + `BreadcrumbList` auf Vereinen. `<`, `>` und `&` werden escaped.

## Indexierung steuern

`SEO_INDEXING` (Web-Container, zur Laufzeit gelesen): Standard `false`, nur `compose.prod.yml` setzt
`'true'`. Nach dem Go-Live die Sitemap in der Google Search Console einreichen und die Seiten mit dem
Rich-Results-Test prüfen (manuell).

## Grenzen

- Automatische Prüfungen finden etwa die Hälfte aller Barrieren. Eine manuelle Runde mit
  Screenreader (NVDA/VoiceOver) und nur Tastatur durch Anmeldung, Kommentar und Meldung bleibt vor
  dem Go-Live nötig.
- Eingeloggte Bereiche (Profil, Einstellungen, Admin) prüft axe hier nicht; dafür gibt es die
  Browser-Tests der jeweiligen Phase.
