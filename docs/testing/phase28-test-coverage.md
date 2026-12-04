# Testabdeckung Phase 28 (263–271)

Stand 2026-12-04. Zuordnung jedes Testfalls aus dem Masterplan zu den Tests, die ihn in CI ausführen.
„E2E“ heißt: echte HTTP-Aufrufe gegen die NestJS-App mit wegwerfbarem PostgreSQL 17 und Redis 7.4
(`apps/api/test/run-e2e.cjs`, Job `e2e-isolated` in `ci.yml`). „Browser“ heißt: Chromium via Playwright.

## 263 – Unit Tests

| Fall                | Tests                                                                                                     |
| ------------------- | --------------------------------------------------------------------------------------------------------- |
| Permission System   | `api/src/modules/permissions/*.spec.ts` (Service, Guard, Modul, Artikel-Freigabe)                          |
| ACTIVE/LIMITED/BANNED | `api/src/modules/auth/account-status.guard.spec.ts`, `account-status-integration.spec.ts`               |
| drei Gelbe → Rot    | `api/src/modules/moderation/yellow-card-counter.spec.ts`, `moderation.service.spec.ts`                     |
| direkte Rote        | `api/src/modules/moderation/direct-red-card.service.spec.ts`                                             |
| Club Matching       | `worker/src/services/news-club-matching.service.spec.ts`, `news-competition-matching`, `news-match-matching` |
| News Ranking        | `api/src/modules/articles/articles.service.spec.ts` (priorisierte Startseite)                            |
| Tabellenberechnung  | `api/src/modules/standings/standing-calculator.spec.ts`, `validation/src/standing-calculation.spec.ts`   |

Unit-Tests laufen in `pnpm turbo test` (CI-Job `quality`).

## 264 – Integration Tests

| Fall       | Tests                                                                                                    |
| ---------- | -------------------------------------------------------------------------------------------------------- |
| PostgreSQL | alle `apps/api/test/*.e2e-spec.ts` (Migrationen werden je Lauf frisch angewendet)                          |
| Prisma     | dieselben Suiten, u. a. Transaktionen/Sperren in `phase20-sanctions`, `news-autopublish-atomic`            |
| Redis      | `phase27-read-cache`, `phase20-temporary-ip-blocks` (Rate-Limit-Zähler), `phase26-export` (Sperrfrist)     |
| BullMQ     | `apps/worker/test/phase21-201-real-queue.e2e.cjs` (echte Queue), `phase26-retention.e2e.cjs`               |

## 265 – Auth Tests

| Fall                 | Tests                                                                                     |
| -------------------- | ----------------------------------------------------------------------------------------- |
| E-Mail Register      | Browser `phase28-keycloak-account.browser.cjs` (echter Keycloak 26.6.3 + Mailpit)         |
| Verification         | dto. (Mail-Link) und E2E `phase28-user-flow` (unbestätigte E-Mail → 401)                  |
| Login                | Browser `keycloak-login.browser.cjs` (echter Keycloak), `phase28-keycloak-account`        |
| Google Login         | **manuell** auf DEV/STAGING (echtes Google-Konto nötig); Account-Linking per `configure-account-linking.sh` |
| Onboarding           | E2E `onboarding-community`, `phase28-user-flow`                                           |
| Nickname             | dto. (vergeben/frei, Pflicht vor Schreibzugriffen)                                        |
| Club Selection       | E2E `phase28-user-flow`                                                                   |
| Neutral Selection    | E2E `onboarding-community`, `phase28-user-flow`                                           |
| Logout               | Browser `auth-provider.browser.cjs`, `role-login-menu.browser.cjs`                        |
| Reset                | Browser `phase28-keycloak-account.browser.cjs` (Mail-Link, altes Passwort ungültig)       |

## 266 – Moderation Tests

| Fall           | Tests                                                                                   |
| -------------- | --------------------------------------------------------------------------------------- |
| 1x/2x/3x Gelb → Rot | E2E `phase28-moderation-flow` (Zähler, Warntext, automatische Rote, Audit, Outbox) |
| direkt Rot     | E2E `phase20-sanctions` (Task 180)                                                      |
| LIMITED        | E2E `phase20-sanctions` (Rechtematrix Task 179)                                         |
| LIMITED Ablauf | E2E `phase20-sanctions` (ACTIVE nach Ablauf), `phase20-expiration-worker`               |
| BANNED         | E2E `phase20-sanctions`, `phase28-moderation-flow` (alter Token → 403 ACCOUNT_BANNED)    |
| Session Revoke | E2E `phase28-moderation-flow` (Keycloak-Logout aufgerufen), `keycloak-session-revoker.spec` |
| IP Block       | E2E `phase20-temporary-ip-blocks`, `phase20-manual-ip-ban`, `phase20-red-card-ip-protection` |

## 267 – Personalization Tests

| Fall                       | Tests                                                                     |
| -------------------------- | ------------------------------------------------------------------------- |
| Neutral → Standard Theme   | `web/src/features/personalization/club-theme.spec.mjs` (Default-Theme)    |
| Vereinsfan → Vereins-Theme | `club-theme.spec.mjs` (Farben, Kontrast), E2E `phase28-user-flow` (Farben) |
| Club News priorisiert      | E2E `phase28-user-flow` (ältere Vereinsmeldung steht oben)                |
| Clubwechsel                | E2E `phase28-user-flow`                                                   |
| Neutralwechsel             | E2E `phase28-user-flow`                                                   |

## 268 – Import Tests

E2E `import-review-draft`, `import-review-http`, `news-autopublish-atomic`; Worker-Specs für Provider,
Normalisierung, Duplikate, Validierung, Dead-Letter und Scheduler (`apps/worker/src/**`).

## 269 – Sports Tests

E2E `phase21-club-management`, `-competition-management`, `-season-management`, `-match-management`,
`-match-results`, `-standings`, `-standings-calculation`; Worker `phase21-201-real-queue`.

## 270 – E2E User Flow

- **E-Mail-User**: Browser `phase28-keycloak-account` (Register → Verification-Mail → Verify → Login) und
  daran anschließend E2E `phase28-user-flow` (Nickname → Verein/Neutral → Startseite → Kommentar).
- **Google-User**: wie oben ab „User wird angelegt“ (identisch nach dem Keycloak-Token); der Google-Login
  selbst bleibt eine manuelle Abnahme.

## 271 – E2E Moderation Flow

E2E `phase28-moderation-flow`: Kommentar → Meldung → Moderator entfernt und schließt die Meldung →
Gelbe Karte → Benachrichtigung → weitere Verstöße → dritte Gelbe → Rot → BANNED → Session Revoke →
alter Token abgewiesen.

## Bewusste Grenzen

- Google-Login wird nicht automatisiert, weil dafür ein echtes Google-Konto mit Zwei-Faktor nötig wäre.
- Die Browser-Tests für die App selbst nutzen einen Keycloak-Mock; nur `keycloak-login` und
  `phase28-keycloak-account` sprechen mit einem echten Keycloak.
