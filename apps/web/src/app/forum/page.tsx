import { ForumOverview } from '../../features/forum/forum-overview';
import { env } from '../../lib/env';
import { pageMetadata } from '../../lib/seo';

export const metadata = pageMetadata(env.WEB_URL, {
  title: 'Forum',
  description: 'Diskussionen der Kurvenfunk-Community zu Vereinen, Spielen und Artikeln.',
  path: '/forum',
});

export default function ForumPage() {
  return <ForumOverview apiUrl={env.API_URL} />;
}
