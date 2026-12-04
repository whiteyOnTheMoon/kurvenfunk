import { ClubForumPage } from '../../../../features/forum/club-forum-page';
import { env } from '../../../../lib/env';
import { pageMetadata } from '../../../../lib/seo';
import { fetchPublicData } from '../../../../lib/server-api';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const club = await fetchPublicData<{ name: string }>(`/clubs/${encodeURIComponent(slug)}`);
  return pageMetadata(env.WEB_URL, {
    title: club?.data ? `${club.data.name} – Fanforum` : 'Fanforum',
    description: club?.data
      ? `Diskussionen der Fans von ${club.data.name} auf Kurvenfunk.`
      : undefined,
    path: `/forum/verein/${encodeURIComponent(slug)}`,
  });
}

export default async function ClubForumRoute({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <ClubForumPage apiUrl={env.API_URL} clubSlug={slug} />;
}
