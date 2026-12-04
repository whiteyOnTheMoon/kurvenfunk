import type { DatabaseClient, Prisma } from '@kurvenfunk/database';
import {
  SEARCH_INDEXES,
  type ArticleSearchDocument,
  type ClubSearchDocument,
  type SearchIndexName,
  type ThreadSearchDocument,
} from '@kurvenfunk/types';

const RELEVANCE_RULES = ['words', 'typo', 'proximity', 'attribute', 'sort', 'exactness'];

/** Index settings: only public, non-sensitive fields are searchable. */
export const INDEX_SETTINGS: Record<SearchIndexName, Record<string, unknown>> = {
  [SEARCH_INDEXES.ARTICLES]: {
    searchableAttributes: ['title', 'lead', 'clubNames', 'competitionName'],
    filterableAttributes: ['clubIds'],
    sortableAttributes: ['publishedAt'],
    // 234: relevance first, then recency as tie-breaker.
    rankingRules: [...RELEVANCE_RULES, 'publishedAt:desc'],
    displayedAttributes: ['id', 'slug', 'title', 'lead', 'clubIds', 'publishedAt', 'url'],
  },
  [SEARCH_INDEXES.CLUBS]: {
    searchableAttributes: ['name', 'shortName'],
    displayedAttributes: ['id', 'slug', 'name', 'shortName', 'url'],
  },
  [SEARCH_INDEXES.THREADS]: {
    searchableAttributes: ['title', 'clubName', 'forumName'],
    filterableAttributes: ['clubId'],
    sortableAttributes: ['lastPostAt'],
    rankingRules: [...RELEVANCE_RULES, 'lastPostAt:desc'],
    displayedAttributes: [
      'id',
      'slug',
      'title',
      'forumName',
      'clubId',
      'clubName',
      'lastPostAt',
      'url',
    ],
  },
};

const epoch = (date: Date) => Math.floor(date.getTime() / 1000);

/** Same visibility as the public article API. */
export function visibleArticleWhere(now: Date): Prisma.ArticleWhereInput {
  return { status: 'PUBLISHED', publishedAt: { lte: now }, deletedAt: null };
}

/** Same visibility as the public forum API (Phase 22). */
export const visibleThreadWhere: Prisma.ThreadWhereInput = {
  status: { in: ['OPEN', 'LOCKED'] },
  mergedIntoThreadId: null,
  forum: {
    is: {
      active: true,
      category: { active: true },
      OR: [{ clubId: null }, { club: { is: { active: true } } }],
    },
  },
};

const articleSelect = {
  id: true,
  slug: true,
  title: true,
  lead: true,
  publishedAt: true,
  competition: { select: { name: true } },
  clubs: { select: { club: { select: { id: true, name: true } } } },
} satisfies Prisma.ArticleSelect;

const threadSelect = {
  id: true,
  slug: true,
  title: true,
  lastPostAt: true,
  forum: {
    select: {
      name: true,
      club: { select: { id: true, name: true, slug: true } },
      category: { select: { slug: true } },
    },
  },
} satisfies Prisma.ThreadSelect;

export function articleDocument(
  row: Prisma.ArticleGetPayload<{ select: typeof articleSelect }>,
): ArticleSearchDocument {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    lead: row.lead,
    clubIds: row.clubs.map((entry) => entry.club.id),
    clubNames: row.clubs.map((entry) => entry.club.name),
    competitionName: row.competition?.name ?? null,
    publishedAt: epoch(row.publishedAt ?? new Date(0)),
    url: '/artikel/' + encodeURIComponent(row.slug),
  };
}

export function clubDocument(row: {
  id: string;
  slug: string;
  name: string;
  shortName: string | null;
}): ClubSearchDocument {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    shortName: row.shortName,
    url: '/vereine/' + encodeURIComponent(row.slug),
  };
}

