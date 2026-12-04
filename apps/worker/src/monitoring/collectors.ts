import { readdir, readFile, stat, statfs } from 'node:fs/promises';
import { cpus } from 'node:os';
import { join } from 'node:path';

import type { DatabaseClient } from '@kurvenfunk/database';
import { QUEUE_NAMES } from '@kurvenfunk/types';
import { Queue } from 'bullmq';

import type {
  ApiTraffic,
  BackupSample,
  DiskSample,
  HostSample,
  HttpProbe,
  ImportStats,
  ModerationStats,
  QueueSample,
} from './checks';
import type { BackupTarget, MonitorConfig } from './monitor.config';

/** Phase 29: I/O side of the monitor. Each collector fails soft. */
const PROBE_TIMEOUT_MS = 5000;

/** Queues with a processor in the worker; dead-letter queues have none. */
export const MONITORED_QUEUES = [
  QUEUE_NAMES.NEWS_IMPORT,
  QUEUE_NAMES.SPORTS_IMPORT,
  QUEUE_NAMES.NOTIFICATIONS,
  QUEUE_NAMES.SEARCH_INDEX,
  QUEUE_NAMES.SCHEDULED_PUBLISHING,
  QUEUE_NAMES.CLEANUP,
] as const;

export async function probe(name: string, url: string): Promise<HttpProbe> {
  const started = performance.now();
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      redirect: 'manual',
    });
    await response.arrayBuffer();
    return { name, status: response.status, latencyMs: performance.now() - started };
  } catch (error) {
    return {
      name,
      status: null,
      latencyMs: performance.now() - started,
      error:
        error instanceof Error && error.name === 'TimeoutError'
          ? 'Zeitüberschreitung'
          : 'Verbindungsfehler',
    };
  }
}

export function probes(config: MonitorConfig): Promise<HttpProbe[]> {
  const targets: Array<[string, string]> = [['API', `${config.apiUrl}/api/v1/health/ready`]];
  if (config.webUrl) targets.push(['Web', `${config.webUrl}/`]);
  if (config.keycloakUrl) {
    targets.push([
      'Keycloak',
      `${config.keycloakUrl}/realms/kurvenfunk/.well-known/openid-configuration`,
    ]);
  }
  if (config.meiliUrl) targets.push(['Meilisearch', `${config.meiliUrl}/health`]);
  return Promise.all(targets.map(([name, url]) => probe(name, url)));
}

