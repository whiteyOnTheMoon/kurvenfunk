import { ArticleDiscussionDirectory } from '../../../features/forum/article-discussion-directory';
import { env } from '../../../lib/env';
import { pageMetadata } from '../../../lib/seo';

export const metadata = pageMetadata(env.WEB_URL, {
  title: 'Artikel-Diskussionen',
  description: 'Diskussionen der Community zu Kurvenfunk-Artikeln.',
  path: '/forum/artikel',
});

export default function ForumArticleDiscussionsPage() {
  return <ArticleDiscussionDirectory apiUrl={env.API_URL} />;
}
