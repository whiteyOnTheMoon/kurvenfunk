import type { Metadata } from 'next';

/**
 * Phase 30 (283–287): one place for canonical URLs, OpenGraph defaults,
 * indexing policy and schema.org JSON-LD.
 */

export const SITE_NAME = 'Kurvenfunk';
export const SITE_DESCRIPTION =
  'Österreichischer Fußball: News, Spiele, Tabellen und Fan-Community.';

/** Paths that are personal, administrative or transient; never indexed. */
export const PRIVATE_PATHS = [
  '/admin',
  '/profil',
  '/einstellungen',
  '/settings',
  '/benachrichtigungen',
  '/onboarding',
  '/appeals',
  '/login',
  '/suche',
  '/design-system',
  '/403',
  '/429',
  '/500',
] as const;

/** Only PROD is indexable; DEV and STAGING must never appear in search results. */
export function indexingEnabled(value = process.env.SEO_INDEXING): boolean {
  return value === 'true';
}

export function absoluteUrl(baseUrl: string, path: string): string {
  const base = baseUrl.replace(/\/+$/, '');
  if (!path || path === '/') return `${base}/`;
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

export interface PageMetadataInput {
  title?: string;
  description?: string;
  path: string;
  type?: 'website' | 'article';
  image?: { url: string; width?: number; height?: number; alt?: string };
  noindex?: boolean;
}

/** Title, description, canonical, OpenGraph and Twitter card for one page. */
export function pageMetadata(baseUrl: string, input: PageMetadataInput): Metadata {
  const url = absoluteUrl(baseUrl, input.path);
  const description = input.description ?? SITE_DESCRIPTION;
  const ogTitle = input.title ? `${input.title} | ${SITE_NAME}` : SITE_NAME;
  return {
    ...(input.title ? { title: input.title } : {}),
    description,
    alternates: { canonical: url },
    openGraph: {
      type: input.type ?? 'website',
      siteName: SITE_NAME,
      locale: 'de_AT',
      title: ogTitle,
      description,
      url,
      ...(input.image ? { images: [input.image] } : {}),
    },
    twitter: {
      card: input.image ? 'summary_large_image' : 'summary',
      title: ogTitle,
      description,
      ...(input.image ? { images: [input.image.url] } : {}),
    },
    ...(input.noindex ? { robots: { index: false, follow: true } } : {}),
  };
}

/** Metadata for pages that must never be indexed. */
export const privatePageMetadata: Metadata = { robots: { index: false, follow: false } };

type JsonLdNode = Record<string, unknown>;

export function organizationJsonLd(baseUrl: string): JsonLdNode {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': `${absoluteUrl(baseUrl, '/')}#organization`,
    name: SITE_NAME,
    url: absoluteUrl(baseUrl, '/'),
  };
}

export function websiteJsonLd(baseUrl: string): JsonLdNode {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': `${absoluteUrl(baseUrl, '/')}#website`,
    name: SITE_NAME,
    url: absoluteUrl(baseUrl, '/'),
    inLanguage: 'de-AT',
    publisher: { '@id': `${absoluteUrl(baseUrl, '/')}#organization` },
    potentialAction: {
      '@type': 'SearchAction',
      target: `${absoluteUrl(baseUrl, '/suche')}?q={search_term_string}`,
      'query-input': 'required name=search_term_string',
    },
  };
}

export function breadcrumbJsonLd(
  baseUrl: string,
  items: ReadonlyArray<{ name: string; path: string }>,
): JsonLdNode {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: absoluteUrl(baseUrl, item.path),
    })),
  };
}

export interface NewsArticleInput {
  url: string;
  headline: string;
  description?: string | null;
  datePublished: string;
  dateModified?: string | null;
  authorName?: string | null;
  imageUrl?: string;
  section?: string | null;
  keywords?: string[];
}

export function newsArticleJsonLd(baseUrl: string, input: NewsArticleInput): JsonLdNode {
  const organization = { '@id': `${absoluteUrl(baseUrl, '/')}#organization` };
  return {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    mainEntityOfPage: input.url,
    url: input.url,
    // Google truncates longer headlines.
    headline: input.headline.length > 110 ? `${input.headline.slice(0, 109)}…` : input.headline,
    ...(input.description ? { description: input.description } : {}),
    datePublished: input.datePublished,
    dateModified: input.dateModified ?? input.datePublished,
    inLanguage: 'de-AT',
    author: input.authorName ? { '@type': 'Person', name: input.authorName } : organization,
    publisher: organization,
    ...(input.imageUrl ? { image: [input.imageUrl] } : {}),
    ...(input.section ? { articleSection: input.section } : {}),
    ...(input.keywords?.length ? { keywords: input.keywords.join(', ') } : {}),
  };
}

const EVENT_STATUS: Record<string, string> = {
  POSTPONED: 'https://schema.org/EventPostponed',
  CANCELLED: 'https://schema.org/EventCancelled',
  ABANDONED: 'https://schema.org/EventCancelled',
};

export interface SportsEventInput {
  url: string;
  kickoff: string;
  status: string;
  competitionName: string;
  home: { name: string; url: string };
  away: { name: string; url: string };
}

