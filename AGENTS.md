# AGENTS.md – Arbeitsregeln für Coding-Agenten

Kurze, verbindliche Einstiegsseite für Agenten (Codex, Claude Code u. a.) und
Menschen. Details stehen in den verlinkten Quellen; bei Widerspruch gilt der
Masterplan, danach diese Datei.

## Quellen

- **Masterplan v1.1** (Anforderungen 001–334, Phasen 01–36, Core Rules,
  Definition of Done, Meilensteine M1–M16):
  [`docs/product/MASTERPLAN.md`](docs/product/MASTERPLAN.md), Original:
  [`docs/product/Kurvenfunk-Master-Project-Plan-v1.1.pdf`](docs/product/Kurvenfunk-Master-Project-Plan-v1.1.pdf).
  Die Statusmarker im Masterplan („✅ TODO“) sind **nicht** der aktuelle Stand.
- **Ist-Stand und Audit:** [`docs/audits/2026-10-22/AUDIT.md`](docs/audits/2026-10-22/AUDIT.md),
  [`STATUSMATRIX.md`](docs/audits/2026-10-22/STATUSMATRIX.md),
  [`docs/audits/verification-001-174-2026-10-22/`](docs/audits/verification-001-174-2026-10-22/).
- **Planung:** [`ROADMAP.md`](docs/audits/2026-10-22/ROADMAP.md),
  [`AGENTENPAKETE.md`](docs/audits/2026-10-22/AGENTENPAKETE.md),
  [`MEILENSTEINE.md`](docs/audits/2026-10-22/MEILENSTEINE.md).
- **Programm-Tracking:** GitHub-Epic #8 und die Phasen-Issues.

## Git-Workflow

- Basis ist immer der aktuelle `develop`. Arbeit auf eigenem Branch
  (`feature/*`, `fix/*`, `chore/*`, `docs/*`), PR **gegen `develop`**.
- Kein direkter Commit auf `develop` oder `main`. Kein Force-Push auf fremde Branches.
- Kleine, fachlich abgeschlossene PRs: eine Aufgabe bzw. ein Befund pro PR,
  Masterplan-ID(s) im Titel oder in der Beschreibung.
- Branches nach dem Merge löschen, sofern sie nicht mehr gebraucht werden.

## Qualität und Nachweise

- Jede Änderung mit positiven **und** negativen Tests (Rechte, Status
  ACTIVE/LIMITED/BANNED, Fehlerfälle). Nachweise im PR nennen: Befehle,
  Ergebnisse, CI-Lauf.
- Vor dem PR lokal: `pnpm format:check`, `pnpm turbo lint typecheck test build`;
  bei Datenbank-/HTTP-Änderungen zusätzlich `pnpm --filter api test:e2e`
  (isoliertes PostgreSQL/Redis/MinIO per Docker).
- Keine vorzeitige DONE-Markierung: verbleibende Lücken zur Definition of Done
  im PR bzw. Issue ausdrücklich benennen.

## Sicherheit und Freigaben

- **Keine Secrets** in Code, Logs, Issues oder PRs. Keine echten Benutzerdaten
  als Testziele; nur synthetische, wieder entfernte Testdaten.
- **Kein Merge und kein Deployment durch Agenten.** Ein Merge nach `develop`
  deployt per GitHub Actions automatisch auf DEV; Merge nur nach grüner CI und
  menschlicher Freigabe.
- STAGING und PRODUCTION nur nach separater, ausdrücklicher Freigabe.
- Keine Schutzmechanismen umgehen oder abschalten (IP-Guards, Feature-Flags,
  Header-Spoofing), auch nicht für Tests auf DEV.
- Destruktive Operationen (Resets, Löschungen, Branch-Bereinigung) nur mit
  ausdrücklicher Freigabe im jeweiligen Issue.
  Ausgeführt werden sie nur über den manuellen Workflow „DEV operations“
  ([`docs/operations/dev-operations.md`](docs/operations/dev-operations.md)),
  nie über Marker in Commit-Messages.
