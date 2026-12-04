import { env } from './env';

/** Server-side budget per call: a slow API must not hold the HTML back. */
const SERVER_FETCH_TIMEOUT_MS = 2500;

/**
 * 27.262: loads public API data while rendering on the server, so the first
 * HTML already carries the content (LCP, crawlers). Returns `undefined` on
 * any failure; the client component then loads the data itself as before.
 * Never send credentials from here: this is public, uncached-per-user data.
 */
export async function fetchPublicData<T>(path: string): Promise<{ data: T | null } | undefined> {
  try {
    const response = await fetch(`${env.API_URL}/api/v1${path}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(SERVER_FETCH_TIMEOUT_MS),
    });
    if (!response.ok) return undefined;
    const body = (await response.json()) as { data?: T | null };
    return { data: body.data ?? null };
  } catch {
    return undefined;
  }
}
