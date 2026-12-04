/**
 * Phase 24 search contract shared by the API (queries) and the worker
 * (indexing). PostgreSQL is the source of truth: every index can be rebuilt
 * from it at any time (Masterplan 2.7 / 236).
 */
export const SEARCH_INDEXES = {
  ARTICLES: 'articles',
  CLUBS: 'clubs',
  THREADS: 'threads',
} as const;

export type SearchIndexName = (typeof SEARCH_INDEXES)[keyof typeof SEARCH_INDEXES];

export const SEARCH_INDEX_JOB_NAMES = {
  SYNC: 'sync-incremental',
  REINDEX: 'reindex-full',
} as const;

/** Only publicly visible, non-sensitive fields; never content bodies or authors. */
export interface ArticleSearchDocument {
  id: string;
  slug: string;
  title: string;
  lead: string | null;
  clubIds: string[];
  clubNames: string[];
  competitionName: string | null;
  /** Unix epoch seconds, for sorting and recency. */
  publishedAt: number;
  url: string;
}

export interface ClubSearchDocument {
  id: string;
  slug: string;
  name: string;
  shortName: string | null;
  url: string;
}

export interface ThreadSearchDocument {
  id: string;
  slug: string;
  title: string;
  forumName: string;
  clubId: string | null;
  clubName: string | null;
  lastPostAt: number | null;
  url: string;
}

/**
 * Fixed uid of the search-only API key. Meilisearch derives the key value as
 * HMAC-SHA256(masterKey, uid); see infrastructure/scripts/meilisearch.
 */
export const SEARCH_API_KEY_UID = '5f1e3c3a-6b7d-4c56-9a2b-24a0c0de5ea5';

export const SEARCH_QUERY_MAX_LENGTH = 100;
export const SEARCH_RESULTS_PER_GROUP_MAX = 10;

export type ArticleSearchResult = Omit<ArticleSearchDocument, 'clubNames' | 'competitionName'>;
export type ClubSearchResult = ClubSearchDocument;
export type ThreadSearchResult = ThreadSearchDocument;

/** GET /search – results grouped by type (233). */
export interface SearchResponse {
  query: string;
  articles: ArticleSearchResult[];
  clubs: ClubSearchResult[];
  threads: ThreadSearchResult[];
}
