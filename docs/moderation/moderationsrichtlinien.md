# Moderationsrichtlinien (intern, Phase 31.302)

Stand: 2026-12-05. Gilt für alle mit Rolle MODERATOR, ADMIN oder SUPERADMIN. Die öffentliche Fassung für die
Community ist `/community-richtlinien` (`apps/web/src/content/legal/community-richtlinien.ts`). Beide Texte
müssen zusammenpassen.

## Grundsätze

1. **Verhältnismäßig:** die mildeste Maßnahme, die das Problem löst. Ausnahme sind die Fälle für eine direkte
   rote Karte.
2. **Begründet:** Jede Karte und Sanktion hat eine **Nachricht an die betroffene Person**, die sie sieht und
   exportieren kann. Sie nennt die Regel und den Beitrag, sachlich und ohne Spott. Die **interne Notiz** ist
   nur für das Team: Kontext, Belege, frühere Fälle.
3. **Nach Verhalten, nicht nach Verein oder Meinung:** Fan-Zugehörigkeit spielt keine Rolle. Kritik an
   Kurvenfunk ist kein Verstoß.
4. **Keine eigenen Fälle:** Wer selbst an einem Streit beteiligt oder persönlich angegriffen ist, moderiert
   den Fall nicht und übergibt ihn.
5. **Keine Automatik bei Meldungen:** Jede Meldung prüft ein Mensch. Die Zahl der Meldungen allein ist kein
   Beleg.

## Wer darf was

| Maßnahme | MODERATOR | ADMIN | SUPERADMIN |
| --- | --- | --- | --- |
| Beitrag ausblenden oder löschen, Hinweis | ja | ja | ja |
| Gelbe Karte | ja | ja | ja |
| LIMITED (24 h / 3 / 7 / 30 Tage) | ja | ja | ja |
| Direkte rote Karte (BANNED) | – | ja | ja |
| Einspruch entscheiden | – | ja | ja |
| IP-Sperre | – | – | ja |

Die Rechte setzt die API durch (`permissions.constants.ts`). Die Tabelle beschreibt, was erwartet wird.

## Entscheidungsmatrix

### Hinweis (Beitrag ausblenden oder löschen, keine Karte)

- Erster leichter Verstoß ohne erkennbare Absicht, z. B. Off-Topic, derber Ton ohne Personenbezug oder ein
  einzelner Werbelink von einem sonst unauffälligen Konto
- Beitrag ausblenden, wenn er für die Diskussion nachvollziehbar bleiben soll. Löschen bei rechtswidrigem
  Inhalt oder privaten Daten.

### Gelbe Karte

- Klare Beleidigung oder ein persönlicher Angriff gegen eine Person
- Wiederholter leichter Verstoß nach einem Hinweis
- Abwertende, aber nicht strafbare Pauschalisierungen über Fangruppen
- **Ablauf:** Standard **6 Monate** (`expiresAt` setzen). Ohne Ablauf nur bei schwerem Verstoß knapp unter der
  Schwelle zur roten Karte, mit Begründung in der internen Notiz.
- Die API zählt aktive gelbe Karten. Die zweite erzeugt eine stärkere Benachrichtigung, die dritte aktive
  führt automatisch zu Rot und BANNED (`moderation-automatic-red-card.md`).

### LIMITED

- Mehrere Verstöße in kurzer Zeit, z. B. während eines Spiels, wenn eine Abkühlung wirkt
- Wiederholtes Off-Topic oder Spam von einem echten Konto
- Gezielte Störung einer Diskussion, Provokation ohne Beleidigung
- **Dauer:**
  - 24 h für die Abkühlung am Spieltag
  - 3 Tage beim zweiten Mal
  - 7 Tage bei anhaltendem Muster
  - 30 Tage als letzte Stufe vor Rot
- LIMITED darf nur lesen und abstimmen. Es endet automatisch, und der Worker stellt den Status wieder her.

### Rote Karte (BANNED)

- **Automatisch** bei der dritten aktiven gelben Karte
- **Direkt** (ADMIN oder SUPERADMIN, ohne vorherige Gelbe) bei:
  - Drohung, Gewaltaufruf, Verabredung zu Gewalt
  - Hetze nach Herkunft, Religion, Geschlecht, sexueller Orientierung oder Behinderung; NS-Inhalte
    (Verbotsgesetz)
  - Doxing, also private Daten anderer
  - Spam-, Phishing- und Betrugskonten, Bots
  - Umgehung einer Sperre durch ein weiteres Konto
  - Identitätstäuschung von Team, Vereinen oder Personen des öffentlichen Lebens
- Sitzungen werden beim Bann beendet; der Status „PENDING“ im Dashboard zeigt einen noch offenen Widerruf.

### IP-Sperre (nur SUPERADMIN)

- Nur bei **Sperrumgehung** mit neuen Konten oder **Spam-Wellen**. Nie als Strafe für eine Meinung und nie
  allein wegen eines einzelnen Kontos.
- Eine IP-Sperre gilt nur für Schreibzugriffe; Lesen bleibt möglich. Sie trifft aber alle im selben Netz,
  etwa ein Firmen- oder Mobilfunknetz.
- **Dauer:**
  - Schutz nach roter Karte: 15 min, 1 h oder 24 h
  - Manuelle Sperre: 24 h, 3 Tage, 7 Tage oder 30 Tage
  - Immer die kürzeste wirksame Dauer
- Gespeichert wird nur der HMAC-Kennwert, nie die Roh-IP.

## Rechtswidrige Inhalte

- Strafbare Inhalte sofort ausblenden oder löschen. Dazu gehören gefährliche Drohung, Verhetzung,
  Wiederbetätigung, Kinderpornografie und Aufruf zu Straftaten. Die Belege stehen in der internen Notiz,
  nicht in einer Kopie außerhalb des Systems.
- Bei unmittelbarer Gefahr für Leib und Leben den Betreiber sofort informieren. Behörden kontaktiert nur der
  Betreiber.
- Urheberrecht, etwa Stream-Links oder fremde Artikel im Volltext: Inhalt entfernen. Eine Karte gibt es nur bei
  Wiederholung.

## Meldungen und Einsprüche

- **Meldungen:** an Spieltagen innerhalb weniger Stunden prüfen, sonst innerhalb von 24 Stunden. Unbegründete
  Meldungen schließen, ohne die meldende Person zu sanktionieren. Bei bewusstem Missbrauch der Meldefunktion
  gibt es einen Hinweis, im Wiederholungsfall eine gelbe Karte.
- **Einsprüche:** innerhalb von 7 Tagen entscheiden. Wer die Maßnahme verhängt hat, entscheidet nicht über den
  Einspruch. Die Entscheidung braucht eine Begründung (10–2000 Zeichen), die die Person sieht.
- Mit `APPEAL_FOUR_EYES_ENABLED=true` braucht jede Einspruchsentscheidung die Freigabe eines zweiten Admins
  (`docs/security/phase20-four-eyes.md`). Empfohlen, sobald mindestens zwei Admins aktiv sind.

## Dokumentation und Datenschutz

- Was in Karten, Sanktionen und Einsprüchen steht, kann die betroffene Person über den Datenexport sehen,
  ausgenommen interne Notizen und die Identität von Team und Meldenden. Nachrichten an die Person sind
  entsprechend zu formulieren.
- Keine Screenshots oder Kopien von Fällen in private Chats.
- Fristen: Beendete Karten und Sanktionen werden nach 2 Jahren gelöscht, das Audit-Log nach 3 Jahren
  (`docs/security/data-protection.md`).
