'use client';

import Link from 'next/link';

import { useAuth } from '../../auth/auth-provider';
import { ResourceState } from './admin-resource-state';
import styles from './admin-pages.module.css';
import { formatDateTime, useAdminResource } from './use-admin-resource';

interface Dashboard {
  asOf: string;
  users: { total: number; active: number; limited: number; banned: number };
  articles: { published: number; scheduled: number; inReview: number; drafts: number };
  moderation: { openReports: number; activeYellowCards: number; activeRedCards: number };
  imports: { last24h: number; failed: number; running: number };
}

const number = new Intl.NumberFormat('de-AT');

function Stat({
  title,
  value,
  rows,
  href,
}: {
  title: string;
  value: number;
  rows: [string, number][];
  href?: string;
}) {
  return (
    <article className={styles.card}>
      <h2>{href ? <Link href={href}>{title}</Link> : title}</h2>
      <strong className={styles.value}>{number.format(value)}</strong>
      <ul className={styles.list}>
        {rows.map(([label, count]) => (
          <li key={label}>
            <span className={styles.muted}>{label}</span>
            <span>{number.format(count)}</span>
          </li>
        ))}
      </ul>
    </article>
  );
}

/** Phase 25.237: live counters for all staff. */
export function AdminDashboard({ apiUrl }: { apiUrl: string }) {
  const { user } = useAuth();
  const resource = useAdminResource<Dashboard>(apiUrl, 'admin/dashboard');
  const isAdmin = !!user?.roles.some((role) => role === 'ADMIN' || role === 'SUPERADMIN');

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <p className={styles.eyebrow}>Übersicht</p>
        <h1>Dashboard</h1>
        <p className={styles.intro}>
          Zentrale Kennzahlen für Inhalte, Community, Importe und System.
        </p>
      </header>

      <ResourceState resource={resource} />

      {resource.kind === 'ready' ? (
        <>
          <section className={styles.grid} aria-label="Kennzahlen">
            <Stat
              title="Benutzer"
              value={resource.data.users.total}
              href={isAdmin ? '/admin/benutzer' : undefined}
              rows={[
                ['Aktiv', resource.data.users.active],
                ['Eingeschränkt (LIMITED)', resource.data.users.limited],
                ['Gesperrt (BANNED)', resource.data.users.banned],
              ]}
            />
            <Stat
              title="Artikel"
              value={resource.data.articles.published}
              rows={[
                ['Geplant', resource.data.articles.scheduled],
                ['In Prüfung', resource.data.articles.inReview],
                ['Entwürfe', resource.data.articles.drafts],
              ]}
            />
            <Stat
              title="Moderation"
              value={resource.data.moderation.openReports}
              rows={[
                ['Offene Reports', resource.data.moderation.openReports],
                ['Aktive gelbe Karten', resource.data.moderation.activeYellowCards],
                ['Aktive rote Karten', resource.data.moderation.activeRedCards],
              ]}
            />
            <Stat
              title="Importe (24 h)"
              value={resource.data.imports.last24h}
              rows={[
                ['Laufend', resource.data.imports.running],
                ['Fehlgeschlagen', resource.data.imports.failed],
              ]}
            />
          </section>
          <p className={styles.muted}>Stand: {formatDateTime(resource.data.asOf)}</p>
          {isAdmin ? (
            <nav className={styles.links} aria-label="Weitere Verwaltung">
              <Link href="/admin/system">Systemstatus</Link>
              <Link href="/admin/audit">Audit-Log</Link>
            </nav>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
