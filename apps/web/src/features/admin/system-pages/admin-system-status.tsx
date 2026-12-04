'use client';

import { useState } from 'react';

import { ResourceState } from './admin-resource-state';
import styles from './admin-pages.module.css';
import { formatDateTime, useAdminResource } from './use-admin-resource';

type State = 'ok' | 'degraded' | 'down' | 'not_configured';

interface Component {
  state: State;
  latencyMs: number | null;
  detail?: string;
  documents?: Record<string, number>;
}

interface SystemStatus {
  checkedAt: string;
  overall: State;
  components: Record<'postgres' | 'redis' | 'keycloak' | 'meilisearch', Component>;
  queues: Record<
    string,
    { waiting: number; active: number; delayed: number; failed: number } | null
  >;
  slowQueries?: {
    available: boolean;
    thresholdMs: number;
    items: { query: string; calls: number; meanMs: number; maxMs: number; totalMs: number }[];
  };
}

const numberFormat = new Intl.NumberFormat('de-AT', { maximumFractionDigits: 1 });

const STATE_LABELS: Record<State, string> = {
  ok: 'Betriebsbereit',
  degraded: 'Eingeschränkt',
  down: 'Ausgefallen',
  not_configured: 'Nicht konfiguriert',
};

const COMPONENT_LABELS: Record<keyof SystemStatus['components'], string> = {
  postgres: 'PostgreSQL',
  redis: 'Redis',
  keycloak: 'Keycloak',
  meilisearch: 'Meilisearch',
};

function Badge({ state }: { state: State }) {
  const tone = state === 'ok' ? styles.ok : state === 'down' ? styles.down : styles.degraded;
  return <span className={`${styles.badge} ${tone}`}>{STATE_LABELS[state]}</span>;
}

/** Phase 25.245: live dependency status, refreshed on demand. */
export function AdminSystemStatus({ apiUrl }: { apiUrl: string }) {
  const [reload, setReload] = useState(0);
  const resource = useAdminResource<SystemStatus>(apiUrl, 'admin/system/status', reload);

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <p className={styles.eyebrow}>Plattform</p>
        <h1>Systemstatus</h1>
        <p className={styles.intro}>Live-Prüfung von Datenbank, Cache, Login und Suche.</p>
      </header>

      <div className={styles.toolbar}>
        <button type="button" className={styles.button} onClick={() => setReload((n) => n + 1)}>
          Erneut prüfen
        </button>
        {resource.kind === 'ready' ? (
          <span role="status">
            Gesamt: <Badge state={resource.data.overall} /> · geprüft{' '}
            {formatDateTime(resource.data.checkedAt)}
          </span>
        ) : null}
      </div>

      <ResourceState resource={resource} />

      {resource.kind === 'ready' ? (
        <>
          <section className={styles.grid} aria-label="Komponenten">
            {(Object.keys(COMPONENT_LABELS) as (keyof SystemStatus['components'])[]).map((key) => {
              const component = resource.data.components[key];
              return (
                <article key={key} className={styles.card}>
                  <h2>{COMPONENT_LABELS[key]}</h2>
                  <Badge state={component.state} />
                  <span className={styles.muted}>
                    {component.latencyMs === null ? '–' : component.latencyMs + ' ms'}
                    {component.detail ? ' · ' + component.detail : ''}
                  </span>
                  {component.documents ? (
                    <ul className={styles.list}>
                      {Object.entries(component.documents).map(([index, count]) => (
                        <li key={index}>
                          <span className={styles.muted}>{index}</span>
                          <span>{count}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </article>
              );
            })}
          </section>

          <section aria-labelledby="queues-heading">
            <h2 id="queues-heading">Warteschlangen</h2>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th scope="col">Queue</th>
                    <th scope="col">Wartend</th>
                    <th scope="col">Aktiv</th>
                    <th scope="col">Verzögert</th>
                    <th scope="col">Fehlgeschlagen</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(resource.data.queues).map(([name, counts]) => (
                    <tr key={name}>
                      <th scope="row">{name}</th>
                      {counts ? (
                        <>
                          <td>{counts.waiting}</td>
                          <td>{counts.active}</td>
                          <td>{counts.delayed}</td>
                          <td>{counts.failed}</td>
                        </>
                      ) : (
                        <td colSpan={4}>Nicht abrufbar</td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section aria-labelledby="slow-queries-heading">
            <h2 id="slow-queries-heading">Langsamste Datenbankabfragen</h2>
            {resource.data.slowQueries?.available ? (
              <>
                <p className={styles.muted}>
                  Durchschnittliche Laufzeit seit dem letzten Datenbankstart. Ab{' '}
                  {resource.data.slowQueries.thresholdMs} ms wird eine Abfrage zusätzlich ohne
                  Parameterwerte im Datenbank-Log protokolliert.
                </p>
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th scope="col">Abfrage</th>
                        <th scope="col">Aufrufe</th>
                        <th scope="col">Ø ms</th>
                        <th scope="col">Max ms</th>
                      </tr>
                    </thead>
                    <tbody>
                      {resource.data.slowQueries.items.map((item, index) => (
                        <tr key={index}>
                          <td>
                            <code className={styles.query}>{item.query}</code>
                          </td>
                          <td>{numberFormat.format(item.calls)}</td>
                          <td>
                            {item.meanMs >= resource.data.slowQueries!.thresholdMs ? (
                              <span className={`${styles.badge} ${styles.down}`}>
                                {numberFormat.format(item.meanMs)}
                              </span>
                            ) : (
                              numberFormat.format(item.meanMs)
                            )}
                          </td>
                          <td>{numberFormat.format(item.maxMs)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <p className={styles.muted}>
                Abfragestatistik nicht verfügbar (pg_stat_statements ist nicht geladen).
              </p>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
