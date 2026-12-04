# Datenschutz: Klassifizierung, Minimierung und Aufbewahrung (Phase 26, 246–249)

Stand: 2026-12-04. Die Fristen hat der Betreiber am 2026-12-03 als Standard
festgelegt. Die rechtliche Prüfung (DSGVO, österreichisches Recht) durch den
Betreiber steht noch aus. Wer Fristen ändert, passt dieses Dokument und
`apps/worker/src/privacy/retention-policy.ts` gemeinsam an.

## 246 – Datenklassifizierung

| Klasse | Daten | Ort | Zugriff |
|---|---|---|---|
| **Öffentlich** | Veröffentlichte Artikel, Vereine, Spiele, Tabellen, öffentliche Forenthemen und Kommentare, Nicknames | PostgreSQL, Meilisearch (nur Teilfelder) | alle |
| **Konto (personenbezogen)** | E-Mail, Passwort-Hash, Login-Verknüpfungen (Google), Sitzungen | **nur Keycloak** | Betroffene; Admin lesend über view-users-Client |
| **Profil (personenbezogen)** | Nickname, Anzeigename, Bio, Avatar, Fan-Typ, Lieblingsverein, Rollen, Status | PostgreSQL (`User`, `Profile`, `UserRoleAssignment`) | Betroffene; Admin |
| **Nutzungsdaten** | Abos, Lesestände, Reaktionen/Votes, Benachrichtigungen und Einstellungen | PostgreSQL | Betroffene |
| **Moderation (sensibel)** | Meldungen, Karten, Sanktionen, Einsprüche, interne Notizen | PostgreSQL | Moderation/Admin; Betroffene sehen eigene Karten und Sanktionen ohne interne Notizen |
| **Sicherheit (sensibel)** | IP-Hashes (HMAC, versionierter Schlüssel) in `IPBlock`, Rate-Limit-Zähler, Audit-Log | PostgreSQL, Redis | SUPERADMIN (IP); Admin (Audit ohne Freitext/Metadaten) |
| **Betrieb** | Container-Logs (strukturiert, ohne Secrets, ohne Roh-IPs), Backups | VPS | Betreiber |

## 247 – Datenminimierung (Ist-Stand)

- **Keine E-Mail-Adressen in Kurvenfunk.** Benachrichtigungs-Mails und die
  Admin-Benutzersuche lesen die verifizierte Adresse live aus Keycloak
  (Client mit ausschließlich `view-users`).
- **Keine Roh-IP-Adressen.** IPs werden nur als HMAC mit versioniertem
  Schlüssel gespeichert und nur dort, wo sie für Sperren nötig sind (`IPBlock`).
  Rate-Limit-Schlüssel in Redis laufen nach höchstens 30 Minuten ab.
- **Suchindex nur mit öffentlichen Feldern:** keine Artikeltexte, Autoren oder
  User-IDs, keine Forenbeiträge.
- **Audit-Viewer und Moderationsverlauf** geben weder Freitext noch Metadaten
  noch Netzwerkdaten aus.
- **Container-Logs** werden rotiert (`json-file`, 5 × 10 MB je Dienst). Damit
  bleiben Betriebsdaten begrenzt und alte Logs verschwinden automatisch.
- Pflichtangaben bei der Registrierung beschränken sich auf das, was Keycloak
  für den Login braucht. Profilfelder sind freiwillig.

## 248 – Aufbewahrung IP-bezogener Daten

| Was | Zweck | Frist | Umsetzung |
|---|---|---|---|
| IP-Hash einer beendeten IP-Sperre | Wiederholungstäter erkennen, Sperre durchsetzen | **30 Tage nach Ende** (Deaktivierung oder Ablauf) | Hash und interne Notiz werden mit `PURGED` überschrieben |
| Datensatz der beendeten IP-Sperre (ohne Hash) | Nachvollziehbarkeit | 2 Jahre nach Ende | wird gelöscht |
| Aktive IP-Sperre | Schutz der Plattform | solange aktiv | unverändert |
| Rate-Limit-Zähler, Eskalationsfenster (Redis) | Missbrauchsschutz | ≤ 30 Minuten | Redis-TTL |

## 249 – Aufbewahrung von Moderationsdaten

| Was | Frist | Umsetzung |
|---|---|---|
| Beendete Karten (abgelaufen oder widerrufen) | **2 Jahre nach Ende** | gelöscht samt zugehöriger Einsprüche |
| Beendete Sanktionen | **2 Jahre nach Ende** | gelöscht samt zugehöriger Einsprüche |
| Aktive Karten und Sanktionen (z. B. dauerhafte Sperre) | solange aktiv | unverändert, unabhängig vom Alter |
| Audit-Log | **3 Jahre** ab Ereignis | gelöscht; Verweise auf gelöschte Karten werden vorher automatisch geleert |

Der Worker führt das täglich um **03:20 Uhr (Europe/Vienna)** über die
`cleanup`-Queue aus (`PrivacyRetentionService`). Pro Lauf ist die Arbeit
begrenzt; was übrig bleibt, erledigt der nächste Lauf. Ein Lauf ist idempotent.
Der Abnahmetest `apps/worker/test/phase26-retention.e2e.cjs` läuft in der CI
gegen echtes PostgreSQL.

