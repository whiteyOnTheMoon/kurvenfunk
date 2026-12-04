import type { BackupTarget, MonitorThresholds } from './monitor.config';

/**
 * Phase 29: pure evaluation of collected measurements. Collectors gather the
 * numbers, these functions turn them into results; no I/O here.
 */
export type Severity = 'ok' | 'warn' | 'crit';

export interface CheckResult {
  /** Stable identifier; alert state is keyed by it. */
  key: string;
  severity: Severity;
  summary: string;
}

const ok = (key: string, summary: string): CheckResult => ({ key, severity: 'ok', summary });

export interface HttpProbe {
  name: string;
  status: number | null;
  latencyMs: number;
  error?: string;
}

/** 272: availability and latency of API, web, Keycloak, Meilisearch. */
export function evaluateProbes(probes: HttpProbe[], t: MonitorThresholds): CheckResult[] {
  return probes.map((probe) => {
    const key = `http:${probe.name}`;
    if (probe.status === null || probe.status >= 500) {
      return {
        key,
        severity: 'crit',
        summary: `${probe.name} nicht erreichbar (${probe.status ?? probe.error ?? 'keine Antwort'})`,
      };
    }
    if (probe.latencyMs > t.apiLatencyWarnMs) {
      return {
        key,
        severity: 'warn',
        summary: `${probe.name} langsam: ${Math.round(probe.latencyMs)} ms`,
      };
    }
    return ok(key, `${probe.name} erreichbar (${Math.round(probe.latencyMs)} ms)`);
  });
}

export interface ApiTraffic {
  requests: number;
  serverErrors: number;
}

/** 272: share of 5xx answers since the previous sample. */
export function evaluateApiErrors(
  current: ApiTraffic | null,
  previous: ApiTraffic | null,
  t: MonitorThresholds,
): CheckResult {
  const key = 'api:errors';
  if (!current) return ok(key, 'Fehlerrate nicht verfügbar (MONITORING_TOKEN fehlt)');
  if (!previous || current.requests < previous.requests) {
    return ok(key, `Basiswert erfasst (${current.requests} Anfragen)`);
  }
  const requests = current.requests - previous.requests;
  const errors = current.serverErrors - previous.serverErrors;
  // Tiny samples would turn one error into a high ratio.
  if (requests >= 20 && errors / requests > t.api5xxRatioWarn) {
    return {
      key,
      severity: 'warn',
      summary: `API-Fehlerrate ${((errors / requests) * 100).toFixed(1)} % (${errors}/${requests} 5xx)`,
    };
  }
  return ok(key, `API-Fehlerrate ok (${errors}/${requests} 5xx)`);
}

export interface QueueSample {
  name: string;
  counts: Record<'waiting' | 'active' | 'completed' | 'failed' | 'delayed', number> | null;
  workers: number;
}

/** 273: queue backlog, failures since the last sample and a live worker. */
export function evaluateQueues(
  samples: QueueSample[],
  previousFailed: Map<string, number>,
  t: MonitorThresholds,
): CheckResult[] {
  const results: CheckResult[] = [];
  for (const sample of samples) {
    const key = `queue:${sample.name}`;
    if (!sample.counts) {
      results.push({ key, severity: 'crit', summary: `Queue ${sample.name}: Redis nicht lesbar` });
      continue;
    }
    const { waiting, active, failed, delayed } = sample.counts;
    const counts = `wartend ${waiting}, aktiv ${active}, verzögert ${delayed}, fehlgeschlagen ${failed}`;
    if (sample.workers === 0) {
      results.push({
        key,
        severity: 'crit',
        summary: `Queue ${sample.name}: kein Worker (${counts})`,
      });
      continue;
    }
    if (waiting >= t.queueWaitingCrit) {
      results.push({
        key,
        severity: 'crit',
        summary: `Queue ${sample.name} staut sich: ${counts}`,
      });
      continue;
    }
    const before = previousFailed.get(sample.name);
    const newFailures = before === undefined ? 0 : failed - before;
    if (waiting >= t.queueWaitingWarn || newFailures >= t.queueFailedDeltaWarn) {
      results.push({
        key,
        severity: 'warn',
        summary: `Queue ${sample.name}: ${counts}${newFailures > 0 ? `, +${newFailures} neue Fehler` : ''}`,
      });
      continue;
    }
    results.push(ok(key, `Queue ${sample.name}: ${counts}`));
  }
  return results;
}

export interface ImportStats {
  lastSuccessAt: Date | null;
  failedLastHour: number;
  deadLetterLastDay: number;
}

/** 274: import freshness and failures. */
export function evaluateImports(stats: ImportStats, now: Date, t: MonitorThresholds): CheckResult {
  const key = 'imports';
  if (stats.deadLetterLastDay > 0) {
    return {
      key,
      severity: 'warn',
      summary: `${stats.deadLetterLastDay} Import(e) im Dead-Letter (24 h)`,
    };
  }
  if (stats.failedLastHour >= t.importFailuresPerHourWarn) {
    return {
      key,
      severity: 'warn',
      summary: `${stats.failedLastHour} fehlgeschlagene Importe in der letzten Stunde`,
    };
  }
  if (t.importMaxAgeMinutes > 0) {
    const age = stats.lastSuccessAt
      ? (now.getTime() - stats.lastSuccessAt.getTime()) / 60_000
      : null;
    if (age === null || age > t.importMaxAgeMinutes) {
      return {
        key,
        severity: 'warn',
        summary:
          age === null
            ? 'Noch kein erfolgreicher Import'
            : `Letzter erfolgreicher Import vor ${Math.round(age)} min`,
      };
    }
  }
  return ok(key, 'Importe ok');
}

