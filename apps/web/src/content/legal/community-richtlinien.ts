import type { LegalDocumentContent } from '../../components/legal/legal-document';

// Phase 31.301. Abgestimmt auf die umgesetzte Moderation (Phase 20):
// Karten, LIMITED-Dauern, Einsprüche. Wer Regeln im Code ändert, passt den Text an.
export const communityRichtlinien: LegalDocumentContent = {
  title: 'Community-Richtlinien',
  description:
    'Was in der Kurvenfunk-Community erlaubt ist, wie gelbe und rote Karten funktionieren und wie Einsprüche ablaufen.',
  updated: '2026-12-05',
  source: `
## Rivalität ja, Hass nein

Kurvenfunk lebt von Leidenschaft. Hier darf gejubelt, gestritten und gefrotzelt werden. Damit das so bleibt,
gelten für alle dieselben Regeln. Wie im Stadion gibt es dafür Karten.

## Erlaubt und erwünscht

- Leidenschaftliche Diskussionen über Spiele, Vereine, Transfers und Ligen
- Kritik an Spielern, Trainern, Schiedsrichtern und Vereinsführungen, auch scharf, solange sie sich an der
  Sache orientiert
- Humor, Ironie und Fan-Rivalität, ohne Menschen herabzuwürdigen
- Links zu seriösen Quellen
- Melden, wenn etwas gegen diese Regeln verstößt

## Nicht erlaubt

- **Beleidigungen und persönliche Angriffe** gegen andere Nutzerinnen und Nutzer oder gegen Dritte
- **Hass und Diskriminierung** wegen Herkunft, Hautfarbe, Religion, Geschlecht, sexueller Orientierung,
  Behinderung oder Alter, auch in Form von „Fangesängen“
- **Drohungen, Gewaltaufrufe und Verherrlichung von Gewalt**, auch die Verabredung zu Auseinandersetzungen
  zwischen Fangruppen
- **Nationalsozialistische Inhalte** und alles, was gegen das Verbotsgesetz verstößt
- **Private Daten anderer** veröffentlichen, etwa Adressen, Telefonnummern oder Fotos ohne Zustimmung
- **Spam, Werbung, Phishing** und automatisierte Beiträge
- **Rechtswidrige Inhalte**, zum Beispiel Links zu illegalen Streams, Urheberrechtsverletzungen, Betrug
- **Identitätstäuschung**, also sich als andere Person, Verein, Journalist oder Kurvenfunk-Team auszugeben
- **Manipulation**: Mehrfachkonten, abgesprochenes Massen-Abstimmen, das Umgehen von Sperren

## Hinweis und Entfernen

Leichte Verstöße beantworten wir mit einem Hinweis. Beiträge, die gegen die Regeln verstoßen, blenden wir aus
oder löschen sie. Dafür gibt es nicht automatisch eine Karte.

## Gelbe Karte

Eine gelbe Karte ist eine Verwarnung für einen klaren Verstoß, etwa eine Beleidigung. Sie bekommen eine
Benachrichtigung mit Begründung. Eine gelbe Karte kann zeitlich befristet sein und zählt nach Ablauf nicht
mehr.

- **Erste gelbe Karte:** Verwarnung
- **Zweite gelbe Karte:** deutliche Warnung, dass die nächste zur Sperre führt
- **Dritte gelbe Karte:** Solange zwei andere noch gelten, folgt **automatisch eine rote Karte**.

## Eingeschränktes Konto (LIMITED)

Bei wiederholten oder ernsteren Verstößen kann ein Konto für **24 Stunden, 3 Tage, 7 Tage oder 30 Tage**
eingeschränkt werden. In dieser Zeit können Sie weiter lesen und abstimmen, aber nichts schreiben oder melden.
Die Einschränkung endet automatisch.

## Rote Karte und gesperrtes Konto (BANNED)

Eine rote Karte sperrt das Konto (BANNED). Alle Anmeldungen werden beendet, und Sie können nichts mehr
schreiben oder abstimmen. Möglich bleiben nur der Einspruch und der Weg über unsere Kontaktadresse.

### Direkte rote Karte

Bei schweren Verstößen gibt es die rote Karte sofort, ohne vorherige gelbe Karte. Das gilt insbesondere für:

- Drohungen und Gewaltaufrufe
- Hetze und nationalsozialistische Inhalte
- Veröffentlichen privater Daten anderer
- Spam- und Betrugskonten
- Umgehen einer Sperre mit einem weiteren Konto

Wer eine Sperre mit neuen Konten umgeht, kann zusätzlich für eine begrenzte Zeit von seinem Netz aus von
Schreibzugriffen ausgeschlossen werden.

## Einspruch

Halten Sie eine Karte oder Einschränkung für falsch, legen Sie Einspruch ein:

- Gegen **jede** Karte und Sanktion ist **ein** Einspruch möglich.
- Begründen Sie kurz (10 bis 2000 Zeichen), warum die Entscheidung falsch ist.
- Auch mit gesperrtem Konto erreichen Sie nach der Anmeldung die Seite [Einspruch](/appeals).
- Ein Mitglied der Administration prüft den Einspruch persönlich und entscheidet mit Begründung. Wird ihm
  stattgegeben, wird die Maßnahme aufgehoben. Gibt es keinen weiteren Sperrgrund, wird Ihr Konto wieder
  freigeschaltet.
- Sie erhalten das Ergebnis als Benachrichtigung.

## Melden

Jeder Beitrag hat eine Melden-Funktion. Meldungen sind vertraulich: Die gemeldete Person erfährt nicht, wer
gemeldet hat. Das Moderationsteam prüft Meldungen von Menschen, nicht automatisch.

Fragen zu diesen Richtlinien? Schreiben Sie an [{{email}}](mailto:{{email}}).
`,
};
