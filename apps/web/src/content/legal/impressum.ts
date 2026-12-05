import type { LegalDocumentContent } from '../../components/legal/legal-document';

// Phase 31.298. ENTWURF – vor PROD vom Betreiber rechtlich prüfen lassen.
// Betreiberangaben kommen aus LEGAL_* (siehe docs/legal/README.md).
export const impressum: LegalDocumentContent = {
  title: 'Impressum',
  description: 'Impressum, Offenlegung und Kontakt von Kurvenfunk.',
  updated: '2026-12-05',
  source: `
## Angaben nach § 5 ECG und § 14 UGB

**{{operatorName}}**\\
{{address}}

E-Mail: [{{email}}](mailto:{{email}})\\
?phone Telefon: {{phone}}

?vatId UID-Nummer: {{vatId}}\\
?companyRegister Firmenbuch: {{companyRegister}}\\
?authority Aufsichtsbehörde: {{authority}}

## Offenlegung nach § 25 Mediengesetz

**Medieninhaber und Herausgeber:** {{operatorName}}, {{address}}

**Unternehmensgegenstand:** {{businessPurpose}}

**Grundlegende Richtung (Blattlinie):** Kurvenfunk berichtet unabhängig über den österreichischen und
internationalen Fußball und bietet Fans eine Plattform, auf der sie über Spiele, Vereine und Ligen diskutieren.
Beiträge von Nutzerinnen und Nutzern geben deren eigene Meinung wieder, nicht die der Redaktion.

## Kontaktstelle nach dem Digital Services Act

Zentrale Kontaktstelle für Behörden (Art. 11 DSA) und für Nutzerinnen und Nutzer (Art. 12 DSA):
[{{email}}](mailto:{{email}}). Sprachen: Deutsch und Englisch.

Rechtswidrige Inhalte melden Sie am schnellsten direkt über die Melden-Funktion am Beitrag.

## Inhalte von Nutzerinnen und Nutzern

Kommentare und Forenbeiträge werden nicht vor der Veröffentlichung geprüft. Sobald wir von rechtswidrigen
Inhalten erfahren, entfernen wir sie. Wie wir moderieren, steht in den
[Community-Richtlinien](/community-richtlinien).

## Links zu anderen Websites

Für Inhalte verlinkter Seiten sind ausschließlich deren Betreiber verantwortlich. Zum Zeitpunkt der Verlinkung
waren keine Rechtsverstöße erkennbar. Werden uns solche bekannt, entfernen wir den Link.

## Urheberrecht

Texte, Bilder und Grafiken auf Kurvenfunk sind urheberrechtlich geschützt. Vereinslogos und Marken gehören
ihren jeweiligen Inhaberinnen und Inhabern.

## Weitere Informationen

- [Datenschutzerklärung](/datenschutz)
- [Nutzungsbedingungen](/nutzungsbedingungen)
- [Community-Richtlinien](/community-richtlinien)
`,
};
