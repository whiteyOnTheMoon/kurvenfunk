import { MatchSchedulePage } from '../../features/matches/match-schedule-page';
import { env } from '../../lib/env';
import { pageMetadata } from '../../lib/seo';

export const metadata = pageMetadata(env.WEB_URL, {
  title: 'Spiele',
  description: 'Spielplan und Ergebnisse der österreichischen Bundesliga.',
  path: '/spiele',
});

export default function MatchesPage() {
  return <MatchSchedulePage apiUrl={env.API_URL} />;
}
