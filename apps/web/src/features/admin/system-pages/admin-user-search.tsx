'use client';

import Link from 'next/link';
import { useId, useState } from 'react';

import { ResourceState } from './admin-resource-state';
import styles from './admin-pages.module.css';
import { ROLE_LABELS, STATUS_LABELS, formatDateTime, useAdminResource } from './use-admin-resource';

interface UserSummary {
  id: string;
  nickname: string | null;
  status: string;
  roles: string[];
  createdAt: string;
  favoriteClub: { name: string } | null;
  email?: string | null;
}

interface SearchResult {
  mode: 'id' | 'email' | 'nickname';
  items: UserSummary[];
}

const MODE_LABELS: Record<SearchResult['mode'], string> = {
  id: 'User-ID',
  email: 'E-Mail',
  nickname: 'Nickname',
};

/** Phase 25.238: one field for nickname, e-mail or user id. */
export function AdminUserSearch({ apiUrl }: { apiUrl: string }) {
  const inputId = useId();
  const [input, setInput] = useState('');
  const [submitted, setSubmitted] = useState<string | null>(null);
  const resource = useAdminResource<SearchResult>(
    apiUrl,
    submitted ? 'admin/users?q=' + encodeURIComponent(submitted) : null,
  );

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <p className={styles.eyebrow}>Community</p>
        <h1>Benutzer</h1>
        <p className={styles.intro}>
          Suche nach Nickname, E-Mail-Adresse oder User-ID. E-Mail-Adressen werden live aus dem
          Login-System gelesen und nicht in Kurvenfunk gespeichert.
        </p>
      </header>

      <form
        className={styles.toolbar}
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          const query = input.trim();
          setSubmitted(query.length >= 2 ? query : null);
        }}
      >
        <div className={styles.field}>
          <label htmlFor={inputId}>Nickname, E-Mail oder User-ID</label>
          <input
            id={inputId}
            type="search"
            value={input}
            minLength={2}
            maxLength={100}
            autoComplete="off"
            onChange={(event) => setInput(event.target.value)}
          />
        </div>
        <button type="submit" className={styles.button}>
          Suchen
        </button>
      </form>

      {submitted ? (
        <ResourceState
          resource={resource}
          unavailableText="Die E-Mail-Suche ist derzeit nicht verfügbar. Bitte nach Nickname oder User-ID suchen."
        />
      ) : null}

      {submitted && resource.kind === 'ready' ? (
        <section aria-label="Suchergebnisse">
          <p role="status" className={styles.muted}>
            {resource.data.items.length === 0
              ? 'Keine Benutzer gefunden.'
              : `${resource.data.items.length} Treffer (Suche nach ${MODE_LABELS[resource.data.mode]})`}
          </p>
          {resource.data.items.length > 0 ? (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th scope="col">Nickname</th>
                    {resource.data.mode === 'email' ? <th scope="col">E-Mail</th> : null}
                    <th scope="col">Status</th>
                    <th scope="col">Rollen</th>
                    <th scope="col">Lieblingsverein</th>
                    <th scope="col">Registriert</th>
                  </tr>
                </thead>
                <tbody>
                  {resource.data.items.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <Link href={'/admin/benutzer/' + item.id}>
                          {item.nickname ?? 'Ohne Nickname'}
                        </Link>
                      </td>
                      {resource.data.mode === 'email' ? <td>{item.email ?? '–'}</td> : null}
                      <td>{STATUS_LABELS[item.status] ?? item.status}</td>
                      <td>{item.roles.map((role) => ROLE_LABELS[role] ?? role).join(', ')}</td>
                      <td>{item.favoriteClub?.name ?? '–'}</td>
                      <td>{formatDateTime(item.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