export async function apiTrafficSample(config: MonitorConfig): Promise<ApiTraffic | null> {
  if (!config.monitoringToken) return null;
  try {
    const response = await fetch(`${config.apiUrl}/api/v1/health/traffic`, {
      headers: { 'x-monitoring-token': config.monitoringToken },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { data?: ApiTraffic };
    return body.data ?? null;
  } catch {
    return null;
  }
}

export interface RedisConnection {
  host: string;
  port: number;
  password?: string;
}

export class QueueCollector {
  private readonly queues: Queue[];

  constructor(connection: RedisConnection) {
    this.queues = MONITORED_QUEUES.map(
      (name) => new Queue(name, { connection: { ...connection, maxRetriesPerRequest: 1 } }),
    );
  }

  async sample(): Promise<QueueSample[]> {
    return Promise.all(
      this.queues.map(async (queue) => {
        try {
          const [counts, workers] = await Promise.all([
            queue.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed'),
            queue.getWorkersCount(),
          ]);
          return {
            name: queue.name,
            counts: {
              waiting: counts.waiting ?? 0,
              active: counts.active ?? 0,
              completed: counts.completed ?? 0,
              failed: counts.failed ?? 0,
              delayed: counts.delayed ?? 0,
            },
            workers,
          };
        } catch {
          return { name: queue.name, counts: null, workers: 0 };
        }
      }),
    );
  }

  async close(): Promise<void> {
    await Promise.all(this.queues.map((queue) => queue.close()));
  }
}

export async function importStats(database: DatabaseClient, now: Date): Promise<ImportStats> {
  const hourAgo = new Date(now.getTime() - 3_600_000);
  const dayAgo = new Date(now.getTime() - 86_400_000);
  const [lastSuccess, failedLastHour, deadLetterLastDay] = await Promise.all([
    database.importJob.findFirst({
      where: { status: { in: ['SUCCEEDED', 'PARTIALLY_SUCCEEDED'] } },
      orderBy: { finishedAt: 'desc' },
      select: { finishedAt: true },
    }),
    database.importJob.count({ where: { status: 'FAILED', updatedAt: { gte: hourAgo } } }),
    database.importJob.count({ where: { status: 'DEAD_LETTER', updatedAt: { gte: dayAgo } } }),
  ]);
  return { lastSuccessAt: lastSuccess?.finishedAt ?? null, failedLastHour, deadLetterLastDay };
}

export async function moderationStats(
  database: DatabaseClient,
  now: Date,
): Promise<ModerationStats> {
  const hourAgo = new Date(now.getTime() - 3_600_000);
  const [reportsLastHour, ipBlocksLastHour, redCardsLastHour] = await Promise.all([
    database.moderationReport.count({ where: { createdAt: { gte: hourAgo } } }),
    database.iPBlock.count({ where: { createdAt: { gte: hourAgo } } }),
    database.moderationCard.count({ where: { type: 'RED', issuedAt: { gte: hourAgo } } }),
  ]);
  return { reportsLastHour, ipBlocksLastHour, redCardsLastHour };
}

export interface DailyModeration {
  reports: number;
  openReports: number;
  yellowCards: number;
  redCards: number;
  ipBlocks: number;
  appealsDecided: number;
  appealsAccepted: number;
}

/** 275: daily figures; accepted appeals are the visible false positives. */
export async function dailyModeration(
  database: DatabaseClient,
  now: Date,
): Promise<DailyModeration> {
  const dayAgo = new Date(now.getTime() - 86_400_000);
  const [reports, openReports, yellowCards, redCards, ipBlocks, appealsDecided, appealsAccepted] =
    await Promise.all([
      database.moderationReport.count({ where: { createdAt: { gte: dayAgo } } }),
      database.moderationReport.count({ where: { status: { in: ['OPEN', 'IN_REVIEW'] } } }),
      database.moderationCard.count({ where: { type: 'YELLOW', issuedAt: { gte: dayAgo } } }),
      database.moderationCard.count({ where: { type: 'RED', issuedAt: { gte: dayAgo } } }),
      database.iPBlock.count({ where: { createdAt: { gte: dayAgo } } }),
      database.appeal.count({
        where: { status: { in: ['ACCEPTED', 'REJECTED'] }, updatedAt: { gte: dayAgo } },
      }),
      database.appeal.count({ where: { status: 'ACCEPTED', updatedAt: { gte: dayAgo } } }),
    ]);
  return { reports, openReports, yellowCards, redCards, ipBlocks, appealsDecided, appealsAccepted };
}

export async function databaseSizeBytes(database: DatabaseClient): Promise<number | null> {
  try {
    const rows = await database.$queryRaw<Array<{ size: bigint }>>`
      SELECT pg_database_size(current_database()) AS size`;
    return Number(rows[0]?.size ?? 0);
  } catch {
    return null;
  }
}

export async function meiliSizeBytes(config: MonitorConfig): Promise<number | null> {
  if (!config.meiliUrl || !config.meiliKey) return null;
  try {
    const response = await fetch(`${config.meiliUrl}/stats`, {
      headers: { authorization: `Bearer ${config.meiliKey}` },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { databaseSize?: number };
    return typeof body.databaseSize === 'number' ? body.databaseSize : null;
  } catch {
    return null;
  }
}

/** /proc inside a container shows the host's load and memory. */
export async function hostSample(procRoot = '/proc'): Promise<HostSample | null> {
  try {
    const [loadavg, meminfo] = await Promise.all([
      readFile(join(procRoot, 'loadavg'), 'utf8'),
      readFile(join(procRoot, 'meminfo'), 'utf8'),
    ]);
    const field = (name: string) =>
      Number(new RegExp(`^${name}:\\s+(\\d+)`, 'm').exec(meminfo)?.[1] ?? 0);
    return {
      load5: Number(loadavg.split(' ')[1]),
      cpus: cpus().length,
      memTotalKb: field('MemTotal'),
      memAvailableKb: field('MemAvailable'),
    };
  } catch {
    return null;
  }
}

export async function diskSamples(paths: string[]): Promise<DiskSample[]> {
  return Promise.all(
    paths.map(async (path) => {
      try {
        const stats = await statfs(path);
        return {
          path,
          totalBytes: stats.blocks * stats.bsize,
          freeBytes: stats.bavail * stats.bsize,
        };
      } catch {
        return { path, totalBytes: 0, freeBytes: 0 };
      }
    }),
  );
}

async function directoryBytes(path: string): Promise<number> {
  let total = 0;
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const full = join(path, entry.name);
    if (entry.isDirectory()) total += await directoryBytes(full);
    else if (entry.isFile()) total += (await stat(full)).size;
  }
  return total;
}

/**
 * Backup scripts write into `<timestamp>.tmp` and rename it when the dump is
 * validated, so only entries without `.tmp` count as finished backups.
 */
export async function backupSample(target: BackupTarget): Promise<BackupSample> {
  try {
    const entries = (await readdir(target.path, { withFileTypes: true })).filter(
      (entry) => !entry.name.endsWith('.tmp') && !entry.name.startsWith('.'),
    );
    let newest: BackupSample['newest'] = null;
    for (const entry of entries) {
      const full = join(target.path, entry.name);
      const info = await stat(full);
      if (!newest || info.mtime > newest.modifiedAt) {
        newest = { name: entry.name, modifiedAt: info.mtime, bytes: 0 };
      }
    }
    if (newest) {
      const full = join(target.path, newest.name);
      const info = await stat(full);
      newest.bytes = info.isDirectory() ? await directoryBytes(full) : info.size;
    }
    return { target, newest };
  } catch {
    return { target, newest: null, error: 'Verzeichnis nicht lesbar' };
  }
}