## 250 – Datenexport (Auskunft nach Art. 15/20 DSGVO)

- `GET /api/v1/privacy/me/export` liefert für den angemeldeten Account eine JSON-Datei
  (`format: kurvenfunk-data-export`, `version: 1`). Der Button dafür liegt unter
  Einstellungen → Datenschutz.
- Inhalt:
  - Account: ID, E-Mail aus dem Token, Nickname, Status, Rollen, Fan-Präferenz
  - Profil
  - Benachrichtigungseinstellungen und -verlauf
  - Kommentare, Forenthemen und -beiträge, Artikel, Reaktionen
  - Forum-Abos
  - Eigene Meldungen, erhaltene Karten und Sanktionen (Grund und Nachricht an den Nutzer), eigene Einsprüche
- Nicht enthalten, weil es Dritte oder die Plattform schützt:
  - interne Moderationsnotizen
  - Identität von Moderatoren und Meldenden
  - IP-Daten
  - Audit-Log
  - Keycloak-Subject
- Begrenzung:
  - höchstens 10 000 Einträge pro Sammlung, mit `truncated`-Kennzeichen
  - ein Export pro Account alle 5 Minuten (Redis, schlägt geschlossen fehl)
  - `Cache-Control: no-store`
- Gesperrte Accounts (BANNED) haben keinen API-Zugang. Ihre Auskunft läuft über den Kontakt
  oder Support und wird manuell mit demselben Export erstellt.

## 251 – Accountlöschung

- `POST /api/v1/privacy/me/deletion` mit `{ "confirmation": "<Nickname>" }`. Accounts ohne Nickname bestätigen
  mit `LÖSCHEN`. Der Button liegt unter Einstellungen → Datenschutz.
- Ablauf in einer Datenbanktransaktion:
  1. Der User-Datensatz wird zum anonymen Platzhalter: Nickname, Lieblingsverein und Fan-Präferenz werden entfernt,
     `deletedAt` wird gesetzt, und das Keycloak-Subject wird durch `deleted:<sha256(subject)>` ersetzt.
  2. Profil, Rollen, Reaktionen, Forum-Abos, Lesestände, Benachrichtigungen (samt Outbox) und
     Benachrichtigungseinstellungen werden gelöscht.
  3. Ein Audit-Eintrag `ACCOUNT_DELETED` wird ohne Grund und ohne Metadaten geschrieben.
  4. Zuletzt löscht der Keycloak-Dienstaccount (`manage-users`, derselbe wie für den Session-Widerruf)
     die Identität, womit auch alle Sessions enden. Lehnt Keycloak ab, wird alles zurückgerollt (503).
- Bleibt erhalten, angezeigt als „Gelöschter Benutzer“:
  - Kommentare, Forenthemen und -beiträge
  - eigene Meldungen und Einsprüche
  - erhaltene Karten und Sanktionen; diese löscht der Aufbewahrungs-Job nach Ablauf der Fristen
- Ein noch gültiges Access-Token kann den Account nicht neu anlegen: Die Nutzer-Synchronisierung erkennt den
  Platzhalter am Hash und antwortet mit 401 `ACCOUNT_DELETED`. Eine neue Registrierung bei Keycloak erhält ein
  neues Subject und damit einen neuen, leeren Account.
- Accounts mit Team-Rolle (Moderation, Redaktion, Administration) können sich nicht selbst löschen (409), damit
  kein Teamzugang versehentlich verschwindet. Die Rolle wird zuerst entzogen.
- Gesperrte Accounts haben keinen API-Zugang. Ihre Löschung läuft über den Support.
- Voraussetzung pro Umgebung: Der Session-Revoker-Client ist eingerichtet
  (`infrastructure/scripts/keycloak/configure-session-revoker.sh`). Ohne ihn antwortet die Löschung mit 503.

## Browser-Speicher (27.262)

- Tokens liegen nur im Arbeitsspeicher der Seite, nie in `localStorage` oder Cookies.
- Cookie `kf_session_hint=1` (erstanbieterseitig, `SameSite=Lax`, 400 Tage): gesetzt beim Login, gelöscht
  beim Logout oder wenn Keycloak keine Sitzung mehr meldet. Enthält keine Kennung; es steuert nur, ob die
  Seite beim Laden die bestehende Anmeldung prüft. Technisch notwendig für den Login-Dienst, daher kein
  Einwilligungsbanner nötig; in der Datenschutzerklärung aufführen.

## Offene Punkte (Vorschläge, noch nicht umgesetzt)

- **Benachrichtigungen:** Vorschlag: gelesene Benachrichtigungen nach
  12 Monaten löschen. Bisher gibt es dafür keine Frist.
- **Meldungen (`ModerationReport`)** ohne Karte oder Sanktion: Vorschlag:
  2 Jahre nach Abschluss.
- **Backups:** `infrastructure/scripts/backup/rotation.sh` behält
  standardmäßig 7 tägliche, 4 wöchentliche und 6 monatliche Sicherungen.
  Gelöschte Daten können also bis zu **rund 6 Monate** in Backups
  weiterbestehen. Das sollte in der Datenschutzerklärung stehen.
- Datenexport (250) und Accountlöschung (251) folgen in eigenen PRs.
