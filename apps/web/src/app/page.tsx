import { cookies } from 'next/headers';

import {
  PersonalizedStartpage,
  type PublicMatch,
  type PublicStanding,
  type StartpageResponse,
} from '../features/personalization/personalized-startpage';
import { env } from '../lib/env';
import { fetchPublicData } from '../lib/server-api';
import { SESSION_HINT_COOKIE } from '../lib/session-hint';
import { pageMetadata } from '../lib/seo';

export const metadata = pageMetadata(env.WEB_URL, {
  path: '/',
  description:
    'Aktuelle News, Spiele, Ergebnisse und die Tabelle der österreichischen Bundesliga – und die Fan-Community dazu.',
});

async function loadNeutralStartpage() {
  const [startpage, schedule, table] = await Promise.all([
    fetchPublicData<StartpageResponse>('/articles/startpage/neutral'),
    fetchPublicData<{ matches: PublicMatch[] }>('/matches?competition=austrian-bundesliga'),
    fetchPublicData<{ standings: PublicStanding[] }>('/standings/austrian-bundesliga'),
  ]);
  return startpage?.data
    ? {
        startpage: startpage.data,
        matches: schedule?.data?.matches ?? [],
        tableRows: table?.data?.standings ?? [],
        now: Date.now(),
      }
    : undefined;
}

export default async function Home() {
  // Browsers that signed in before get their personalised page in the
  // client; everyone else receives the neutral startpage in the HTML.
  if ((await cookies()).get(SESSION_HINT_COOKIE)?.value === '1') {
    return <PersonalizedStartpage apiUrl={env.API_URL} />;
  }
  return <PersonalizedStartpage apiUrl={env.API_URL} initial={await loadNeutralStartpage()} />;
}
