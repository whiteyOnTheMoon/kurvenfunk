import {
  SEARCH_INDEXES,
  SEARCH_RESULTS_PER_GROUP_MAX,
  type ArticleSearchResult,
  type ClubSearchResult,
  type SearchResponse,
  type ThreadSearchResult,
} from '@kurvenfunk/types';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/** Added to Meilisearch's 0..1 ranking score for the favourite club (234). */
export const FAVORITE_CLUB_BONUS = 0.15;
const TIMEOUT_MS = 3_000;

type Ranked<T> = T & { _rankingScore?: number };

interface MultiSearchResponse {
  results: { indexUid: string; hits: Ranked<Record<string, unknown>>[] }[];
}

export interface SearchQuery {
  q: string;
  limit: number;
  favoriteClubId?: string;
}

function unavailable(): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: 'SEARCH_UNAVAILABLE',
    message: 'Die Suche ist vorübergehend nicht verfügbar.',
  });
}

/**
 * Re-ranks by relevance plus a fixed bonus for the favourite club and cuts to
 * `limit`. Stable for equal scores, so Meilisearch's own order (recency as
 * tie-breaker) is kept.
 */
export function rankWithFavorite<T>(
  hits: Ranked<T>[],
  limit: number,
  isFavorite: (hit: T) => boolean,
): T[] {
  return hits
    .map((hit, index) => ({
      hit,
      index,
      score: (hit._rankingScore ?? 0) + (isFavorite(hit) ? FAVORITE_CLUB_BONUS : 0),
    }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit)
    .map(({ hit }) => {
      const rest = { ...hit };
      delete rest._rankingScore;
      return rest;
    });
}

/** 233: one multi-search request, results grouped by type. */
@Injectable()
export class SearchService {
  private readonly baseUrl: string;
  private readonly key: string | undefined;

  constructor(
    config: ConfigService,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.baseUrl = config.get<string>('MEILI_URL', 'http://meilisearch:7700').replace(/\/$/u, '');
    this.key = config.get<string>('MEILI_SEARCH_KEY');
  }

  async search({ q, limit, favoriteClubId }: SearchQuery): Promise<SearchResponse> {
    if (!this.key) throw unavailable();
    // Fetch more than shown so the favourite-club bonus can promote results.
    const fetchLimit = Math.min(limit * 2, SEARCH_RESULTS_PER_GROUP_MAX * 2);
    const query = (indexUid: string) => ({
      indexUid,
      q,
      limit: fetchLimit,
      showRankingScore: true,
    });

    let response: Response;
    try {
      response = await this.fetchImpl(this.baseUrl + '/multi-search', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + this.key, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          queries: [
            query(SEARCH_INDEXES.ARTICLES),
            query(SEARCH_INDEXES.CLUBS),
            query(SEARCH_INDEXES.THREADS),
          ],
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw unavailable();
    }
    // A missing index (fresh install before the first rebuild) is also 503.
    if (!response.ok) throw unavailable();
    const body = (await response.json()) as MultiSearchResponse;
    const hitsOf = <T>(uid: string) =>
      (body.results.find((result) => result.indexUid === uid)?.hits ?? []) as Ranked<T>[];

    return {
      query: q,
      articles: rankWithFavorite(
        hitsOf<ArticleSearchResult>(SEARCH_INDEXES.ARTICLES),
        limit,
        (hit) => !!favoriteClubId && hit.clubIds.includes(favoriteClubId),
      ),
      clubs: rankWithFavorite(
        hitsOf<ClubSearchResult>(SEARCH_INDEXES.CLUBS),
        limit,
        (hit) => hit.id === favoriteClubId,
      ),
      threads: rankWithFavorite(
        hitsOf<ThreadSearchResult>(SEARCH_INDEXES.THREADS),
        limit,
        (hit) => !!favoriteClubId && hit.clubId === favoriteClubId,
      ),
    };
  }
}
