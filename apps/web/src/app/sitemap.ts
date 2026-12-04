import type { MetadataRoute } from 'next';

import { env } from '../lib/env';
import { buildSitemap, type SitemapSources } from '../lib/seo';

// Built per request (cached by the CDN), never at build time: the build has no API.
export const dynamic = 'force-dynamic';

const API_TIMEOUT_MS = 5000;

async function apiGet<T>(path: string): Promise<T | undefined> {
  try {
    const response = await fetch(`${env.API_URL}/api/v1${path}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
    if (!response.ok) return undefined;
    const body = (await response.json()) as { data?: T };
    return body.data;
  } catch {
    return undefined;
  }
}

/** 283: all public, indexable pages. A failing source only drops its own entries. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const sources: SitemapSources = {
    articles: async (cursor) =>
      apiGet(`/articles?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`),
    clubs: () => apiGet('/clubs'),
    schedule: () => apiGet('/matches'),
    forumCategories: () => apiGet('/forums/categories'),
  };
  return buildSitemap(env.WEB_URL, sources);
}
