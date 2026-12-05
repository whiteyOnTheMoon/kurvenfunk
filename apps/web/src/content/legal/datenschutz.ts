import type { LegalDocumentContent } from '../../components/legal/legal-document';

// Phase 31.299. ENTWURF – vor PROD vom Betreiber rechtlich prüfen lassen.
// Fakten: docs/security/data-protection.md und phase31-privacy-audit.md.
// Wer Fristen oder Dienste ändert, passt diesen Text mit an.
export const datenschutz: LegalDocumentContent = {
  title: 'Datenschutzerklärung',
  description: 'Welche Daten Kurvenfunk verarbeitet, wofür, wie lange und welche Rechte Sie haben.',
  updated: '2026-12-05',
  source: `
## Kurz gesagt

- Kurvenfunk verwendet **keine** Werbe-, Analyse- oder Tracking-Dienste und bindet keine Inhalte Dritter ein.
- Wir speichern nur, was für Konto, Community und Schutz vor Missbrauch nötig ist.
- Ihre IP-Adresse speichern wir nicht im Klartext.
- Unter [Einstellungen → Datenschutz](/einstellungen) können Sie Ihre Daten jederzeit herunterladen oder Ihr
  Konto löschen.

## Verantwortlicher

{{operatorName}}\\
{{address}}\\
E-Mail: [{{privacyEmail}}](mailto:{{privacyEmail}})

## Welche Daten wir verarbeiten

### Beim Besuch der Website

Jeder Aufruf läuft über Cloudflare. Dabei werden Ihre IP-Adresse, Datum und Uhrzeit, die aufgerufene Adresse
und Browserangaben verarbeitet, um die Seite auszuliefern und Angriffe abzuwehren. Unsere eigenen Server-Logs
enthalten nur Methode, Pfad, Statuscode und Antwortzeit, aber **keine** IP-Adresse.

Rechtsgrundlage: berechtigtes Interesse an einem sicheren, funktionierenden Angebot (Art. 6 Abs. 1 lit. f DSGVO).

### Konto

Für die Registrierung brauchen wir Ihre E-Mail-Adresse und ein Passwort. Diese Daten liegen nur in unserem
Anmeldedienst (Keycloak); das Passwort wird dort nur als Hash gespeichert. Melden Sie sich mit
Google an, erhalten wir von Google Ihre Konto-Kennung und Ihre E-Mail-Adresse.

Freiwillig sind: Nickname, Anzeigename, Profiltext, Profilbild, Lieblingsverein und Fan-Typ.

Rechtsgrundlage: Nutzungsvertrag (Art. 6 Abs. 1 lit. b DSGVO).

### Beiträge und Nutzung

Wir speichern Ihre Kommentare, Forenthemen und -beiträge, Stimmen (Daumen hoch/runter), abonnierte Themen,
Lesestände, Benachrichtigungen und Ihre Benachrichtigungseinstellungen. Kommentare und Forenbeiträge sind mit
Ihrem Nickname öffentlich sichtbar. Wer wie abgestimmt hat, ist nicht öffentlich.

Rechtsgrundlage: Nutzungsvertrag (Art. 6 Abs. 1 lit. b DSGVO).

### E-Mails

Wir senden Bestätigungs- und Sicherheits-Mails (z. B. Passwort zurücksetzen) und, nur wenn Sie es in den
Einstellungen einschalten, Benachrichtigungen per E-Mail. Der Versand läuft über Microsoft 365 (Exchange
Online).

### Moderation

Meldungen, Verwarnungen (gelbe und rote Karten), Einschränkungen, Sperren und Einsprüche speichern wir, um die
[Community-Richtlinien](/community-richtlinien) durchzusetzen und Entscheidungen nachvollziehbar zu machen.
Sie sehen Ihre eigenen Karten und Sanktionen samt Begründung. Interne Notizen der Moderation und die Identität
meldender Personen geben wir nicht heraus.

Rechtsgrundlage: berechtigtes Interesse an einer sicheren Community und rechtliche Pflichten als
Online-Plattform, insbesondere nach dem Digital Services Act (Art. 6 Abs. 1 lit. c und f DSGVO).

### Schutz vor Missbrauch

- **Anmeldungen:** Der Anmeldedienst protokolliert Anmeldeversuche mit IP-Adresse, um Angriffe zu erkennen
  (z. B. viele falsche Passwörter). Diese Einträge werden nach 30 Tagen gelöscht.
- **Begrenzung von Anfragen:** Um Spam zu verhindern, zählen wir Schreibzugriffe pro Netz. Dafür verwenden wir
  nur einen verschlüsselten Kennwert (HMAC) Ihrer IP-Adresse, nie die IP selbst. Die Zähler verfallen nach
  höchstens 30 Minuten.
- **IP-Sperren:** Bei schweren Verstößen kann ein Netz vorübergehend gesperrt werden. Gespeichert wird nur der
  verschlüsselte Kennwert. Er wird 30 Tage nach Ende der Sperre unkenntlich gemacht.

Rechtsgrundlage: berechtigtes Interesse an der Sicherheit der Plattform (Art. 6 Abs. 1 lit. f DSGVO).

## Cookies und Speicher im Browser

Wir verwenden nur technisch notwendige Cookies, deshalb fragen wir nicht nach einer Einwilligung:

- **kf_session_hint** (Kurvenfunk, bis zu 400 Tage): Er enthält keine Kennung, nur den Wert „1“. Er sagt der
  Seite, ob sie beim Laden Ihre bestehende Anmeldung prüfen soll. Beim Abmelden wird er gelöscht.
- **Sitzungs-Cookies des Anmeldedienstes** (z. B. KEYCLOAK_SESSION, AUTH_SESSION_ID): Sie halten Sie angemeldet
  und schützen den Anmeldevorgang.

Ihre Zugangstoken liegen nur im Arbeitsspeicher der geöffneten Seite, nicht in Cookies oder im lokalen
Speicher.

## Empfänger und Auftragsverarbeiter

- **{{hostingProvider}}**: Hosting unserer Server
- **Cloudflare, Inc.**: Auslieferung, Schutz vor Angriffen und Speicher für Bilder. Datenübermittlung in die
  USA auf Grundlage des EU-US Data Privacy Framework und von Standardvertragsklauseln.
- **Microsoft Ireland Operations Ltd.**: E-Mail-Versand (Microsoft 365)
- **Google Ireland Ltd.**: nur wenn Sie „Mit Google anmelden“ nutzen

Mit allen Auftragsverarbeitern bestehen Verträge nach Art. 28 DSGVO. Ihre Daten verkaufen wir nicht.

## Wie lange wir Daten speichern

- **Konto und Profil:** bis Sie Ihr Konto löschen
- **Beiträge:** bis Sie sie löschen. Nach einer Kontolöschung bleiben sie als „Gelöschter Benutzer“ ohne
  Personenbezug stehen.
- **Beendete Karten und Sanktionen:** 2 Jahre nach ihrem Ende
- **Sicherheitsprotokoll (Audit-Log):** 3 Jahre
- **Anmeldeereignisse mit IP-Adresse:** 30 Tage
- **IP-Kennwert einer beendeten Sperre:** 30 Tage nach Ende
- **Zähler gegen Spam:** höchstens 30 Minuten
- **Server-Logs:** werden fortlaufend überschrieben (höchstens 50 MB pro Dienst)
- **Sicherungskopien:** Gelöschte Daten können noch bis zu etwa 6 Monate in Sicherungen enthalten sein, bis
  diese turnusmäßig gelöscht werden.

## Ihre Rechte

Sie haben das Recht auf Auskunft, Berichtigung, Löschung, Einschränkung der Verarbeitung,
Datenübertragbarkeit und Widerspruch (Art. 15–21 DSGVO).

- **Auskunft und Datenübertragbarkeit:** Unter Einstellungen → Datenschutz laden Sie alle Daten zu Ihrem
  Konto als Datei herunter.
- **Löschung:** Unter Einstellungen → Datenschutz löschen Sie Ihr Konto selbst. Profil, Stimmen, Abos,
  Lesestände und Benachrichtigungen werden sofort gelöscht, die Anmeldedaten ebenso.
- Ist Ihr Konto gesperrt oder brauchen Sie Hilfe, schreiben Sie an
  [{{privacyEmail}}](mailto:{{privacyEmail}}).

Sie können sich bei der österreichischen Datenschutzbehörde beschweren: Barichgasse 40–42, 1030 Wien,
[www.dsb.gv.at](https://www.dsb.gv.at).

## Mindestalter

Kurvenfunk richtet sich an Personen ab 14 Jahren (§ 4 Abs. 4 DSG).

## Änderungen

Ändern sich Dienste oder Fristen, passen wir diese Erklärung an. Das Datum oben zeigt den aktuellen Stand.
`,
};
