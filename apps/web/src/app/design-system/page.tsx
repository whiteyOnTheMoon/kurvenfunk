import { notFound } from 'next/navigation';

import { indexingEnabled } from '../../lib/seo';
import { DesignSystemClient } from './design-system-client';

// Phase 32.303: the component showcase uses sample data and exists for
// DEV/STAGING only. PROD (SEO_INDEXING=true) answers 404.
export const dynamic = 'force-dynamic';

export default function DesignSystemPage() {
  if (indexingEnabled()) notFound();
  return <DesignSystemClient />;
}
