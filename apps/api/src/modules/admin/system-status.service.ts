import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { QUEUE_NAMES, SEARCH_INDEXES } from '@kurvenfunk/types';
import type { Queue } from 'bullmq';
import Redis from 'ioredis';

import { apiDatabase } from '../../infrastructure/database/api-database';

const TIMEOUT_MS = 3_000;

export type ComponentState = 'ok' | 'degraded' | 'down' | 'not_configured';

export interface ComponentStatus {
  state: ComponentState;
  latencyMs: number | null;
  /** Short, non-sensitive detail (never hosts, keys or stack traces). */
  detail?: string;
}

/** Phase 27.261: same threshold as log_min_duration_statement in compose.yml. */
export const SLOW_QUERY_THRESHOLD_MS = 500;

export interface SlowQuery {
  /** Normalized statement from pg_stat_statements: constants are $n placeholders. */
  query: string;
  calls: number;
  meanMs: number;
  maxMs: number;
  totalMs: number;
}

export interface SlowQueryReport {
  available: boolean;
  thresholdMs: number;
  items: SlowQuery[];
}

async function timed<T>(
  check: () => Promise<T>,
): Promise<{ ok: true; value: T; ms: number } | { ok: false; ms: number }> {
  const started = performance.now();
  try {
    const value = await Promise.race([
      check(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('TIMEOUT')), TIMEOUT_MS)),
    ]);
    return { ok: true, value, ms: Math.round(performance.now() - started) };
  } catch {
    return { ok: false, ms: Math.round(performance.now() - started) };
  }
}

/** Phase 25.245: live status of the platform's dependencies. */
@Injectable()
export class SystemStatusService implements OnModuleDestroy {
  private readonly database = apiDatabase();
  private readonly redis: Redis;
  private readonly keycloakJwksUrl: string;
  private readonly meiliUrl: string;
  private readonly meiliKey: string | undefined;
  /** Replaceable in tests. */
  fetchImpl: typeof fetch = fetch;

  constructor(
    config: ConfigService,
    @InjectQueue(QUEUE_NAMES.SEARCH_INDEX) private readonly searchQueue: Queue,
    @InjectQueue(QUEUE_NAMES.NOTIFICATIONS) private readonly notificationQueue: Queue,
    @InjectQueue(QUEUE_NAMES.NEWS_IMPORT) private readonly newsImportQueue: Queue,
  ) {
    this.redis = new Redis({
      host: config.get<string>('REDIS_HOST', 'redis'),
      port: config.get<number>('REDIS_PORT', 6379),
      password: config.getOrThrow<string>('REDIS_PASSWORD'),
      connectTimeout: 1500,
      maxRetriesPerRequest: 1,
      lazyConnect: true,
    });
    this.keycloakJwksUrl = config.getOrThrow<string>('KEYCLOAK_JWKS_URL');
    this.meiliUrl = config.get<string>('MEILI_URL', 'http://meilisearch:7700').replace(/\/$/u, '');
    this.meiliKey = config.get<string>('MEILI_SEARCH_KEY');
  }

  onModuleDestroy(): void {
    if (this.redis.status !== 'end') this.redis.disconnect();
  }

  private async postgres(): Promise<ComponentStatus> {
    const result = await timed(() => this.database.$queryRawUnsafe('SELECT 1'));
    return { state: result.ok ? 'ok' : 'down', latencyMs: result.ms };
  }

  private async redisStatus(): Promise<ComponentStatus> {
    const result = await timed(async () => {
      if (this.redis.status === 'wait') await this.redis.connect();
      return this.redis.ping();
    });
    return {
      state: result.ok && result.value === 'PONG' ? 'ok' : 'down',
      latencyMs: result.ms,
    };
  }

