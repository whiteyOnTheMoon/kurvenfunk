# Query-Budget bei Produktionsvolumen (Phase 27.259/260)

`infrastructure/tests/perf/run-query-budget.sh` startet eine Wegwerf-Datenbank und füllt sie mit
`seed-volume.sql`. Danach misst das Skript die heißen Lese-Endpunkte gegen die gebaute API. Es schlägt fehl,
sobald ein Endpunkt sein p50-Budget von 150 ms überschreitet (`QUERY_BUDGET_MS`) oder mit einem Fehler
antwortet. Die CI führt es wöchentlich, auf Knopfdruck und bei Änderungen an Schema oder heißen Abfragen
aus (`phase27-query-budget.yml`).

## Datenvolumen (synthetisch, „perf-“-Präfix)

5 000 Nutzer, 12 Vereine, 30 000 Artikel, 300 000 Kommentare, 110 000 Reaktionen, 12 000 Forenthemen,
300 000 Forenbeiträge und 200 000 Benachrichtigungen. Bewusste Hotspots: ein Artikel mit 20 000 Kommentaren,
ein Thema mit 20 000 Beiträgen und ein Nutzer mit 20 000 Benachrichtigungen.

## Ergebnis (2026-12-04, lokal, p50 von 6 warmen Aufrufen)

| Endpunkt | vorher | nachher |
| --- | --- | --- |
| Artikelliste (alle / Verein / Wettbewerb) | 6–7 ms | 6 ms |
| Artikel per Slug | **92 ms** | 14 ms |
| Startseite neutral / personalisiert | 4–6 ms | 3–6 ms |
| Kommentare neueste (Hotspot) | 8 ms | 6 ms |
| Kommentare beliebt (Hotspot, 20 000 Kommentare) | **104 ms** | 37 ms |
| Forenthemen, Themenseite (Hotspot) | 6–7 ms | 5–6 ms |
| Benachrichtigungen, Ungelesen-Zähler (Hotspot) | 5 ms | 5–6 ms |
| eigenes Profil | 7 ms | 6 ms |

## Behobene Ursachen

1. **Artikel per Slug**: Ein Prisma-`_count` mit Filter hat die Kommentare *aller* Artikel aggregiert und
   erst danach verbunden, weil der Slug keine Gleichheit auf der gruppierten Spalte ist. Die Kosten wuchsen
   mit der Gesamtzahl der Kommentare. Jetzt läuft ein eigener `count` je Artikel über den vorhandenen Index.
2. **Beliebte Kommentare**: Der Score entstand aus einem großen Join mit externer Sortierung (100 000+ Zeilen).
   Jetzt summiert eine `LATERAL`-Teilabfrage je Kommentar, und der neue Index
   `Reaction(commentId, type)` (ebenso `Reaction(postId, type)`) ermöglicht reine Index-Scans. Die alten
   Einzelspalten-Indizes sind Präfixe davon und wurden entfernt.

## Bekannte Grenzen

- Die beliebte Sortierung berechnet die Scores pro Seite neu. Bei 20 000 Wurzelkommentaren kostet das etwa
  40 ms pro Seite. Erst deutlich darüber würde sich ein denormalisierter Score am Kommentar lohnen.
- Die Admin-Medienliste nutzt `_count` über Artikel-, Profil- und Vereinsbezüge. Sie ist nur für das Team
  zugänglich und wird beobachtet (Admin → System → langsamste Abfragen).
