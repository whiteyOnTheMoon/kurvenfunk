# Rechtstexte (Phase 31, 298–302)

Stand: 2026-12-05. **Alle Texte sind Entwürfe.** Sie beschreiben die tatsächlich umgesetzte Technik
(Datenflüsse, Fristen, Moderation), ersetzen aber keine Rechtsberatung. Vor dem PROD-Start prüft der Betreiber
sie, am besten mit juristischer Unterstützung.

| Nr. | Text | Seite | Quelle |
| --- | --- | --- | --- |
| 298 | Impressum und Offenlegung (§ 5 ECG, § 14 UGB, § 25 MedienG, DSA-Kontaktstelle) | `/impressum` | `apps/web/src/content/legal/impressum.ts` |
| 299 | Datenschutzerklärung | `/datenschutz` | `apps/web/src/content/legal/datenschutz.ts` |
| 300 | Nutzungsbedingungen | `/nutzungsbedingungen` | `apps/web/src/content/legal/nutzungsbedingungen.ts` |
| 301 | Community-Richtlinien | `/community-richtlinien` | `apps/web/src/content/legal/community-richtlinien.ts` |
| 302 | Moderationsrichtlinien (intern) | – | `docs/moderation/moderationsrichtlinien.md` |

Die Seiten sind im Footer jeder Seite verlinkt, stehen in der Sitemap und werden in der Web-Qualitätsprüfung
(axe, Canonical) mitgeprüft.

## Betreiberangaben

Name, Anschrift und Kontakt stehen **nicht im Code**, sondern in der privaten `.env` der jeweiligen Umgebung.
Die Web-App liest sie bei jedem Aufruf. Fehlt eine Pflichtangabe, zeigt die Seite sichtbar
„[Angabe fehlt: …]“, und `prod-env.mjs check` bricht den PROD-Deploy ab. Für STAGING gibt es nur eine Warnung.

| Variable | Pflicht | Verwendung |
| --- | --- | --- |
| `LEGAL_OPERATOR_NAME` | ja | Diensteanbieter, Medieninhaber, Verantwortlicher (DSGVO) |
| `LEGAL_ADDRESS` | ja | ladungsfähige Anschrift, eine Zeile, z. B. `Musterstraße 1, 1010 Wien` |
| `LEGAL_EMAIL` | ja | Kontakt, DSA-Kontaktstelle |
| `LEGAL_HOSTING_PROVIDER` | ja | Hoster des VPS in der Datenschutzerklärung |
| `LEGAL_PRIVACY_EMAIL` | nein | eigener Datenschutz-Kontakt, sonst `LEGAL_EMAIL` |
| `LEGAL_PHONE` | nein | Telefon im Impressum |
| `LEGAL_BUSINESS_PURPOSE` | nein | Unternehmensgegenstand. Ohne Angabe gilt: „Betrieb einer Online-Plattform mit Nachrichten und Community rund um den Fußball“ |
| `LEGAL_VAT_ID` | nein | UID-Nummer, falls vorhanden |
| `LEGAL_COMPANY_REGISTER` | nein | Firmenbuchnummer und -gericht, falls eingetragen |
| `LEGAL_AUTHORITY` | nein | Aufsichts- oder Gewerbebehörde, falls gewerblich |

Nach einer Änderung der `.env` übernimmt der nächste Deploy die Werte. Von Hand reicht `docker compose … up -d web`; ein Rebuild ist nicht nötig. Ein bloßes `restart` liest die `.env` nicht neu ein.

## Vom Betreiber zu entscheiden oder zu prüfen

- **Rechtsform und Angaben:** Privatperson, Verein oder Unternehmen. Davon hängen UID, Firmenbuch, Behörde
  und der Umfang der Offenlegung nach § 25 MedienG ab.
- **Auftragsverarbeitungsverträge** (Art. 28 DSGVO) mit Hoster, Cloudflare und Microsoft abschließen bzw.
  bestätigen. Die Datenschutzerklärung sagt, dass sie bestehen.
- **Mindestalter 14 Jahre** (§ 4 Abs. 4 DSG) in Datenschutzerklärung und Nutzungsbedingungen. Die
  Registrierung prüft das Alter derzeit nicht.
- **Offene Fristen** aus dem Privacy-Audit (`docs/security/phase31-privacy-audit.md`, P3, P4, P6). Werden sie
  umgesetzt, kommt die Frist auch in die Datenschutzerklärung.
- **Ablauf gelber Karten:** Die internen Richtlinien empfehlen 6 Monate als Standard. Technisch setzt die
  Moderation den Ablauf pro Karte.
- **Zustimmung bei der Registrierung:** Ein Hinweis auf Nutzungsbedingungen und Datenschutzerklärung im
  Keycloak-Registrierungsformular (Login-Theme) ist noch nicht umgesetzt.

## Pflege

- Wer Fristen, Dienste oder Moderationsregeln im Code ändert, passt den passenden Text mit an und setzt
  `updated` auf das neue Datum.
- Die Texte nutzen eine kleine Markdown-Teilmenge, siehe `apps/web/src/lib/legal.ts`. Das sind Überschriften,
  Absätze, Listen, **fett**, Links (nur relativ, `https:` und `mailto:`), `{{feld}}`, `?feld ` für optionale
  Zeilen und `\` für einen Zeilenumbruch. HTML wird nie gerendert.
- `apps/web/src/lib/legal.spec.mjs` prüft, dass alle Texte mit vollständigen Angaben ohne Lücke rendern, dass
  interne Links auf vorhandene Seiten zeigen und dass Pflichtangaben ohne `.env` sichtbar markiert sind.
