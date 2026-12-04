import {
  NewsOverview,
  type ArticleResponse,
  type Club,
  type Competition,
} from '../../features/articles/news-overview';
import { env } from '../../lib/env';
import { fetchPublicData } from '../../lib/server-api';
import { pageMetadata } from '../../lib/seo';

export const metadata = pageMetadata(env.WEB_URL, {
  title: 'News',
  description:
    'Alle aktuellen Nachrichten zum österreichischen Fußball, filterbar nach Verein und Bewerb.',
  path: '/news',
});

export default async function NewsPage() {
  const [page, clubs, competitions] = await Promise.all([
    fetchPublicData<ArticleResponse['data']>('/articles?limit=12'),
    fetchPublicData<Club[]>('/clubs'),
    fetchPublicData<Competition[]>('/competitions'),
  ]);
  const initial =
    page?.data && clubs?.data && competitions?.data
      ? { page: page.data, clubs: clubs.data, competitions: competitions.data }
      : undefined;
  return <NewsOverview apiUrl={env.API_URL} initial={initial} />;
}
