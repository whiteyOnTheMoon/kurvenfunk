import { StandingsPage, type StandingsData } from '../../features/standings/standings-page';
import { env } from '../../lib/env';
import { fetchPublicData } from '../../lib/server-api';

export default async function TablePage() {
  const standings = await fetchPublicData<StandingsData>('/standings/austrian-bundesliga');
  return <StandingsPage apiUrl={env.API_URL} initialData={standings?.data} />;
}
