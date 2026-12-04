import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';

import { ArticleDetail } from '../../../features/articles/article-detail';
import { JsonLd } from '../../../components/seo/json-ld';
import { env } from '../../../lib/env';
import { absoluteUrl, breadcrumbJsonLd, newsArticleJsonLd, pageMetadata } from '../../../lib/seo';

interface ArticlePageProps {
  params: Promise<{
    slug: string;
  }>;
}

interface ArticleMetadataData {
  title: string;
  slug: string;
  lead: string | null;
  seoTitle: string | null;
  seoDescription: string | null;
  canonicalUrl: string | null;
  ogImage: {
    id: string;
    altText: string | null;
    width: number | null;
    height: number | null;
  } | null;
  leadMedia: {
    id: string;
    altText: string | null;
    width: number | null;
    height: number | null;
  } | null;
}

// Shared by generateMetadata and the page within one request.
const fetchArticle = cache(async (slug: string) => {
  const response = await fetch(
    `${env.API_URL}/api/v1/articles/by-slug/${encodeURIComponent(slug)}`,
    {
      cache: 'no-store',
    },
  );

  if (response.status === 404) {
    return null;
  }

  if (!response.ok) {
    throw new Error('Artikel konnte nicht geladen werden.');
  }

  const payload = (await response.json()) as {
    data: (Parameters<typeof ArticleDetail>[0]['article'] & ArticleMetadataData) | null;
  };

  return payload.data;
});

export async function generateMetadata({ params }: ArticlePageProps): Promise<Metadata> {
  const { slug } = await params;
  const article = await fetchArticle(slug);

  if (!article) {
    return {};
  }

  const title = article.seoTitle || article.title;
  const description = article.seoDescription || article.lead || undefined;
  const image = article.ogImage || article.leadMedia;
  const imageUrl = image ? mediaUrl(image.id) : undefined;
  const metadata = pageMetadata(env.WEB_URL, {
    title,
    description,
    path: `/artikel/${encodeURIComponent(article.slug)}`,
    type: 'article',
    image:
      image && imageUrl
        ? {
            url: imageUrl,
            width: image.width ?? undefined,
            height: image.height ?? undefined,
            alt: image.altText ?? title,
          }
        : undefined,
  });
  // An editor-set canonical (e.g. the original source) wins over our own URL.
  return article.canonicalUrl
    ? { ...metadata, alternates: { canonical: article.canonicalUrl } }
    : metadata;
}

function mediaUrl(id: string): string {
  return `${env.API_URL}/api/v1/media/${encodeURIComponent(id)}/content`;
}

export default async function ArticlePage({ params }: ArticlePageProps) {
  const { slug } = await params;
  const article = await fetchArticle(slug);

  if (!article) {
    notFound();
  }

  const url = absoluteUrl(env.WEB_URL, `/artikel/${encodeURIComponent(article.slug)}`);
  const image = article.ogImage || article.leadMedia;
  const firstClub = article.clubs[0]?.club;
  const breadcrumbs = [
    { name: 'Start', path: '/' },
    { name: 'News', path: '/news' },
    ...(firstClub
      ? [{ name: firstClub.name, path: `/vereine/${encodeURIComponent(firstClub.slug)}` }]
      : []),
    { name: article.title, path: `/artikel/${encodeURIComponent(article.slug)}` },
  ];

  return (
    <>
      <JsonLd
        data={[
          newsArticleJsonLd(env.WEB_URL, {
            url,
            headline: article.title,
            description: article.seoDescription || article.lead,
            datePublished: article.publishedAt,
            authorName: article.author?.nickname,
            imageUrl: image ? mediaUrl(image.id) : undefined,
            section: article.competition?.name,
            keywords: article.tags.map(({ tag }) => tag.name),
          }),
          breadcrumbJsonLd(env.WEB_URL, breadcrumbs),
        ]}
      />
      <ArticleDetail article={article} apiUrl={env.API_URL} />
    </>
  );
}