  private async keycloak(): Promise<ComponentStatus> {
    // The JWKS endpoint is what the API itself depends on for logins.
    const result = await timed(async () => {
      const response = await this.fetchImpl(this.keycloakJwksUrl, {
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) throw new Error('HTTP');
      const body = (await response.json()) as { keys?: unknown[] };
      return Array.isArray(body.keys) ? body.keys.length : 0;
    });
    if (!result.ok) return { state: 'down', latencyMs: result.ms };
    return result.value > 0
      ? { state: 'ok', latencyMs: result.ms }
      : { state: 'degraded', latencyMs: result.ms, detail: 'Keine Signaturschlüssel' };
  }

  private async meilisearch(): Promise<ComponentStatus & { documents?: Record<string, number> }> {
    const health = await timed(async () => {
      const response = await this.fetchImpl(this.meiliUrl + '/health', {
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) throw new Error('HTTP');
    });
    if (!health.ok) return { state: 'down', latencyMs: health.ms };
    if (!this.meiliKey) {
      return { state: 'degraded', latencyMs: health.ms, detail: 'Such-Key fehlt' };
    }
    // Approximate counts with the search-only key (limit 0).
    const counts = await timed(async () => {
      const response = await this.fetchImpl(this.meiliUrl + '/multi-search', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + this.meiliKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          queries: Object.values(SEARCH_INDEXES).map((indexUid) => ({ indexUid, q: '', limit: 0 })),
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) throw new Error('HTTP');
      const body = (await response.json()) as {
        results: { indexUid: string; estimatedTotalHits?: number }[];
      };
      return Object.fromEntries(
        body.results.map((result) => [result.indexUid, result.estimatedTotalHits ?? 0]),
      );
    });
    return counts.ok
      ? { state: 'ok', latencyMs: health.ms, documents: counts.value }
      : { state: 'degraded', latencyMs: health.ms, detail: 'Indizes nicht lesbar' };
  }

  private async queues() {
    const entries = await Promise.all(
      [this.searchQueue, this.notificationQueue, this.newsImportQueue].map(async (queue) => {
        const result = await timed(() =>
          queue.getJobCounts('waiting', 'active', 'delayed', 'failed'),
        );
        return [queue.name, result.ok ? result.value : null] as const;
      }),
    );
    return Object.fromEntries(entries);
  }

  /**
   * Phase 27.261: the ten statements with the highest mean execution time of
   * this database. Empty (available: false) when pg_stat_statements is not
   * preloaded, e.g. in CI service containers.
   */
  private async slowQueries(): Promise<SlowQueryReport> {
    const result = await timed(() =>
      this.database.$queryRawUnsafe<SlowQuery[]>(
        `SELECT left(regexp_replace(query, '\\s+', ' ', 'g'), 300) AS query,
                calls::float8 AS calls,
                round(mean_exec_time::numeric, 1)::float8 AS "meanMs",
                round(max_exec_time::numeric, 1)::float8 AS "maxMs",
                round(total_exec_time::numeric, 1)::float8 AS "totalMs"
           FROM pg_stat_statements
          WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
            AND query NOT ILIKE '%pg_stat_statements%'
          ORDER BY mean_exec_time DESC
          LIMIT 10`,
      ),
    );
    return result.ok
      ? { available: true, thresholdMs: SLOW_QUERY_THRESHOLD_MS, items: result.value }
      : { available: false, thresholdMs: SLOW_QUERY_THRESHOLD_MS, items: [] };
  }

  async status(now = new Date()) {
    const [postgres, redis, keycloak, meilisearch, queues, slowQueries] = await Promise.all([
      this.postgres(),
      this.redisStatus(),
      this.keycloak(),
      this.meilisearch(),
      this.queues(),
      this.slowQueries(),
    ]);
    const components = { postgres, redis, keycloak, meilisearch };
    const states = Object.values(components).map((component) => component.state);
    const overall: ComponentState = states.every((state) => state === 'ok')
      ? 'ok'
      : postgres.state === 'down' || redis.state === 'down' || keycloak.state === 'down'
        ? 'down'
        : 'degraded';
    return { checkedAt: now, overall, components, queues, slowQueries };
  }
}
