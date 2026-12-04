import type { Metadata } from 'next';

import { SearchPage } from '../../features/search/search-page';
import { env } from '../../lib/env';

export const metadata: Metadata = {
  title: 'Suche | Kurvenfunk',
  // Result pages are thin duplicates of the linked content.
  robots: { index: false, follow: true },
};

export default async function SuchePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { q } = await searchParams;
  return <SearchPage apiUrl={env.API_URL} initialQuery={typeof q === 'string' ? q : ''} />;
}
