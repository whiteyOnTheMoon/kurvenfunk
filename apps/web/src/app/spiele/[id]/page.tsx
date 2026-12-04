import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';

import { JsonLd } from '../../../components/seo/json-ld';
import { MatchDetail, type MatchDetailData } from '../../../features/matches/match-detail';
import { env } from '../../../lib/env';
import { absoluteUrl, breadcrumbJsonLd, pageMetadata, sportsEventJsonLd } from '../../../lib/seo';

interface MatchPageProps {
  params: Promise<{
    id: string;
  }>;
}

interface MatchResponse {
  data: MatchDetailData;
}

const getMatch = cache(async (id: string): Promise<MatchDetailData | null> => {
  const apiUrl = process.env.API_URL;

  if (!apiUrl) {
    throw new Error('API_URL is not configured');
  }

  const response = await fetch(`${apiUrl}/api/v1/matches/${encodeURIComponent(id)}`, {
    cache: 'no-store',
  });

  if (response.status === 404) {
    return null;
  }

  if (!response.ok) {
    throw new Error('Match could not be loaded');
  }

  const payload = (await response.json()) as MatchResponse;

  return payload.data;
});

export async function generateMetadata({ params }: MatchPageProps): Promise<Metadata> {
  const { id } = await params;
  const match = await getMatch(id);
  if (!match) {
    return { title: 'Spiel nicht gefunden', robots: { index: false } };
  }
  return pageMetadata(env.WEB_URL, {
    title: `${match.homeClub.name} – ${match.awayClub.name}`,
    description: `${match.competition.name}: ${match.homeClub.name} gegen ${match.awayClub.name}. Spielstand, Termin und zugehörige Nachrichten.`,
    path: `/spiele/${encodeURIComponent(match.id)}`,
  });
}

export default async function MatchPage({ params }: MatchPageProps) {
  const { id } = await params;
  const match = await getMatch(id);

  if (!match) {
    notFound();
  }

  const path = `/spiele/${encodeURIComponent(match.id)}`;
  const clubUrl = (slug: string) =>
    absoluteUrl(env.WEB_URL, `/vereine/${encodeURIComponent(slug)}`);
  const name = `${match.homeClub.name} – ${match.awayClub.name}`;
  return (
    <>
      <JsonLd
        data={[
          sportsEventJsonLd({
            url: absoluteUrl(env.WEB_URL, path),
            kickoff: match.kickoff,
            status: match.status,
            competitionName: match.competition.name,
            home: { name: match.homeClub.name, url: clubUrl(match.homeClub.slug) },
            away: { name: match.awayClub.name, url: clubUrl(match.awayClub.slug) },
          }),
          breadcrumbJsonLd(env.WEB_URL, [
            { name: 'Start', path: '/' },
            { name: 'Spiele', path: '/spiele' },
            { name, path },
          ]),
        ]}
      />
      <MatchDetail match={match} />
    </>
  );
}
