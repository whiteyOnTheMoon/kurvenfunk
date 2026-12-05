import { LegalDocument } from '../../components/legal/legal-document';
import { communityRichtlinien } from '../../content/legal/community-richtlinien';
import { env } from '../../lib/env';
import { pageMetadata } from '../../lib/seo';

// Operator details (LEGAL_*) are read per request: one image for every environment.
export const dynamic = 'force-dynamic';

export const metadata = pageMetadata(env.WEB_URL, {
  title: communityRichtlinien.title,
  description: communityRichtlinien.description,
  path: '/community-richtlinien',
});

export default function CommunityGuidelinesPage() {
  return <LegalDocument content={communityRichtlinien} />;
}
