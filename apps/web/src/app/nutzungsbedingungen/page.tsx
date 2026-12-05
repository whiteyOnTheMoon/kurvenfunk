import { LegalDocument } from '../../components/legal/legal-document';
import { nutzungsbedingungen } from '../../content/legal/nutzungsbedingungen';
import { env } from '../../lib/env';
import { pageMetadata } from '../../lib/seo';

// Operator details (LEGAL_*) are read per request: one image for every environment.
export const dynamic = 'force-dynamic';

export const metadata = pageMetadata(env.WEB_URL, {
  title: nutzungsbedingungen.title,
  description: nutzungsbedingungen.description,
  path: '/nutzungsbedingungen',
});

export default function TermsPage() {
  return <LegalDocument content={nutzungsbedingungen} />;
}
