'use client';

import { Button, EmptyState, Select, Skeleton } from '@kurvenfunk/ui';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';

import styles from './news-overview.module.css';

export interface Club {
  id: string;
  name: string;
  shortName: string | null;
  slug: string;
}

export interface Competition {
  id: string;
  name: string;
  shortName: string | null;
  slug: string;
}

interface Article {
  id: string;
  title: string;
  slug: string;
  lead: string | null;
  publishedAt: string;
  isTopNews: boolean;
  competition: Competition | null;
  clubs: Club[];
}

export interface ArticleResponse {
  data: {
    items: Article[];
    pagination: {
      nextCursor: string | null;
      hasNextPage: boolean;
    };
  };
}

interface ClubResponse {
  data: Club[];
}

interface CompetitionResponse {
  data: Competition[];
}

/** 27.262: first page and filter options rendered on the server. */
export interface NewsOverviewInitialData {
  page: ArticleResponse['data'];
  clubs: Club[];
  competitions: Competition[];
}

interface NewsOverviewProps {
  initial?: NewsOverviewInitialData;
  apiUrl: string;
}

function formatPublishedAt(value: string) {
  return new Intl.DateTimeFormat('de-AT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(value));
}

function ArticleCard({ article }: { article: Article }) {
  const category =
    article.competition?.shortName ??
    article.competition?.name ??
    article.clubs[0]?.shortName ??
    article.clubs[0]?.name ??
    'Fußball';

  return (
    <article className={`${styles.newsCard} ${article.isTopNews ? styles.newsCardFeatured : ''}`}>
      <div className={styles.newsCardMeta}>
        <span>{category}</span>
        <span>{formatPublishedAt(article.publishedAt)}</span>
      </div>

      <h2>{article.title}</h2>

      {article.lead ? <p>{article.lead}</p> : null}

      {article.clubs.length > 0 ? (
        <div className={styles.clubList} aria-label="Vereine">
          {article.clubs.map((club) => (
            <span key={club.id}>{club.shortName ?? club.name}</span>
          ))}
        </div>
      ) : null}

      <Link href={`/artikel/${article.slug}`} className={styles.readMore}>
        Weiterlesen →
      </Link>
      <Link href={'/forum/artikel/' + encodeURIComponent(article.slug)} className={styles.readMore}>
        Diskutieren
      </Link>
    </article>
  );
}

export function NewsOverview({ apiUrl, initial }: NewsOverviewProps) {
  const [articles, setArticles] = useState<Article[]>(initial?.page.items ?? []);
  const [clubs, setClubs] = useState<Club[]>(initial?.clubs ?? []);
  const [competitions, setCompetitions] = useState<Competition[]>(initial?.competitions ?? []);
  // The unfiltered first page is already in the server HTML.
  const skipInitialArticles = useRef(initial !== undefined);

  const [clubFilter, setClubFilter] = useState('');
  const [competitionFilter, setCompetitionFilter] = useState('');

  const [nextCursor, setNextCursor] = useState<string | null>(
    initial?.page.pagination.nextCursor ?? null,
  );
  const [hasNextPage, setHasNextPage] = useState(initial?.page.pagination.hasNextPage ?? false);

  const [isLoading, setIsLoading] = useState(initial === undefined);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const requestArticles = useCallback(
    async ({ cursor, signal }: { cursor?: string; signal?: AbortSignal }) => {
      const params = new URLSearchParams({
        limit: '12',
      });

      if (clubFilter) {
        params.set('club', clubFilter);
      }

      if (competitionFilter) {
        params.set('competition', competitionFilter);
      }

      if (cursor) {
        params.set('cursor', cursor);
      }

      const response = await fetch(`${apiUrl}/api/v1/articles?${params.toString()}`, {
        signal,
      });

      if (!response.ok) {
        throw new Error('News konnten nicht geladen werden.');
      }

      const payload = (await response.json()) as ArticleResponse;

      return payload.data;
    },
    [apiUrl, clubFilter, competitionFilter],
  );

  const filtersFromServer = initial !== undefined;
  useEffect(() => {
    if (filtersFromServer) return;
    const controller = new AbortController();

    async function loadFilters() {
      try {
        const [clubsResponse, competitionsResponse] = await Promise.all([
          fetch(`${apiUrl}/api/v1/clubs`, {
            signal: controller.signal,
          }),
          fetch(`${apiUrl}/api/v1/competitions`, {
            signal: controller.signal,
          }),
        ]);

        if (!clubsResponse.ok || !competitionsResponse.ok) {
          return;
        }

        const [clubsPayload, competitionsPayload] = (await Promise.all([
          clubsResponse.json(),
          competitionsResponse.json(),
        ])) as [ClubResponse, CompetitionResponse];

        setClubs(clubsPayload.data);
        setCompetitions(competitionsPayload.data);
      } catch (loadError) {
        if (loadError instanceof DOMException && loadError.name === 'AbortError') {
          return;
        }
      }
    }

    void loadFilters();

    return () => {
      controller.abort();
    };
  }, [apiUrl, filtersFromServer]);

  useEffect(() => {
    if (skipInitialArticles.current) {
      skipInitialArticles.current = false;
      return;
    }
    const controller = new AbortController();

    async function loadArticles() {
      try {
        const data = await requestArticles({
          signal: controller.signal,
        });

        if (controller.signal.aborted) {
          return;
        }

        setArticles(data.items);
        setNextCursor(data.pagination.nextCursor);
        setHasNextPage(data.pagination.hasNextPage);
      } catch (loadError) {
        if (loadError instanceof DOMException && loadError.name === 'AbortError') {
          return;
        }

        setError(
          loadError instanceof Error ? loadError.message : 'News konnten nicht geladen werden.',
        );
        setArticles([]);
        setNextCursor(null);
        setHasNextPage(false);
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    }

    void loadArticles();

    return () => {
      controller.abort();
    };
  }, [requestArticles]);

  async function loadMore() {
    if (!nextCursor || isLoadingMore) {
      return;
    }

    setIsLoadingMore(true);
    setError(null);

    try {
      const data = await requestArticles({
        cursor: nextCursor,
      });

      setArticles((current) => [...current, ...data.items]);
      setNextCursor(data.pagination.nextCursor);
      setHasNextPage(data.pagination.hasNextPage);
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : 'Weitere News konnten nicht geladen werden.',
      );
    } finally {
      setIsLoadingMore(false);
    }
  }

  return (
    <main className={styles.page}>
      <header className={styles.pageHeader}>
        <div>
          <span className={styles.eyebrow}>Kurvenfunk</span>
          <h1>News</h1>
          <p>Aktuelle Meldungen aus dem österreichischen Fußball.</p>
        </div>
      </header>

      <section className={styles.filters} aria-label="News filtern">
        <label>
          <span>Verein</span>
          <Select
            value={clubFilter}
            onChange={(event) => {
              setIsLoading(true);
              setError(null);
              setClubFilter(event.target.value);
            }}
          >
            <option value="">Alle Vereine</option>
            {clubs.map((club) => (
              <option key={club.id} value={club.slug}>
                {club.shortName ?? club.name}
              </option>
            ))}
          </Select>
        </label>

        <label>
          <span>Wettbewerb</span>
          <Select
            value={competitionFilter}
            onChange={(event) => {
              setIsLoading(true);
              setError(null);
              setCompetitionFilter(event.target.value);
            }}
          >
            <option value="">Alle Wettbewerbe</option>
            {competitions.map((competition) => (
              <option key={competition.id} value={competition.slug}>
                {competition.shortName ?? competition.name}
              </option>
            ))}
          </Select>
        </label>

        {(clubFilter || competitionFilter) && (
          <Button
            variant="ghost"
            onClick={() => {
              setIsLoading(true);
              setError(null);
              setClubFilter('');
              setCompetitionFilter('');
            }}
          >
            Filter zurücksetzen
          </Button>
        )}
      </section>

      {error ? <div className={styles.error}>{error}</div> : null}

      {isLoading ? (
        <div className={styles.newsGrid} aria-label="News werden geladen">
          {Array.from({ length: 6 }, (_, index) => (
            <Skeleton key={index} className={styles.skeletonCard} />
          ))}
        </div>
      ) : articles.length === 0 ? (
        <EmptyState title="Keine News gefunden">
          <p>Für diese Filterkombination sind derzeit keine Artikel vorhanden.</p>
        </EmptyState>
      ) : (
        <>
          <div className={styles.newsGrid}>
            {articles.map((article) => (
              <ArticleCard key={article.id} article={article} />
            ))}
          </div>

          {hasNextPage ? (
            <div className={styles.pagination}>
              <Button variant="secondary" disabled={isLoadingMore} onClick={loadMore}>
                {isLoadingMore ? 'Wird geladen …' : 'Weitere News laden'}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </main>
  );
}
