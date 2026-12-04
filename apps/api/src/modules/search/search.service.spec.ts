import type { ConfigService } from '@nestjs/config';

import { searchQuerySchema } from './search.controller';
import { FAVORITE_CLUB_BONUS, rankWithFavorite, SearchService } from './search.service';

const config = (values: Record<string, string | undefined>) =>
  ({
    get: (key: string, fallback?: string) => values[key] ?? fallback,
  }) as unknown as ConfigService;

const FAV = '00000000-0000-4000-8000-0000000000c1';

describe('Phase 24.233/234 – search API', () => {
  it('validates query length, limit and favourite club id', () => {
    expect(searchQuerySchema.parse({ q: '  rapid ' })).toEqual({ q: 'rapid', limit: 5 });
    expect(searchQuerySchema.safeParse({ q: 'r' }).success).toBe(false);
    expect(searchQuerySchema.safeParse({ q: 'x'.repeat(101) }).success).toBe(false);
    expect(searchQuerySchema.safeParse({ q: 'rapid', limit: '11' }).success).toBe(false);
    expect(searchQuerySchema.safeParse({ q: 'rapid', club: 'nope' }).success).toBe(false);
    expect(searchQuerySchema.safeParse({ q: 'rapid', filter: 'x' }).success).toBe(false);
  });

  it('234: favourite-club bonus promotes close results but not irrelevant ones', () => {
    const hits = [
      { id: 'a', clubId: null, _rankingScore: 0.9 },
      { id: 'b', clubId: FAV, _rankingScore: 0.8 },
      { id: 'c', clubId: FAV, _rankingScore: 0.5 },
      { id: 'd', clubId: null, _rankingScore: 0.8 },
    ];
    const ranked = rankWithFavorite(hits, 3, (hit) => hit.clubId === FAV);
    expect(ranked.map((hit) => hit.id)).toEqual(['b', 'a', 'd']);
    expect(ranked[0]).not.toHaveProperty('_rankingScore');
    expect(FAVORITE_CLUB_BONUS).toBeLessThan(0.3);
  });

  it('keeps Meilisearch order (recency tie-breaker) for equal scores', () => {
    const hits = [
      { id: 'new', _rankingScore: 1 },
      { id: 'old', _rankingScore: 1 },
    ];
    expect(rankWithFavorite(hits, 5, () => false).map((hit) => hit.id)).toEqual(['new', 'old']);
  });

  it('sends one multi-search with the search-only key and groups the results', async () => {
    const fetchImpl = jest.fn<Promise<Response>, [string, RequestInit]>().mockResolvedValue(
      new Response(
        JSON.stringify({
          results: [
            {
              indexUid: 'articles',
              hits: [
                { id: 'x', clubIds: [], _rankingScore: 0.9 },
                { id: 'y', clubIds: [FAV], _rankingScore: 0.85 },
              ],
            },
            { indexUid: 'clubs', hits: [{ id: FAV, _rankingScore: 0.5 }] },
            { indexUid: 'threads', hits: [] },
          ],
        }),
      ),
    );
    const service = new SearchService(
      config({ MEILI_URL: 'http://meili:7700/', MEILI_SEARCH_KEY: 'search-key' }),
      fetchImpl,
    );
    const result = await service.search({ q: 'rapid', limit: 5, favoriteClubId: FAV });
    expect(result).toEqual({
      query: 'rapid',
      articles: [
        { id: 'y', clubIds: [FAV] },
        { id: 'x', clubIds: [] },
      ],
      clubs: [{ id: FAV }],
      threads: [],
    });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('http://meili:7700/multi-search');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer search-key' });
    const body = JSON.parse(init.body as string) as {
      queries: { indexUid: string; limit: number }[];
    };
    expect(body.queries.map((query) => query.indexUid)).toEqual(['articles', 'clubs', 'threads']);
    expect(body.queries[0].limit).toBe(10);
  });

  it('answers 503 without key, on network errors and on Meilisearch errors', async () => {
    await expect(
      new SearchService(config({}), jest.fn()).search({ q: 'rapid', limit: 5 }),
    ).rejects.toMatchObject({ response: { code: 'SEARCH_UNAVAILABLE' } });
    const down = jest
      .fn<Promise<Response>, [string, RequestInit]>()
      .mockRejectedValue(new Error('x'));
    await expect(
      new SearchService(config({ MEILI_SEARCH_KEY: 'k' }), down).search({ q: 'rapid', limit: 5 }),
    ).rejects.toMatchObject({ status: 503 });
    const missing = jest
      .fn<Promise<Response>, [string, RequestInit]>()
      .mockResolvedValue(new Response('{}', { status: 404 }));
    await expect(
      new SearchService(config({ MEILI_SEARCH_KEY: 'k' }), missing).search({
        q: 'rapid',
        limit: 5,
      }),
    ).rejects.toMatchObject({ status: 503 });
  });
});
