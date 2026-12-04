'use client';

import Link from 'next/link';
import { useEffect, useId, useState } from 'react';

import { useAuth } from '../auth/auth-provider';
import styles from './search-page.module.css';

/** Mirrors SearchResponse in @kurvenfunk/types (GET /api/v1/search). */
interface SearchResponse {
  query: string;
  articles: {
    id: string;
    title: string;
    lead: string | null;
    publishedAt: number;
    url: string;
  }[];
  clubs: { id: string; name: string; shortName: string | null; url: string }[];
  threads: {
    id: string;
    title: string;
    forumName: string;
    clubName: string | null;
    lastPostAt: number | null;
    url: string;
  }[];
}

const MIN_QUERY_LENGTH = 2;
const MAX_QUERY_LENGTH = 100;
const DEBOUNCE_MS = 250;

type SearchState =
  | { kind: 'idle' }
  | { kind: 'loading'; query: string }
  | { kind: 'done'; query: string; result: SearchResponse }
  | { kind: 'error'; query: string; unavailable: boolean };

function formatDate(epochSeconds: number) {
  return new Intl.DateTimeFormat('de-AT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(epochSeconds * 1000));
}

/** Keeps the query in the address bar so results can be shared and reloaded. */
function replaceUrlQuery(query: string) {
  const url = new URL(window.location.href);
  if (query) url.searchParams.set('q', query);
  else url.searchParams.delete('q');
  window.history.replaceState(window.history.state, '', url);
}

export function SearchPage({ apiUrl, initialQuery }: { apiUrl: string; initialQuery: string }) {
  const { user } = useAuth();
  const inputId = useId();
  const [input, setInput] = useState(initialQuery.slice(0, MAX_QUERY_LENGTH));
  const [state, setState] = useState<SearchState>({ kind: 'idle' });
  // 234: favourite club only affects ordering; it is public profile data.
  const favoriteClubId = user?.fanPreference === 'CLUB' ? (user.favoriteClubId ?? null) : null;
  const query = input.trim();

  useEffect(() => {
    if (query.length < MIN_QUERY_LENGTH) {
      replaceUrlQuery('');
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      replaceUrlQuery(query);
      setState({ kind: 'loading', query });
      const params = new URLSearchParams({ q: query, limit: '5' });
      if (favoriteClubId) params.set('club', favoriteClubId);
      fetch(`${apiUrl}/api/v1/search?${params.toString()}`, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      })
        .then(async (response) => {
          if (!response.ok) {
            setState({ kind: 'error', query, unavailable: response.status === 503 });
            return;
          }
          const body = (await response.json()) as { data: SearchResponse };
          setState({ kind: 'done', query, result: body.data });
        })
        .catch(() => {
          if (!controller.signal.aborted) setState({ kind: 'error', query, unavailable: false });
        });
    }, DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [apiUrl, favoriteClubId, query]);

  const current = query.length >= MIN_QUERY_LENGTH && 'query' in state && state.query === query;
  const result = current && state.kind === 'done' ? state.result : null;
  const total = result ? result.clubs.length + result.articles.length + result.threads.length : 0;

  return (
    <section className={styles.page}>
      <header className={styles.intro}>
        <span className={styles.eyebrow}>Suche</span>
        <h1>Kurvenfunk durchsuchen</h1>
        <p>Artikel, Vereine und Forenthemen an einem Ort.</p>
      </header>

      <form
        className={styles.form}
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
        }}
      >
        <label htmlFor={inputId} className={styles.label}>
          Suchbegriff
        </label>
        <input
          id={inputId}
          className={styles.input}
          type="search"
          value={input}
          maxLength={MAX_QUERY_LENGTH}
          autoComplete="off"
          autoFocus
          placeholder="z. B. Derby, Rapid, Aufstellung"
          onChange={(event) => setInput(event.target.value)}
        />
      </form>

      <div className={styles.status} role="status" aria-live="polite">
        {query.length > 0 && query.length < MIN_QUERY_LENGTH
          ? 'Bitte mindestens 2 Zeichen eingeben.'
          : current && state.kind === 'loading'
            ? 'Suche läuft …'
            : current && state.kind === 'error'
              ? state.unavailable
                ? 'Die Suche ist vorübergehend nicht verfügbar. Bitte später erneut versuchen.'
                : 'Die Suche ist fehlgeschlagen. Bitte erneut versuchen.'
              : result
                ? total === 0
                  ? `Keine Treffer für „${result.query}“.`
                  : `${total} Treffer für „${result.query}“.`
                : ''}
      </div>

      {result && total > 0 ? (
        <div className={styles.groups}>
          {result.clubs.length > 0 ? (
            <section aria-labelledby={inputId + '-clubs'} className={styles.group}>
              <h2 id={inputId + '-clubs'}>Vereine</h2>
              <ul className={styles.list}>
                {result.clubs.map((club) => (
                  <li key={club.id} className={styles.item}>
                    <Link href={club.url} className={styles.itemLink}>
                      {club.name}
                    </Link>
                    {club.shortName ? <span className={styles.meta}>{club.shortName}</span> : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {result.articles.length > 0 ? (
            <section aria-labelledby={inputId + '-articles'} className={styles.group}>
              <h2 id={inputId + '-articles'}>Artikel</h2>
              <ul className={styles.list}>
                {result.articles.map((article) => (
                  <li key={article.id} className={styles.item}>
                    <Link href={article.url} className={styles.itemLink}>
                      {article.title}
                    </Link>
                    {article.lead ? <p className={styles.lead}>{article.lead}</p> : null}
                    <span className={styles.meta}>{formatDate(article.publishedAt)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {result.threads.length > 0 ? (
            <section aria-labelledby={inputId + '-threads'} className={styles.group}>
              <h2 id={inputId + '-threads'}>Forum</h2>
              <ul className={styles.list}>
                {result.threads.map((thread) => (
                  <li key={thread.id} className={styles.item}>
                    <Link href={thread.url} className={styles.itemLink}>
                      {thread.title}
                    </Link>
                    <span className={styles.meta}>
                      {thread.clubName ?? thread.forumName}
                      {thread.lastPostAt ? ' · ' + formatDate(thread.lastPostAt) : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
