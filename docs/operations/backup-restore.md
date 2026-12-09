# Backup und Restore (Phase 31.294)

## Was gesichert wird

| Was | Skript | Wann | Wohin |
| --- | --- | --- | --- |
| PostgreSQL `kurvenfunk` + `keycloak` (custom format), Rollen ohne Passwörter | `backup/postgres.sh` | täglich 03:15 (Timer, `install-timer.sh`) und vor jedem PROD-Deploy | `/home/ap/www/kurvenfunk/data/<env>/backups/postgres/<zeit>/` |
| Keycloak-Realm-Export (JSON, Benutzer getrennt) | `backup/keycloak.sh` | täglich 03:15 | `/home/ap/www/kurvenfunk/data/<env>/backups/keycloak/<zeit>/` |
| Aufbewahrung | `backup/rotation.sh` | nach erfolgreichem Lauf | – |

Der Monitor meldet kritisch, wenn 26 h kein neues Backup erscheint (`docs/operations/monitoring.md`).
**RPO 24 h** (letzte Nacht) – für ein Community-Portal vertretbar; kürzer nur mit WAL-Archivierung.

## Restore-Drill

`backup/restore-drill.sh` spielt ein Backup in **Wegwerf-Container** ein. Laufende Dienste
fasst er nicht an. Danach prüft er:

1. Beide Dumps und `globals.sql` lassen sich ohne Fehler einspielen.
2. Alle Prisma-Migrationen sind abgeschlossen, und keine ist neuer als der Checkout.
3. Zeilenzahlen der Haupttabellen (mit `--expect` gegen die Quelle verglichen).
4. Keycloak startet auf der wiederhergestellten Datenbank und liefert den Realm.
5. Mit `--api-image`: die API antwortet auf `/health/ready` und listet Artikel aus den Daten.

Die Dauer jedes Schritts wird ausgegeben (Wiederherstellungszeit).

**Automatisch:** Workflow *Phase 31 restore drill*, wöchentlich und bei Änderungen an
Migrationen/Backup-Skripten. Er seedet ~1,2 Mio. Zeilen und einen Keycloak-Realm mit Benutzern,
sichert mit dem echten `postgres.sh`, stellt wieder her und vergleicht. Lokal: 48 MB Backup, Restore
inkl. Keycloak und API in ~45 s.

**Auf dem VPS, monatlich mit dem echten letzten Backup:**

```bash
cd ~/www/kurvenfunk/prod
latest="$(ls -1d /home/ap/www/kurvenfunk/data/prod/backups/postgres/2* | tail -1)"
sudo bash infrastructure/scripts/backup/restore-drill.sh "$latest" --api-image kurvenfunk-prod-api
```

Ergebnis (`RESTORE_DRILL: PASS`, Dauer) im Betriebslog festhalten.

## Notfall-Restore einer Umgebung

Nur nach einem erfolgreichen Drill mit genau diesem Backup. Beispiel PROD, Backup-Verzeichnis `$B`:

```bash
cd ~/www/kurvenfunk/prod
C=(docker compose -p kurvenfunk-prod --env-file .env.prod -f compose.yml -f compose.prod.yml)
KC_USER="$(grep '^KEYCLOAK_DB_USER=' .env.prod | cut -d= -f2)"
"${C[@]}" stop web api worker monitor keycloak cloudflared        # Schreibzugriffe stoppen
bash infrastructure/scripts/backup/postgres.sh production          # Ist-Stand sichern
# Anwendung: gehört POSTGRES_USER. Keycloak: gehört dem Keycloak-DB-Benutzer.
for pair in "kurvenfunk:" "keycloak:$KC_USER"; do
  db="${pair%%:*}"; owner="${pair#*:}"
  "${C[@]}" exec -T -e DB="$db" -e OWNER="$owner" postgres sh -c '
    O="${OWNER:-$POSTGRES_USER}"
    dropdb -U "$POSTGRES_USER" --if-exists "$DB" && createdb -U "$POSTGRES_USER" -O "$O" "$DB"' 
  "${C[@]}" exec -T -e DB="$db" -e OWNER="$owner" postgres sh -c '
    O="${OWNER:-$POSTGRES_USER}"
    pg_restore -U "$POSTGRES_USER" -d "$DB" --no-owner --no-acl --role="$O" --exit-on-error' < "$B/$db.dump"
done
"${C[@]}" --profile deployment run --rm migrate                    # neuere Migrationen
"${C[@]}" up -d
bash infrastructure/scripts/prod/runtime-preflight.sh prod
```

Danach den Meilisearch-Index neu aufbauen (`docs/operations/search-index.md`); Redis enthält nur
Caches, Warteschlangen und Rate-Limits und muss nicht wiederhergestellt werden.

## Lücken (Entscheidung offen)

- **Keine Kopie außerhalb des VPS.** Fällt der Server oder sein Datenträger aus, sind Daten und
  Backups weg. Vorschlag: nächtlich verschlüsselt (`age`) in einen eigenen R2-Bucket
  `kurvenfunk-backups` mit eigenem Token, 30 Tage Aufbewahrung.
- **Medien (R2/MinIO) werden nicht gesichert.** R2 ist redundant, schützt aber nicht vor
  versehentlichem Löschen. Vorschlag: R2-Bucket-Versionierung bzw. Lifecycle-Regel oder nächtlicher
  `rclone sync` in den Backup-Bucket.
