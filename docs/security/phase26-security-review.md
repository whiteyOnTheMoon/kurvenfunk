# Phase 26 – Sicherheitsprüfung 252–257 (Stand 2026-12-04)

Die Statusmatrix vom 2026-10-22 ist ein historischer Stand. Diese Prüfung gleicht 252–257 mit dem aktuellen
`develop` ab und schließt die verbliebenen Lücken.

| Nr. | Thema | Stand | Umsetzung |
| --- | --- | --- | --- |
| 252 | Security-Header | erledigt | Web: `apps/web/src/lib/security-headers.ts` (nosniff, Referrer-Policy, X-Frame-Options DENY, Permissions-Policy) für jede Antwort. API: dieselben Header in `apps/api/src/bootstrap.ts`. HSTS setzt die Cloudflare-Edge. |
| 253 | Content Security Policy | erledigt | Web: erzwungene CSP. Skripte und Verbindungen nur zur eigenen Origin, zur API und zu Keycloak; kein Framing; `object-src 'none'`. Nonces statt `'unsafe-inline'` sind ein späterer Schritt. **Neu:** Die API sendet `default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'` auf allen Antworten außer Swagger (`/docs`, in PROD aus). |
| 254 | CORS | erledigt | Die API erlaubt genau `WEB_URL`, feste Methoden und die Header `Authorization`, `Content-Type`, `X-Request-Id`. Kein Wildcard, keine Credentials-Cookies. Pro Umgebung kommt `WEB_URL` aus der privaten `.env`. |
| 255 | XSS | erledigt | React rendert ohne `dangerouslySetInnerHTML`. Rich-Text wird per Zod begrenzt (nur erlaubte Knoten und HTTP(S)-Links). Die CSP verhindert das Nachladen fremder Skripte und das Abfließen von Tokens an fremde Hosts. |
| 256 | Upload-Sicherheit | erledigt | `image-validation.ts`: 10 MB, Magic-Bytes-Prüfung (PNG/JPEG/WebP), Dekodierung mit Pixel- und Kantenlimit, Neukodierung als WebP ohne Metadaten, zufälliger Storage-Key. |
| 257 | Rate-Limits | erledigt | Pro Autor: Kommentare (Spam-Schutz), Datenexport (1 pro 5 min). Pro verifiziertem Netz (Task 182, opt-in): Kommentare/Reaktionen 30, Forum 30, Meldungen 10 pro Minute. **Neu:** Suche 60 Abrufe pro Minute (`GET /api/v1/search`). **Neu:** Login per Keycloak-Brute-Force-Erkennung (siehe unten); Registrierung und Passwort-Reset zusätzlich über die Cloudflare-Regel. |

## 257 – Lese-Limits

- `IpLimited('search')` markiert die Suchroute. Nur Kategorien in `IP_READ_LIMITED_CATEGORIES` begrenzen auch
  GET/HEAD; alle anderen Kategorien begrenzen weiterhin nur Schreibzugriffe.
- Lese-Überschreitungen führen nie zu einer automatischen temporären IP-Sperre, und temporäre IP-Sperren gelten
  nie für Lesezugriffe. Ein gesperrtes Netz kann weiter lesen und suchen.
- Wie alle IP-Limits ist das Limit nur mit `IP_RATE_LIMIT_ENABLED=true` aktiv (vertrauenswürdiger
  Cloudflare-Tunnel und persistenter HMAC-Schlüssel, siehe `phase20-ip-rate-limits.md`). Es schlägt geschlossen
  fehl: Ohne verifizierte Client-IP oder bei Redis-Ausfall antwortet die Suche mit 503. Die Suchseite zeigt dann
  „Suche nicht verfügbar“.
- Unabhängig davon begrenzt die Suche selbst die Abfragelänge (100 Zeichen) und die Treffer pro Gruppe (10).

## 257 – Login (Keycloak-Brute-Force-Erkennung)

- `infrastructure/scripts/keycloak/configure-brute-force.sh dev|staging|prod` ist idempotent und läuft bei jedem
  Deploy mit. Schlägt es fehl, gibt der Deploy nur eine Warnung aus.
- 10 Fehlversuche innerhalb von 12 Stunden sperren das Konto für 1 Minute. Jeder weitere Fehlversuch verlängert
  die Sperre um 1 Minute, höchstens auf 15 Minuten. Logins im Abstand unter 1 Sekunde gelten als Bot und warten
  1 Minute.
- Es gibt nur temporäre Sperren, nie eine permanente (`permanentLockout=false`). So kann ein Angreifer kein
  Fan-Konto dauerhaft aussperren.
- Lokal gegen Keycloak 26.6.3 geprüft: Nach 10 falschen Passwörtern wird auch das richtige vorübergehend abgelehnt
  (`numTemporaryLockouts: 1`).

## Offen (bewusst)

- CSP-Nonces für Next.js statt `'unsafe-inline'` (braucht dynamisches Rendering pro Anfrage)
- Abnahme der Edge-Header (HSTS) und der Cloudflare-Rate-Limit-Regel auf STAGING/PROD mit der Prod-Vorbereitung (Phase 31)