export interface ModerationStats {
  reportsLastHour: number;
  ipBlocksLastHour: number;
  redCardsLastHour: number;
}

/** 275: unusual moderation activity (raids, automation misfiring). */
export function evaluateModeration(stats: ModerationStats, t: MonitorThresholds): CheckResult {
  const key = 'moderation';
  const issues: string[] = [];
  if (stats.reportsLastHour >= t.reportsPerHourWarn) {
    issues.push(`${stats.reportsLastHour} Meldungen/h`);
  }
  if (stats.ipBlocksLastHour >= t.ipBlocksPerHourWarn) {
    issues.push(`${stats.ipBlocksLastHour} IP-Sperren/h`);
  }
  if (stats.redCardsLastHour >= t.redCardsPerHourWarn) {
    issues.push(`${stats.redCardsLastHour} rote Karten/h`);
  }
  return issues.length > 0
    ? { key, severity: 'warn', summary: `Ungewöhnlich viel Moderation: ${issues.join(', ')}` }
    : ok(key, 'Moderation unauffällig');
}

export interface HostSample {
  load5: number;
  cpus: number;
  memTotalKb: number;
  memAvailableKb: number;
}

/** 276: CPU load and memory of the shared VPS. */
export function evaluateHost(sample: HostSample, t: MonitorThresholds): CheckResult[] {
  const perCpu = sample.load5 / Math.max(1, sample.cpus);
  const load: CheckResult =
    perCpu >= t.loadPerCpuCrit
      ? {
          key: 'host:cpu',
          severity: 'crit',
          summary: `CPU-Last ${sample.load5.toFixed(2)} bei ${sample.cpus} Kernen`,
        }
      : perCpu >= t.loadPerCpuWarn
        ? {
            key: 'host:cpu',
            severity: 'warn',
            summary: `CPU-Last ${sample.load5.toFixed(2)} bei ${sample.cpus} Kernen`,
          }
        : ok('host:cpu', `CPU-Last ${sample.load5.toFixed(2)} (${sample.cpus} Kerne)`);
  const availablePct = (sample.memAvailableKb / Math.max(1, sample.memTotalKb)) * 100;
  const memSummary = `RAM frei ${availablePct.toFixed(0)} % von ${(sample.memTotalKb / 1024 / 1024).toFixed(1)} GB`;
  const memory: CheckResult =
    availablePct <= t.memoryAvailableCritPct
      ? { key: 'host:memory', severity: 'crit', summary: memSummary }
      : availablePct <= t.memoryAvailableWarnPct
        ? { key: 'host:memory', severity: 'warn', summary: memSummary }
        : ok('host:memory', memSummary);
  return [load, memory];
}

export interface DiskSample {
  path: string;
  totalBytes: number;
  freeBytes: number;
}

export function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

/** 277: filesystem usage of the mounted paths. */
export function evaluateDisks(samples: DiskSample[], t: MonitorThresholds): CheckResult[] {
  return samples.map((disk) => {
    const key = `disk:${disk.path}`;
    if (disk.totalBytes <= 0) {
      return { key, severity: 'crit', summary: `${disk.path}: nicht lesbar` };
    }
    const usedPct = ((disk.totalBytes - disk.freeBytes) / disk.totalBytes) * 100;
    const summary = `${disk.path}: ${usedPct.toFixed(0)} % belegt, ${formatBytes(disk.freeBytes)} frei`;
    if (usedPct >= t.diskUsedCritPct) return { key, severity: 'crit', summary };
    if (usedPct >= t.diskUsedWarnPct) return { key, severity: 'warn', summary };
    return ok(key, summary);
  });
}

export interface BackupSample {
  target: BackupTarget;
  /** Newest finished backup (no `.tmp` suffix), or null when none exists. */
  newest: { name: string; modifiedAt: Date; bytes: number } | null;
  error?: string;
}

/** 278: a failed or missing backup must be noticed. */
export function evaluateBackups(samples: BackupSample[], now: Date): CheckResult[] {
  return samples.map(({ target, newest, error }) => {
    const key = `backup:${target.name}`;
    if (error) return { key, severity: 'crit', summary: `Backup ${target.name}: ${error}` };
    if (!newest)
      return { key, severity: 'crit', summary: `Backup ${target.name}: kein Backup vorhanden` };
    const ageHours = (now.getTime() - newest.modifiedAt.getTime()) / 3_600_000;
    if (ageHours > target.maxAgeHours) {
      return {
        key,
        severity: 'crit',
        summary: `Backup ${target.name}: letztes vor ${ageHours.toFixed(0)} h (${newest.name})`,
      };
    }
    if (newest.bytes < 1024) {
      return {
        key,
        severity: 'crit',
        summary: `Backup ${target.name}: ${newest.name} ist verdächtig klein (${formatBytes(newest.bytes)})`,
      };
    }
    return ok(
      key,
      `Backup ${target.name}: ${newest.name}, ${formatBytes(newest.bytes)}, vor ${ageHours.toFixed(1)} h`,
    );
  });
}
