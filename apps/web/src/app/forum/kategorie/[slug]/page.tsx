import { ForumOverview } from '../../../../features/forum/forum-overview';
import { env } from '../../../../lib/env';
import { pageMetadata } from '../../../../lib/seo';
import { fetchPublicData } from '../../../../lib/server-api';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const category = await fetchPublicData<{ name: string; description: string | null }>(
    `/forums/categories/${encodeURIComponent(slug)}`,
  );
  return pageMetadata(env.WEB_URL, {
    title: category?.data ? `${category.data.name} – Forum` : 'Forum',
    description: category?.data?.description ?? undefined,
    path: `/forum/kategorie/${encodeURIComponent(slug)}`,
  });
}

export default async function ForumCategoryPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <ForumOverview apiUrl={env.API_URL} categorySlug={slug} />;
}
