import { ClubThreadDetail } from '../../../../../../features/forum/club-thread-detail';
import { env } from '../../../../../../lib/env';
import { pageMetadata } from '../../../../../../lib/seo';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string; threadSlug: string }>;
}) {
  const { slug, threadSlug } = await params;
  return pageMetadata(env.WEB_URL, {
    title: 'Fanforum',
    path: `/forum/verein/${encodeURIComponent(slug)}/thema/${encodeURIComponent(threadSlug)}`,
  });
}

export default async function ClubThreadDetailRoute({
  params,
}: {
  params: Promise<{ slug: string; threadSlug: string }>;
}) {
  const { slug, threadSlug } = await params;
  return <ClubThreadDetail apiUrl={env.API_URL} clubSlug={slug} threadSlug={threadSlug} />;
}
