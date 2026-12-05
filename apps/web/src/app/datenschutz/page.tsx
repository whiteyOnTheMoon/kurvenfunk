import { LegalDocument } from '../../components/legal/legal-document';
import { datenschutz } from '../../content/legal/datenschutz';
import { env } from '../../lib/env';
import { pageMetadata } from '../../lib/seo';

// Operator details (LEGAL_*) are read per request: one image for every environment.
export const dynamic = 'force-dynamic';

export const metadata = pageMetadata(env.WEB_URL, {
  title: datenschutz.title,
  description: datenschutz.description,
  path: '/datenschutz',
});

export default function PrivacyPolicyPage() {
  return <LegalDocument content={datenschutz} />;
}
