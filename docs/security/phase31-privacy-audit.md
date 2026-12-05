# Phase 31.296 – Privacy Audit (Stand 2026-12-05)

Prüfung der Umsetzung aus Phase 20 (IP-Hashing) und Phase 26 (246–251) gegen `develop`. Die Fristen hat der
Betreiber am 2026-12-03 festgelegt. Die juristische Prüfung (DSGVO, DSG, ECG, MedienG) liegt beim Betreiber.
Die Abschnitte „Datenflüsse zu Dritten“ und „Befunde“ sind die Grundlage für die Datenschutzerklärung (299).

## Ergebnis nach Schwerpunkt

| Schwerpunkt | Ergebnis | Nachweis |
| --- | --- | --- |
| IP-Hashing | ok | HMAC-SHA-256 mit versioniertem Schlüssel (≥ 32 Byte) und Domänentrenner (`phase20-ip-hashing.md`). Roh-IPs werden nie gespeichert. Ohne Schlüssel schlägt es geschlossen fehl. Der Hash steht nur in `IPBlock` und wird 30 Tage nach Ende der Sperre mit `PURGED` überschrieben. Rate-Limit-Zähler in Redis leben höchstens 30 Minuten. Das Inventar schlägt bei neuen IP- oder E-Mail-Spalten an. |
| Moderationsdaten | ok | Zugriff nur für Moderation und Admin. Betroffene sehen eigene Karten und Sanktionen ohne interne Notizen. Der Audit-Viewer zeigt weder Freitext noch Metadaten noch Netzdaten. Beendete Karten und Sanktionen werden nach 2 Jahren gelöscht, das Audit-Log nach 3 Jahren (`phase26-retention.e2e.cjs`). |
| Accountlöschung | ok | Platzhalter statt Nutzerdaten, persönliche Tabellen werden gelöscht, dann wird die Keycloak-Identität gelöscht. Lehnt Keycloak ab, wird alles zurückgerollt. Ein altes Token kann den Account nicht wiederbeleben. Teamkonten müssen erst ihre Rolle abgeben. |
| Datenexport | ok, **ergänzt** | JSON nach Art. 15/20. **Neu:** Lesestände im Forum (`forumReadStates`) fehlten und sind jetzt enthalten. Interne Notizen, Moderatoren- und Melder-Identität, IP-Daten und Audit-Log bleiben bewusst draußen. |
| Retention | ok, mit offenen Vorschlägen | Der Worker läuft täglich um 03:20 (Europe/Vienna), begrenzt pro Lauf und idempotent. Keycloak-Login-Ereignisse (mit IP) verfallen nach 30 Tagen. Siehe offene Punkte. |

## Neue automatische Prüfung: `infrastructure/tests/security/privacy-inventory.mjs`

Die Prüfung läuft in der CI und braucht keine Datenbank. Sie liest `schema.prisma`, `data-export.ts` und
`account-deletion.service.ts`.

- **Jede** Relation einer Tabelle zu `User` (aktuell 35) braucht eine Entscheidung. Entweder ist die Person
  die betroffene Person (`subject`, 20 Relationen), oder sie hat als Teammitglied gehandelt (`team`, 15).
- Für `subject` gilt:
  - Der Export muss die Daten lesen (`database.<tabelle>.findMany`). Ein Ausschluss braucht eine Begründung.
  - Die Löschung muss sie löschen (`tx.<tabelle>.deleteMany`). Ein Behalten braucht eine Begründung.
- Die Prüfung schlägt auch fehl, wenn der Platzhalter Nickname, Lieblingsverein, Fan-Präferenz oder
  Keycloak-Subject nicht ersetzt.
- Spalten, deren Name nach IP, E-Mail, Telefon oder Geburtsdatum aussieht, müssen geprüft sein. Derzeit ist das
  nur `IPBlock.ipHash`.

Damit kann keine neue Tabelle mit Personenbezug unbemerkt am Export oder an der Löschung vorbeigehen.

### Entscheidungen (Kurzfassung)

| Daten | Export | Bei Löschung |
| --- | --- | --- |
| Profil, Rollen, Lieblingsverein | ja | gelöscht |
| Reaktionen/Stimmen, Abos, Lesestände | ja | gelöscht |
| Benachrichtigungen und Einstellungen | ja | gelöscht |
| Kommentare, Forenthemen und -beiträge, Artikel | ja | bleiben als „Gelöschter Benutzer“ (öffentliche Diskussion) |
| Eigene Meldungen, Einsprüche | ja | bleiben bis zum Ablauf der Fristen |
| Erhaltene Karten und Sanktionen | ja | bleiben 2 Jahre nach Ende |
| Meldungen gegen die Person | nein (schützt Meldende) | bleiben |
| Audit-Log | nein (Sicherheitsprotokoll) | bleibt 3 Jahre |
| Handlungen als Teammitglied | nein | bleiben, verknüpft mit dem Platzhalter |

## Datenflüsse zu Dritten (für die Datenschutzerklärung)

| Dienst | Zweck | Daten |
| --- | --- | --- |
| Cloudflare (Tunnel, CDN, WAF) | Auslieferung, Schutz vor Angriffen | IP, Anfrage-Metadaten (Auftragsverarbeitung) |
| Cloudflare R2 (falls aktiviert) | Bildspeicher | hochgeladene Bilder ohne Metadaten |
| Microsoft 365 / Exchange Online | Versand von Bestätigungs- und Benachrichtigungs-Mails | E-Mail-Adresse, Mailinhalt |
| Google (nur bei „Mit Google anmelden“) | Login | Google-Konto-Kennung, E-Mail |
| Telegram (nur Betreiber) | Monitoring-Alarme | keine Nutzerdaten |
| VPS-Hoster (**vom Betreiber einzutragen**) | Hosting | alle Daten |

Keine Analyse-, Werbe- oder Tracking-Dienste, keine Einbettungen von Dritten, keine Cookies außer
`kf_session_hint` (technisch notwendig, ohne Kennung) und den Keycloak-Sitzungscookies auf der Login-Domain.

## Befunde und Maßnahmen

| # | Befund | Maßnahme |
| --- | --- | --- |
| P1 | Lesestände im Forum fehlten im Export | behoben (`data-export.ts`, E2E-Test) |
| P2 | Neue Tabellen konnten Export und Löschung unbemerkt umgehen | behoben: `privacy-inventory.mjs` in der CI |
| P3 | Gelesene Benachrichtigungen haben keine Frist | offen, Vorschlag: 12 Monate (Betreiberentscheidung) |
| P4 | Erledigte Meldungen ohne Karte oder Sanktion haben keine Frist | offen, Vorschlag: 2 Jahre nach Abschluss |
| P5 | Gelöschte Daten bleiben bis zu ~6 Monate in Backups | in der Datenschutzerklärung offenlegen |
| P6 | Keycloak-Admin-Ereignisse haben keine eigene Frist | Vorschlag: wie Audit-Log 3 Jahre oder kürzer; mit P3/P4 entscheiden |
| P7 | Auskunft und Löschung gesperrter Accounts laufen manuell | Kontaktadresse in Datenschutzerklärung und Impressum (Betreiber) |
