# Suchindex (Phase 24, Masterplan 230–232, 235, 236)

PostgreSQL ist die einzige Quelle der Wahrheit. Meilisearch ist ein
abgeleiteter Index, den der Worker jederzeit vollständig neu aufbauen kann.

## Indizes

| Index      | Inhalt                                        | Sichtbarkeit (wie öffentliche API)                                   |
| ---------- | --------------------------------------------- | -------------------------------------------------------------------- |
| `articles` | Titel, Lead, Vereinsnamen, Wettbewerb          | `PUBLISHED`, `publishedAt <= jetzt`, nicht gelöscht                  |
| `clubs`    | Name, Kurzname                                | `active`                                                             |
| `threads`  | Titel, Forum, Verein                          | `OPEN`/`LOCKED`, nicht zusammengeführt, Forum/Kategorie/Verein aktiv |

Es werden nur öffentliche Felder indexiert: keine Artikeltexte, keine
Autoren, keine Nutzer-IDs und keine Forenbeiträge.

## Ablauf

- **Inkrementell (235):** Alle 60 s (`SEARCH_SYNC_INTERVAL_MS`) liest der Worker
  alle seit dem letzten Lauf geänderten Zeilen (mit 2 min Überlappung). Noch
  sichtbare Zeilen werden aktualisiert, nicht mehr sichtbare entfernt. Auch
  Änderungen an Forum, Kategorie, Verein und Vereinszuordnung werden erkannt.
- **Vollständig (236):** Jede Nacht um 03:40 (Europe/Vienna) und beim Start,
  wenn ein Index fehlt. Der Aufbau erfolgt in `<index>_rebuild`, danach wird
  atomar getauscht, es gibt also keinen leeren Index zwischendurch. Endgültig
  gelöschte Zeilen verschwinden spätestens mit diesem Lauf.
- Sync und Rebuild laufen in derselben Queue (`search-index`, Concurrency 1)
  und überschneiden sich daher nie.

## Konfiguration (Worker)

- `MEILI_URL` (Standard `http://meilisearch:7700`)
- `MEILI_MASTER_KEY` – fehlt er, ist die Indexierung deaktiviert (Warnung im
  Log). Der Schlüssel wird nie geloggt.

## Manueller Rebuild

Den Index löschen genügt: Beim nächsten Sync (≤ 60 s) oder Worker-Neustart wird
er automatisch mit Einstellungen neu aufgebaut.
