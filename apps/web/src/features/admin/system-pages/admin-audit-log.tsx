'use client';

import Link from 'next/link';
import { useId, useState } from 'react';

import { ResourceState } from './admin-resource-state';
import styles from './admin-pages.module.css';
import { formatDateTime, useAdminResource } from './use-admin-resource';

interface AuditEntry {
  id: string;
  occurredAt: string;
  actorType: string;
  actorLabel: string | null;
  action: string;
  category: string;
  targetType: string;
  targetId: string | null;
  actorUser: { id: string; nickname: string | null } | null;
  targetUser: { id: string; nickname: string | null } | null;
}

interface AuditPage {
  items: AuditEntry[];
  pagination: { hasNextPage: boolean; nextCursor: string | null };
}

export const AUDIT_CATEGORY_LABELS: Record<string, string> = {
  AUTHORIZATION: 'Berechtigungen',
  ACCOUNT: 'Konto',
  MODERATION: 'Moderation',
  SANCTION: 'Sanktionen',
  IP_PROTECTION: 'IP-Schutz',
  CONTENT: 'Inhalte',
  FORUM: 'Forum',
  EDITORIAL: 'Redaktion',
  SECURITY: 'Sicherheit',
  SYSTEM: 'System',
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function UserLink({ user }: { user: { id: string; nickname: string | null } | null }) {
  if (!user) return <>–</>;
  return <Link href={'/admin/benutzer/' + user.id}>{user.nickname ?? 'Ohne Nickname'}</Link>;
}

function AuditRows({
  apiUrl,
  query,
  cursor,
  isLast,
  onMore,
}: {
  apiUrl: string;
  query: string;
  cursor: string | null;
  isLast: boolean;
  onMore: (cursor: string) => void;
}) {
  const params = new URLSearchParams(query);
  if (cursor) params.set('cursor', cursor);
  const resource = useAdminResource<AuditPage>(apiUrl, 'admin/audit?' + params.toString());

  if (resource.kind !== 'ready') {
    return (
      <tbody>
        <tr>
          <td colSpan={5}>
            <ResourceState resource={resource} />
          </td>
        </tr>
      </tbody>
    );
  }
  return (
    <tbody>
      {resource.data.items.map((entry) => (
        <tr key={entry.id}>
          <td>{formatDateTime(entry.occurredAt)}</td>
          <td>{AUDIT_CATEGORY_LABELS[entry.category] ?? entry.category}</td>
          <td>
            <code>{entry.action}</code>
          </td>
          <td>
            {entry.actorUser ? (
              <UserLink user={entry.actorUser} />
            ) : (
              (entry.actorLabel ?? entry.actorType)
            )}
          </td>
          <td>{entry.targetUser ? <UserLink user={entry.targetUser} /> : entry.targetType}</td>
        </tr>
      ))}
      {!cursor && resource.data.items.length === 0 ? (
        <tr>
          <td colSpan={5}>Keine Einträge für diese Auswahl.</td>
        </tr>
      ) : null}
      {isLast && resource.data.pagination.nextCursor ? (
        <tr>
          <td colSpan={5}>
            <button
              type="button"
              className={styles.button}
              onClick={() => onMore(resource.data.pagination.nextCursor!)}
            >
              Ältere Einträge laden
            </button>
          </td>
        </tr>
      ) : null}
    </tbody>
  );
}

/**
 * Phase 25.244: read-only audit log. The API never returns free text or
 * metadata; IP protection entries are visible to SUPERADMIN only.
 */
export function AdminAuditLog({
  apiUrl,
  initialTargetUserId,
}: {
  apiUrl: string;
  initialTargetUserId?: string;
}) {
  const categoryId = useId();
  const [category, setCategory] = useState('');
  const targetUserId =
    initialTargetUserId && UUID.test(initialTargetUserId) ? initialTargetUserId : '';
  const [cursors, setCursors] = useState<(string | null)[]>([null]);

  const params = new URLSearchParams();
  if (category) params.set('category', category);
  if (targetUserId) params.set('targetUserId', targetUserId);
  const query = params.toString();

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <p className={styles.eyebrow}>Plattform</p>
        <h1>Audit-Log</h1>
        <p className={styles.intro}>
          Nachvollziehbare Änderungen an Konten, Inhalten und Moderation. Begründungen, Metadaten
          und Netzwerkdaten werden hier bewusst nicht angezeigt.
        </p>
      </header>

      <div className={styles.toolbar}>
        <div className={styles.field}>
          <label htmlFor={categoryId}>Kategorie</label>
          <select
            id={categoryId}
            value={category}
            onChange={(event) => {
              setCategory(event.target.value);
              setCursors([null]);
            }}
          >
            <option value="">Alle</option>
            {Object.entries(AUDIT_CATEGORY_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        {targetUserId ? (
          <p className={styles.muted}>
            Gefiltert auf einen Benutzer · <Link href="/admin/audit">Filter entfernen</Link>
          </p>
        ) : null}
      </div>

      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">Zeitpunkt</th>
              <th scope="col">Kategorie</th>
              <th scope="col">Aktion</th>
              <th scope="col">Ausgeführt von</th>
              <th scope="col">Betroffen</th>
            </tr>
          </thead>
          {cursors.map((cursor, index) => (
            <AuditRows
              key={query + ':' + (cursor ?? 'first')}
              apiUrl={apiUrl}
              query={query}
              cursor={cursor}
              isLast={index === cursors.length - 1}
              onMore={(next) => setCursors((current) => [...current, next])}
            />
          ))}
        </table>
      </div>
    </div>
  );
}
