import type { MetadataRoute } from 'next';

import { env } from '../lib/env';
import { absoluteUrl, indexingEnabled, PRIVATE_PATHS } from '../lib/seo';

// Read at request time: the same image runs in DEV, STAGING and PROD.
export const dynamic = 'force-dynamic';

/** 284: PROD allows crawling of public pages only; other environments block everything. */
export default function robots(): MetadataRoute.Robots {
  if (!indexingEnabled()) {
    return { rules: [{ userAgent: '*', disallow: '/' }] };
  }

  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: [...PRIVATE_PATHS.map((path) => `${path}`), '/api/'],
      },
    ],
    sitemap: absoluteUrl(env.WEB_URL, '/sitemap.xml'),
  };
}