export function sportsEventJsonLd(input: SportsEventInput): JsonLdNode {
  return {
    '@context': 'https://schema.org',
    '@type': 'SportsEvent',
    name: `${input.home.name} – ${input.away.name}`,
    url: input.url,
    sport: 'Soccer',
    startDate: input.kickoff,
    eventStatus: EVENT_STATUS[input.status] ?? 'https://schema.org/EventScheduled',
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    superEvent: { '@type': 'SportsEvent', name: input.competitionName },
    homeTeam: { '@type': 'SportsTeam', name: input.home.name, url: input.home.url },
    awayTeam: { '@type': 'SportsTeam', name: input.away.name, url: input.away.url },
    competitor: [
      { '@type': 'SportsTeam', name: input.home.name, url: input.home.url },
      { '@type': 'SportsTeam', name: input.away.name, url: input.away.url },
    ],
  };
}

export function sportsTeamJsonLd(input: { name: string; url: string }): JsonLdNode {
  return {
    '@context': 'https://schema.org',
    '@type': 'SportsTeam',
    name: input.name,
    url: input.url,
    sport: 'Soccer',
  };
}

/**
 * Serialises JSON-LD for a <script> tag. `<` is escaped so content such as an
 * article title containing `</script>` cannot break out of the tag.
 */
export function serializeJsonLd(data: JsonLdNode | JsonLdNode[]): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

// ---------------------------------------------------------------------------
// 283: sitemap

interface SitemapEntry {
  url: string;
  lastModified?: Date;
  changeFrequency?: 'hourly' | 'daily' | 'weekly' | 'yearly';
  priority?: number;
}

interface ArticlePage {
  items: Array<{ slug: string; publishedAt: string }>;
  pagination: { nextCursor: string | null; hasNextPage: boolean };
}

export interface SitemapSources {
  articles: (cursor?: string) => Promise<ArticlePage | undefined>;
  clubs: () => Promise<Array<{ slug: string }> | undefined>;
  schedule: () => Promise<{ matches: Array<{ id: string; kickoff: string }> } | undefined>;
  forumCategories: () => Promise<Array<{ slug: string }> | undefined>;
}

/** Upper bound per sitemap file is 50 000; stay well below it. */
export const SITEMAP_MAX_ARTICLES = 5000;

/** Phase 31 (298–301): public legal pages. */
export const LEGAL_PATHS = [
  '/impressum',
  '/datenschutz',
  '/nutzungsbedingungen',
  '/community-richtlinien',
] as const;

export async function buildSitemap(
  baseUrl: string,
  sources: SitemapSources,
): Promise<SitemapEntry[]> {
  const url = (path: string) => absoluteUrl(baseUrl, path);
  const entries: SitemapEntry[] = [
    { url: url('/'), changeFrequency: 'hourly', priority: 1 },
    { url: url('/news'), changeFrequency: 'hourly', priority: 0.9 },
    { url: url('/spiele'), changeFrequency: 'daily', priority: 0.8 },
    { url: url('/tabelle'), changeFrequency: 'daily', priority: 0.8 },
    { url: url('/forum'), changeFrequency: 'daily', priority: 0.6 },
    { url: url('/forum/artikel'), changeFrequency: 'daily', priority: 0.5 },
    ...LEGAL_PATHS.map((path) => ({
      url: url(path),
      changeFrequency: 'yearly' as const,
      priority: 0.2,
    })),
  ];

  const [clubs, schedule, categories] = await Promise.all([
    sources.clubs(),
    sources.schedule(),
    sources.forumCategories(),
  ]);

  for (const club of clubs ?? []) {
    const slug = encodeURIComponent(club.slug);
    entries.push({ url: url(`/vereine/${slug}`), changeFrequency: 'daily', priority: 0.7 });
    entries.push({ url: url(`/forum/verein/${slug}`), changeFrequency: 'daily', priority: 0.5 });
  }
  for (const category of categories ?? []) {
    entries.push({
      url: url(`/forum/kategorie/${encodeURIComponent(category.slug)}`),
      changeFrequency: 'daily',
      priority: 0.4,
    });
  }
  for (const match of schedule?.matches ?? []) {
    entries.push({
      url: url(`/spiele/${encodeURIComponent(match.id)}`),
      changeFrequency: 'daily',
      priority: 0.5,
    });
  }

  let cursor: string | undefined;
  let articleCount = 0;
  const seen = new Set<string>();
  do {
    const page = await sources.articles(cursor);
    if (!page) break;
    for (const article of page.items) {
      if (seen.has(article.slug)) continue;
      seen.add(article.slug);
      entries.push({
        url: url(`/artikel/${encodeURIComponent(article.slug)}`),
        lastModified: new Date(article.publishedAt),
        priority: 0.6,
      });
      articleCount += 1;
    }
    cursor = page.pagination.hasNextPage ? (page.pagination.nextCursor ?? undefined) : undefined;
  } while (cursor && articleCount < SITEMAP_MAX_ARTICLES);

  return entries;
}

/**
 * `X-Robots-Tag` for a request path, or null when the page may be indexed.
 * Applied at request time (proxy), so a STAGING build can never leak into an index.
 */
export function robotsHeaderFor(pathname: string, indexing: boolean): string | null {
  if (!indexing) return 'noindex, nofollow';
  const isPrivate = PRIVATE_PATHS.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  );
  return isPrivate ? 'noindex, nofollow' : null;
}
