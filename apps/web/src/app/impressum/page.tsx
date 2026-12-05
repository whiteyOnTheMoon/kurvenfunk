import { LegalDocument } from '../../components/legal/legal-document';
import { impressum } from '../../content/legal/impressum';
import { env } from '../../lib/env';
import { pageMetadata } from '../../lib/seo';

// Operator details (LEGAL_*) are read per request: one image for every environment.
export const dynamic = 'force-dynamic';

export const metadata = pageMetadata(env.WEB_URL, {
  title: impressum.title,
  description: impressum.description,
  path: '/impressum',
});

export default function ImpressumPage() {
  return <LegalDocument content={impressum} />;
}
