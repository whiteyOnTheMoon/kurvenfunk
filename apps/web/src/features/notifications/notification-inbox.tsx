'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { useAuth } from '../auth/auth-provider';
import {
  appendInboxPage,
  applyReadState,
  fetchInboxPage,
  fetchUnreadCount,
  markAllNotificationsRead,
  NOTIFICATIONS_CHANGED_EVENT,
  setNotificationRead,
  type InboxFilter,
  type InboxNotification,
  type InboxPage,
} from './notification-inbox-feed';
import styles from './notification-inbox.module.css';

interface InboxSnapshot {
  token: string;
  filter: InboxFilter;
  generation: number;
  page: InboxPage;
  unreadCount: number;
  /** When the first page was fetched; "mark all" never touches newer rows. */
  loadedAt: Date;
}

function announceChange() {
  window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
}

export function NotificationInbox({ apiUrl }: { apiUrl: string }) {
  const { authenticated, initialized, sessionRecovering, token } = useAuth();
  const [filter, setFilter] = useState<InboxFilter>('all');
  const [snapshot, setSnapshot] = useState<InboxSnapshot | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [loadingMoreFor, setLoadingMoreFor] = useState<{
    token: string;
    filter: InboxFilter;
    generation: number;
  } | null>(null);
  const [failedFor, setFailedFor] = useState<{
    token: string;
    filter: InboxFilter;
    generation: number;
  } | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const signedIn = initialized && authenticated && !sessionRecovering && !!token;
  const visible =
    signedIn &&
    snapshot?.token === token &&
    snapshot.filter === filter &&
    snapshot.generation === refresh
      ? snapshot
      : null;
  const failed =
    signedIn &&
    failedFor?.token === token &&
    failedFor.filter === filter &&
    failedFor.generation === refresh;
  const loadingMore =
    signedIn &&
    loadingMoreFor?.token === token &&
    loadingMoreFor.filter === filter &&
    loadingMoreFor.generation === refresh;
  const loading = signedIn && !visible && !failed;

  useEffect(() => {
    const abort = new AbortController();
    if (!signedIn || !token) return () => abort.abort();
    const loadedAt = new Date();
    Promise.all([
      fetchInboxPage(apiUrl, token, filter, undefined, abort.signal),
      fetchUnreadCount(apiUrl, token, abort.signal),
    ])
      .then(([page, unreadCount]) => {
        if (!abort.signal.aborted)
          setSnapshot({ token, filter, generation: refresh, page, unreadCount, loadedAt });
      })
      .catch(() => {
        if (!abort.signal.aborted) setFailedFor({ token, filter, generation: refresh });
      });
    return () => abort.abort();
  }, [apiUrl, signedIn, token, filter, refresh]);

  async function loadMore() {
    if (
      !visible ||
      !token ||
      loadingMore ||
      !visible.page.pagination.hasNextPage ||
      !visible.page.pagination.nextCursor
    )
      return;
    const cursor = visible.page.pagination.nextCursor;
    const ownerToken = token;
    const ownerFilter = filter;
    const ownerGeneration = refresh;
    setLoadingMoreFor({ token: ownerToken, filter: ownerFilter, generation: ownerGeneration });
    setFailedFor(null);
    try {
      const next = await fetchInboxPage(apiUrl, ownerToken, ownerFilter, cursor);
      setSnapshot((current) => {
        if (
          !current ||
          current.token !== ownerToken ||
          current.filter !== ownerFilter ||
          current.generation !== ownerGeneration
        ) {
          return current;
        }
        return {
          ...current,
          page: {
            items: appendInboxPage(current.page.items, next.items),
            pagination: next.pagination,
          },
        };
      });
    } catch {
      setFailedFor({ token: ownerToken, filter: ownerFilter, generation: ownerGeneration });
    } finally {
      setLoadingMoreFor((current) =>
        current?.token === ownerToken &&
        current.filter === ownerFilter &&
        current.generation === ownerGeneration
          ? null
          : current,
      );
    }
  }

  async function toggleRead(item: InboxNotification) {
    if (!visible || !token || pendingId) return;
    const ownerToken = token;
    setPendingId(item.id);
    setActionError(null);
    try {
      const change = await setNotificationRead(apiUrl, ownerToken, item.id, item.readAt === null);
      setSnapshot((current) => {
        if (!current || current.token !== ownerToken) return current;
        const applied = applyReadState(current.page.items, current.unreadCount, change);
        // In the unread filter a now-read row leaves the list.
        const items =
          current.filter === 'unread'
            ? applied.items.filter((entry) => entry.readAt === null)
            : applied.items;
        return {
          ...current,
          unreadCount: applied.unreadCount,
          page: { ...current.page, items },
        };
      });
      announceChange();
    } catch {
      setActionError('Der Lesestatus konnte nicht geändert werden. Bitte versuche es erneut.');
    } finally {
      setPendingId(null);
    }
  }

  async function markAllRead() {
    if (!visible || !token || markingAll) return;
    setMarkingAll(true);
    setActionError(null);
    try {
      await markAllNotificationsRead(apiUrl, token, visible.loadedAt);
      announceChange();
      setRefresh((value) => value + 1);
    } catch {
      setActionError('Die Benachrichtigungen konnten nicht als gelesen markiert werden.');
    } finally {
      setMarkingAll(false);
    }
  }

  function openTarget(item: InboxNotification) {
    if (item.readAt !== null || !token) return;
    // keepalive lets the request finish while the page navigates away.
    void setNotificationRead(apiUrl, token, item.id, true, { keepalive: true })
      .then(announceChange)
      .catch(() => undefined);
  }

  return (
    <div className={styles.page}>
      <header className={styles.intro}>
        <span className={styles.eyebrow}>Mein Kurvenfunk</span>
        <h1>Benachrichtigungen</h1>
        <p>Antworten, Forumaktivität und wichtige Hinweise zu deinem Account.</p>
      </header>

      {!initialized || sessionRecovering ? (
        <p role="status" className={styles.status}>
          Dein Anmeldestatus wird geprüft …
        </p>
      ) : !authenticated || !token ? (
        <section className={styles.panel}>
          <h2>Anmeldung erforderlich</h2>
          <p>
            Benachrichtigungen sind privat. <Link href="/login">Melde dich an</Link>, um deine
            Nachrichten zu sehen.
          </p>
        </section>
      ) : (
        <section className={styles.panel} aria-label="Meine Benachrichtigungen">
          <div className={styles.toolbar}>
            <div className={styles.filters} role="group" aria-label="Benachrichtigungen filtern">
              <button
                type="button"
                aria-pressed={filter === 'all'}
                onClick={() => setFilter('all')}
              >
                Alle
              </button>
              <button
                type="button"
                aria-pressed={filter === 'unread'}
                onClick={() => setFilter('unread')}
              >
                Ungelesen
              </button>
            </div>
            {visible ? (
              <div className={styles.toolbarActions}>
                <span className={styles.count} role="status">
                  {visible.unreadCount === 0
                    ? 'Keine ungelesenen Mitteilungen'
                    : String(visible.unreadCount) + ' ungelesen'}
                </span>
                {visible.unreadCount > 0 ? (
                  <button
                    type="button"
                    className={styles.markAll}
                    disabled={markingAll}
                    onClick={() => void markAllRead()}
                  >
                    {markingAll ? 'Wird markiert …' : 'Alle als gelesen markieren'}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>

          {actionError ? (
            <p className={styles.error} role="alert">
              {actionError}
            </p>
          ) : null}

          {failed ? (
            <div className={styles.error} role="alert">
              Benachrichtigungen konnten nicht geladen werden.
              <button
                type="button"
                onClick={() => setRefresh((value) => value + 1)}
                disabled={loading}
              >
                Erneut versuchen
              </button>
            </div>
          ) : null}

          {loading && !visible ? (
            <p className={styles.status} role="status">
              Benachrichtigungen werden geladen …
            </p>
          ) : visible && visible.page.items.length === 0 ? (
            <p className={styles.status}>
              {filter === 'unread'
                ? 'Du hast keine ungelesenen Benachrichtigungen.'
                : 'Du hast noch keine Benachrichtigungen.'}
            </p>
          ) : visible ? (
            <>
              <ul className={styles.list}>
                {visible.page.items.map((item) => (
                  <li key={item.id} className={item.readAt ? styles.item : styles.unreadItem}>
                    <div className={styles.itemHeader}>
                      <strong>{item.title}</strong>
                      {item.readAt === null ? (
                        <span className={styles.unreadTag}>Ungelesen</span>
                      ) : null}
                    </div>
                    <p>{item.body}</p>
                    <div className={styles.itemFooter}>
                      <time dateTime={item.createdAt}>
                        {new Date(item.createdAt).toLocaleString('de-AT', {
                          day: '2-digit',
                          month: '2-digit',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </time>
                      <div className={styles.itemActions}>
                        <button
                          type="button"
                          className={styles.readToggle}
                          disabled={pendingId !== null}
                          aria-busy={pendingId === item.id}
                          onClick={() => void toggleRead(item)}
                        >
                          {item.readAt === null
                            ? 'Als gelesen markieren'
                            : 'Als ungelesen markieren'}
                        </button>
                        {item.url ? (
                          <Link href={item.url} onClick={() => openTarget(item)}>
                            Zum Inhalt
                          </Link>
                        ) : null}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
              {visible.page.pagination.hasNextPage ? (
                <div className={styles.more}>
                  <button type="button" disabled={loadingMore} onClick={() => void loadMore()}>
                    {loadingMore ? 'Wird geladen …' : 'Weitere Benachrichtigungen'}
                  </button>
                </div>
              ) : null}
            </>
          ) : null}

          <p className={styles.hint}>
            Beim Öffnen über „Zum Inhalt“ wird eine Benachrichtigung als gelesen markiert.
          </p>
        </section>
      )}
    </div>
  );
}
