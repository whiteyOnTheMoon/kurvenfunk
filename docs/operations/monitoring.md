# Monitoring (Phase 29, 272–278)

Ein eigener Container `monitor` je Umgebung (gleiches Image wie der Worker, Prozess
`dist/monitoring/main.js`) prüft jede Minute die Umgebung und meldet Probleme per **Telegram** und
**E-Mail**. Er läuft getrennt vom Worker, damit ein abgestürzter Worker gemeldet wird.

## Was geprüft wird

| Aufgabe | Prüfung                                                                                         | Warnung / kritisch                                                  |
| ------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| 272 API | `GET /api/v1/health/ready`, Web, Keycloak, Meilisearch erreichbar; Antwortzeit; 5xx-Anteil       | > 1500 ms bzw. > 5 % 5xx (ab 20 Anfragen) / nicht erreichbar oder 5xx |
| 273 Worker | je Queue: wartend, aktiv, erledigt, fehlgeschlagen, verzögert; verbundene Worker             | ≥ 200 wartend oder ≥ 5 neue Fehler / ≥ 2000 wartend oder kein Worker |
| 274 Import | letzter erfolgreicher Import, Fehlschläge, Dead-Letter                                        | ≥ 3 Fehlschläge/h, Dead-Letter in 24 h, optional zu alt               |
| 275 Moderation | Meldungen, IP-Sperren, rote Karten pro Stunde                                            | ≥ 30 Meldungen, ≥ 10 IP-Sperren oder ≥ 5 Rote pro Stunde             |
| 276 CPU/RAM | Load (5 min) je Kern, freier Arbeitsspeicher des VPS                                       | Load/Kern ≥ 1,5 / ≥ 3; RAM frei ≤ 10 % / ≤ 5 %                      |
| 277 Disk | Belegung der eingebundenen Pfade; PostgreSQL- und Meilisearch-Größe im Tagesbericht            | ≥ 80 % / ≥ 90 %                                                      |
| 278 Backup | neuestes fertiges Backup (ohne `.tmp`) je Art: Alter und Größe                               | – / älter als 26 h, < 1 KB, fehlt oder Verzeichnis nicht lesbar     |

Alle Schwellen sind per Umgebungsvariable `MONITOR_*` änderbar (siehe `monitor.config.ts`).

**Tagesbericht** um 08:00 (Europe/Vienna): alle auffälligen Prüfungen, Queues, Moderation der letzten
24 h (inkl. Einsprüche und Anteil stattgegebener = Fehlalarme), Datenbank-, Index-, Platten- und
Backup-Stand, CPU/RAM. Bleibt der Bericht aus, läuft der Monitor nicht.

## Meldungen

- Eine Meldung, wenn eine Prüfung schlechter wird (ok → Warnung → kritisch).
- Erinnerung alle 6 h, solange sie schlecht bleibt (`MONITOR_REMINDER_HOURS`).
- Eine Entwarnung, wenn sie wieder ok ist, mit Dauer.
- Mehrere Meldungen derselben Minute kommen gebündelt in einer Nachricht.
- Der Zustand liegt in Redis (`kurvenfunk:monitor:<UMGEBUNG>:*`); ein Neustart wiederholt nichts.
- Kann kein Kanal zustellen, wird die Meldung in der nächsten Minute erneut versucht.

## Einrichtung

### 1. Telegram-Bot

1. In Telegram `@BotFather` → `/newbot` → Token notieren.
2. Dem neuen Bot eine Nachricht schreiben, dann
   `https://api.telegram.org/bot<TOKEN>/getUpdates` öffnen und `message.chat.id` notieren.
3. In der privaten `.env.<umgebung>` (Rechte `0600`):

```dotenv
MONITOR_TELEGRAM_BOT_TOKEN=<token>
MONITOR_TELEGRAM_CHAT_ID=<chat-id>
```

### 2. E-Mail

Die Monitor-Mail nutzt dieselben Zugangsdaten wie Keycloak/Benachrichtigungen (`MAIL_M365_*` bzw.
`MAIL_SMTP_*`), aber einen eigenen Schalter, damit DEV-Benachrichtigungen in Mailpit bleiben und
Alarme trotzdem ankommen:

```dotenv
MONITOR_MAIL_TO=<deine-adresse>
MONITOR_MAIL_TRANSPORT=microsoft365
```

### 3. API-Zähler

```dotenv
MONITORING_TOKEN=<openssl rand -hex 32>
```

Ohne Token gibt es `GET /api/v1/health/traffic` nicht (404), der 5xx-Anteil wird dann nicht geprüft.

### 4. Server-Prüfungen

CPU/RAM gehören zum ganzen VPS. `MONITOR_HOST_CHECKS=true` nur in **einer** Umgebung setzen (bis PROD
läuft: DEV, danach PROD). Platten: DEV prüft das Dateisystem des Projektordners, STAGING/PROD das von
`/home/ap/www/kurvenfunk/data/<umgebung>/backups` (eingebunden nur lesend).

### 5. Backups planen (278)

Einmal je Umgebung auf dem VPS aus dem Checkout dieser Umgebung:

```bash
sudo infrastructure/scripts/backup/install-timer.sh production
```

Das legt `kurvenfunk-backup-production.timer` an: täglich 03:15 (bis 10 min zufällig verzögert)
PostgreSQL- und Keycloak-Backup, danach Rotation (nur nach erfolgreichem Lauf). Status:
`systemctl status kurvenfunk-backup-production.service`. Der Monitor meldet kritisch, wenn 26 h kein
neues Backup erscheint.

### 6. Starten

Der Dienst `monitor` steht in `compose.yml` und startet mit jedem Deploy. Ohne `MONITOR_ENVIRONMENT`
(gesetzt durch die Overlays) startet er nicht. Prüfen:

```bash
docker compose -p kurvenfunk-dev logs --tail 20 monitor
```

Jede Minute erscheint `Monitor tick` mit der Liste auffälliger Prüfungen.

## Grenzen

- Ist der ganze VPS oder Docker ausgefallen, kann der Monitor nichts melden. Dafür ist der
  ausbleibende Tagesbericht das Signal; zusätzlich empfiehlt sich ein externer Ping auf die
  öffentliche Health-URL (z. B. Cloudflare Health Checks).
- Upload-Speicher (MinIO/R2) wird nicht gemessen; R2 hat kein festes Limit.
