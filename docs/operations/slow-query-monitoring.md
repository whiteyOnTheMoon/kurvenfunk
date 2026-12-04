# Slow-Query-Monitoring (Phase 27.261)

## Konfiguration

`compose.yml` startet PostgreSQL mit:

| Einstellung | Wert | Zweck |
| --- | --- | --- |
| `shared_preload_libraries` | `pg_stat_statements` | Statistik je normalisierter Abfrage (Konstanten als `$n`) |
| `pg_stat_statements.track` | `top` | nur Abfragen der Anwendung, keine internen Funktionsaufrufe |
| `log_min_duration_statement` | `500` | jede Abfrage über 500 ms landet im Datenbank-Log |
| `log_parameter_max_length` | `0` | **keine** Parameterwerte im Log (Kommentare, Nicknames …) |
| `log_lock_waits` | `on` | Sperr-Wartezeiten über `deadlock_timeout` (1 s) werden geloggt |

Die Migration `20261204150000_phase27_261_pg_stat_statements` legt die Extension in der App-Datenbank an.
Die Änderung an `command` startet den PostgreSQL-Container beim nächsten Deploy einmal neu, was einige
Sekunden Unterbrechung bedeutet.

## Auswertung

- **Admin → System** zeigt die zehn Abfragen mit der höchsten durchschnittlichen Laufzeit seit dem letzten
  Datenbankstart (Aufrufe, Ø ms, Max ms). Werte über 500 ms sind rot markiert. Die Anzeige enthält nur
  normalisierte Abfragen ohne Werte.
- Das Datenbank-Log (`docker compose logs postgres`, rotiert mit 10 MB × 5) enthält die Zeilen
  `duration: … ms execute …`. Prisma sendet Werte als Bind-Parameter, und diese werden nicht protokolliert.
- Statistik zurücksetzen, etwa nach einer Optimierung:
  `docker compose exec postgres psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c 'SELECT pg_stat_statements_reset()'`

Die Alarmierung (Telegram/Mail) bei dauerhaft langsamen Abfragen kommt mit dem Monitoring in Phase 29.
