'use client';

import Link from 'next/link';

import { ResourceState } from './admin-resource-state';
import styles from './admin-pages.module.css';
import { ROLE_LABELS, STATUS_LABELS, formatDateTime, useAdminResource } from './use-admin-resource';

interface UserDetail {
  id: string;
  nickname: string | null;
  status: string;
  fanPreference: string;
  onboardingCompleted: boolean;
  createdAt: string;
  updatedAt: string;
  roles: string[];
  favoriteClub: { name: string; slug: string } | null;
  profile: { displayName: string | null; bio: string | null } | null;
  account: { email: string | null; emailVerified: boolean } | { unavailable: true };
  counts: {
    comments: number;
    threads: number;
    posts: number;
    reportsCreated: number;
    reportsReceived: number;
  };
}

const FAN_LABELS: Record<string, string> = {
  CLUB: 'Vereinsfan',
  NEUTRAL: 'Neutral',
  UNSET: 'Nicht gewählt',
};

/**
 * Phase 25.239: profile and account. Cards, sanctions, reports and status
 * history live in the moderation history; audit entries in the audit viewer.
 */
export function AdminUserDetail({ apiUrl, userId }: { apiUrl: string; userId: string }) {
  const resource = useAdminResource<UserDetail>(
    apiUrl,
    'admin/users/' + encodeURIComponent(userId),
  );

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <p className={styles.eyebrow}>
          <Link href="/admin/benutzer">Benutzer</Link>
        </p>
        <h1>
          {resource.kind === 'ready'
            ? (resource.data.nickname ?? 'Ohne Nickname')
            : 'Benutzerdetail'}
        </h1>
      </header>

      {resource.kind === 'error' && resource.status === 404 ? (
        <p role="alert" className={styles.alert}>
          Dieser Benutzer wurde nicht gefunden.
        </p>
      ) : (
        <ResourceState resource={resource} />
      )}

      {resource.kind === 'ready' ? (
        <>
          <section className={styles.grid}>
            <article className={styles.card}>
              <h2>Konto</h2>
              <dl className={styles.definition}>
                <dt>Status</dt>
                <dd>{STATUS_LABELS[resource.data.status] ?? resource.data.status}</dd>
                <dt>Rollen</dt>
                <dd>{resource.data.roles.map((role) => ROLE_LABELS[role] ?? role).join(', ')}</dd>
                <dt>E-Mail</dt>
                <dd>
                  {'unavailable' in resource.data.account
                    ? 'Derzeit nicht abrufbar'
                    : resource.data.account.email
                      ? resource.data.account.email +
                        (resource.data.account.emailVerified ? ' (bestätigt)' : ' (unbestätigt)')
                      : 'Keine'}
                </dd>
                <dt>Onboarding</dt>
                <dd>{resource.data.onboardingCompleted ? 'Abgeschlossen' : 'Offen'}</dd>
                <dt>Registriert</dt>
                <dd>{formatDateTime(resource.data.createdAt)}</dd>
                <dt>User-ID</dt>
                <dd>
                  <code>{resource.data.id}</code>
                </dd>
              </dl>
            </article>

            <article className={styles.card}>
              <h2>Profil</h2>
              <dl className={styles.definition}>
                <dt>Anzeigename</dt>
                <dd>{resource.data.profile?.displayName ?? '–'}</dd>
                <dt>Fan-Typ</dt>
                <dd>{FAN_LABELS[resource.data.fanPreference] ?? resource.data.fanPreference}</dd>
                <dt>Lieblingsverein</dt>
                <dd>
                  {resource.data.favoriteClub ? (
                    <Link href={'/vereine/' + resource.data.favoriteClub.slug}>
                      {resource.data.favoriteClub.name}
                    </Link>
                  ) : (
                    '–'
                  )}
                </dd>
                <dt>Bio</dt>
                <dd>{resource.data.profile?.bio ?? '–'}</dd>
              </dl>
            </article>

            <article className={styles.card}>
              <h2>Aktivität</h2>
              <ul className={styles.list}>
                <li>
                  <span className={styles.muted}>Kommentare</span>
                  <span>{resource.data.counts.comments}</span>
                </li>
                <li>
                  <span className={styles.muted}>Forenthemen</span>
                  <span>{resource.data.counts.threads}</span>
                </li>
                <li>
                  <span className={styles.muted}>Forenbeiträge</span>
                  <span>{resource.data.counts.posts}</span>
                </li>
                <li>
                  <span className={styles.muted}>Gemeldet von dieser Person</span>
                  <span>{resource.data.counts.reportsCreated}</span>
                </li>
                <li>
                  <span className={styles.muted}>Meldungen gegen diese Person</span>
                  <span>{resource.data.counts.reportsReceived}</span>
                </li>
              </ul>
            </article>
          </section>

          <nav className={styles.links} aria-label="Weitere Informationen">
            <Link href={'/admin/moderation/benutzer/' + resource.data.id}>
              Karten, Sanktionen und Reports
            </Link>
            <Link href={'/admin/audit?targetUserId=' + resource.data.id}>Audit-Historie</Link>
          </nav>
        </>
      ) : null}
    </div>
  );
}