export function threadDocument(
  row: Prisma.ThreadGetPayload<{ select: typeof threadSelect }>,
): ThreadSearchDocument {
  const club = row.forum.club;
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    forumName: row.forum.name,
    clubId: club?.id ?? null,
    clubName: club?.name ?? null,
    lastPostAt: row.lastPostAt ? epoch(row.lastPostAt) : null,
    url: club
      ? `/forum/verein/${encodeURIComponent(club.slug)}/thema/${encodeURIComponent(row.slug)}`
      : `/forum/kategorie/${encodeURIComponent(row.forum.category.slug)}`,
  };
}

export interface SourceRows {
  /** Visible documents among the given IDs (or the next page when ids is null). */
  visible(
    ids: string[] | null,
    afterId: string | null,
    take: number,
    now: Date,
  ): Promise<{
    documents: object[];
    lastId: string | null;
  }>;
  /** IDs changed since the watermark that may need an index update. */
  changedSince(since: Date): Promise<string[]>;
}

function page<T extends { id: string }>(rows: T[], map: (row: T) => object) {
  return { documents: rows.map(map), lastId: rows.at(-1)?.id ?? null };
}

/** Per-index read access to PostgreSQL, the single source of truth. */
export function sourcesFor(database: DatabaseClient): Record<SearchIndexName, SourceRows> {
  const idFilter = (ids: string[] | null, afterId: string | null) => ({
    ...(ids ? { id: { in: ids } } : {}),
    ...(afterId ? { id: { gt: afterId } } : {}),
  });
  return {
    [SEARCH_INDEXES.ARTICLES]: {
      visible: async (ids, afterId, take, now) =>
        page(
          await database.article.findMany({
            where: { ...visibleArticleWhere(now), ...idFilter(ids, afterId) },
            select: articleSelect,
            orderBy: { id: 'asc' },
            take,
          }),
          articleDocument,
        ),
      changedSince: async (since) => {
        const [articles, links, due] = await Promise.all([
          database.article.findMany({ where: { updatedAt: { gte: since } }, select: { id: true } }),
          // Club assignment and club renames do not touch Article.updatedAt.
          database.articleClub.findMany({
            where: { OR: [{ createdAt: { gte: since } }, { club: { updatedAt: { gte: since } } }] },
            select: { articleId: true },
          }),
          // Scheduled articles become visible when publishedAt passes.
          database.article.findMany({
            where: { status: 'PUBLISHED', publishedAt: { gte: since, lte: new Date() } },
            select: { id: true },
          }),
        ]);
        return [
          ...new Set([
            ...articles.map((row) => row.id),
            ...due.map((row) => row.id),
            ...links.map((row) => row.articleId),
          ]),
        ];
      },
    },
    [SEARCH_INDEXES.CLUBS]: {
      visible: async (ids, afterId, take) =>
        page(
          await database.club.findMany({
            where: { active: true, ...idFilter(ids, afterId) },
            select: { id: true, slug: true, name: true, shortName: true },
            orderBy: { id: 'asc' },
            take,
          }),
          clubDocument,
        ),
      changedSince: async (since) =>
        (
          await database.club.findMany({
            where: { updatedAt: { gte: since } },
            select: { id: true },
          })
        ).map((row) => row.id),
    },
    [SEARCH_INDEXES.THREADS]: {
      visible: async (ids, afterId, take) =>
        page(
          await database.thread.findMany({
            where: { ...visibleThreadWhere, ...idFilter(ids, afterId) },
            select: threadSelect,
            orderBy: { id: 'asc' },
            take,
          }),
          threadDocument,
        ),
      // Visibility also depends on forum, category and club flags.
      changedSince: async (since) =>
        (
          await database.thread.findMany({
            where: {
              OR: [
                { updatedAt: { gte: since } },
                { forum: { updatedAt: { gte: since } } },
                { forum: { category: { updatedAt: { gte: since } } } },
                { forum: { club: { is: { updatedAt: { gte: since } } } } },
              ],
            },
            select: { id: true },
          })
        ).map((row) => row.id),
    },
  };
}
