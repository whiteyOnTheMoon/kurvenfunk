import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';

import { JsonLd } from '../../../components/seo/json-ld';
import { ClubDetail, type ClubOverviewData } from '../../../features/clubs/club-detail';
import { env } from '../../../lib/env';
import { absoluteUrl, breadcrumbJsonLd, pageMetadata, sportsTeamJsonLd } from '../../../lib/seo';

interface ClubPageProps {
  params: Promise<{
    slug: string;
  }>;
}

interface ClubResponse {
  data: ClubOverviewData;
}

const getClubOverview = cache(async (slug: string): Promise<ClubOverviewData | null> => {
  const apiUrl = process.env.API_URL;

  if (!apiUrl) {
    throw new Error('API_URL is not configured');
  }

  const response = await fetch(`${apiUrl}/api/v1/clubs/${encodeURIComponent(slug)}/overview`, {
    cache: 'no-store',
  });

  if (response.status === 404) {
    return null;
  }

  if (!response.ok) {
    throw new Error('Club overview could not be loaded');
  }

  const payload = (await response.json()) as ClubResponse;
  return payload.data;
});

export async function generateMetadata({ params }: ClubPageProps): Promise<Metadata> {
  const { slug } = await params;
  const overview = await getClubOverview(slug);
  if (!overview) {
    return { title: 'Verein nicht gefunden', robots: { index: false } };
  }

  return pageMetadata(env.WEB_URL, {
    title: overview.club.name,
    description: `Aktuelle Vereinsnews, Spiele, Ergebnisse und Tabellenstände für ${overview.club.name}.`,
    path: `/vereine/${encodeURIComponent(overview.club.slug)}`,
  });
}

export default async function ClubPage({ params }: ClubPageProps) {
  const { slug } = await params;
  const overview = await getClubOverview(slug);

  if (!overview) {
    notFound();
  }

  const path = `/vereine/${encodeURIComponent(overview.club.slug)}`;
  return (
    <>
      <JsonLd
        data={[
          sportsTeamJsonLd({ name: overview.club.name, url: absoluteUrl(env.WEB_URL, path) }),
          breadcrumbJsonLd(env.WEB_URL, [
            { name: 'Start', path: '/' },
            { name: overview.club.name, path },
          ]),
        ]}
      />
      <ClubDetail overview={overview} apiUrl={env.API_URL} />
    </>
  );
}
