import { decide, formatDecision, type AlertDecision, type StoredState } from './alert-state';
import { broadcast, type AlertChannel } from './channels';
import {
  evaluateApiErrors,
  evaluateBackups,
  evaluateDisks,
  evaluateHost,
  evaluateImports,
  evaluateModeration,
  evaluateProbes,
  evaluateQueues,
  type ApiTraffic,
  type BackupSample,
  type CheckResult,
  type DiskSample,
  type HostSample,
  type HttpProbe,
  type ImportStats,
  type ModerationStats,
  type QueueSample,
} from './checks';
import type { DailyModeration } from './collectors';
import { formatDigest, localDateHour } from './digest';
import type { MonitorConfig } from './monitor.config';

/** Everything the monitor reads from the outside world. */
export interface MonitorSources {
  probes(): Promise<HttpProbe[]>;
  apiTraffic(): Promise<ApiTraffic | null>;
  queues(): Promise<QueueSample[]>;
  imports(now: Date): Promise<ImportStats | null>;
  moderation(now: Date): Promise<ModerationStats | null>;
  host(): Promise<HostSample | null>;
  disks(): Promise<DiskSample[]>;
  backups(): Promise<BackupSample[]>;
  dailyModeration(now: Date): Promise<DailyModeration | null>;
  databaseBytes(): Promise<number | null>;
  meiliBytes(): Promise<number | null>;
}

/** Alert state survives restarts, so a redeploy does not repeat alerts. */
export interface MonitorStore {
  load(): Promise<Map<string, StoredState>>;
  save(key: string, state: StoredState): Promise<void>;
  lastDigestDate(): Promise<string | null>;
  setLastDigestDate(date: string): Promise<void>;
}

export interface MonitorLogger {
  info(message: string, metadata?: Record<string, unknown>): void;
  error(message: string, metadata?: Record<string, unknown>): void;
}

export class Monitor {
  private previousTraffic: ApiTraffic | null = null;
  private previousFailed = new Map<string, number>();

  constructor(
    private readonly config: MonitorConfig,
    private readonly sources: MonitorSources,
    private readonly store: MonitorStore,
    private readonly channels: AlertChannel[],
    private readonly logger: MonitorLogger,
  ) {}

  /** Runs every check once and returns the results (for tests and logs). */
  async collect(now: Date): Promise<{ results: CheckResult[]; queues: QueueSample[] }> {
    const t = this.config.thresholds;
    const [probes, traffic, queues, imports, moderation, host, disks, backups] = await Promise.all([
      this.sources.probes(),
      this.sources.apiTraffic(),
      this.sources.queues(),
      this.sources.imports(now).catch(() => null),
      this.sources.moderation(now).catch(() => null),
      this.config.hostChecks ? this.sources.host() : Promise.resolve(null),
      this.config.hostChecks ? this.sources.disks() : Promise.resolve([]),
      this.sources.backups(),
    ]);
    const results: CheckResult[] = [
      ...evaluateProbes(probes, t),
      evaluateApiErrors(traffic, this.previousTraffic, t),
      ...evaluateQueues(queues, this.previousFailed, t),
      imports
        ? evaluateImports(imports, now, t)
        : { key: 'imports', severity: 'crit', summary: 'Importstatus nicht lesbar (Datenbank)' },
      moderation
        ? evaluateModeration(moderation, t)
        : {
            key: 'moderation',
            severity: 'crit',
            summary: 'Moderationsstatus nicht lesbar (Datenbank)',
          },
      ...(host ? evaluateHost(host, t) : []),
      ...evaluateDisks(disks, t),
      ...evaluateBackups(backups, now),
    ];
    if (traffic) this.previousTraffic = traffic;
    for (const queue of queues) {
      if (queue.counts) this.previousFailed.set(queue.name, queue.counts.failed);
    }
    return { results, queues };
  }

  async tick(now = new Date()): Promise<CheckResult[]> {
    const { results, queues } = await this.collect(now);
    const states = await this.store.load();
    const decisions: Array<{ decision: AlertDecision; key: string; next: StoredState }> = [];
    for (const result of results) {
      const { decision, next } = decide(
        result,
        states.get(result.key) ?? null,
        now.getTime(),
        this.config.reminderMs,
      );
      if (decision) decisions.push({ decision, key: result.key, next });
      else await this.store.save(result.key, next);
    }

    if (decisions.length > 0) {
      const text = decisions
        .map(({ decision }) => formatDecision(this.config.environment, decision))
        .join('\n');
      const worst = decisions.some(({ decision }) => decision.result.severity === 'crit')
        ? 'KRITISCH'
        : decisions.every(({ decision }) => decision.kind === 'recovery')
          ? 'Entwarnung'
          : 'Warnung';
      const delivered = await broadcast(
        this.channels,
        `[Kurvenfunk ${this.config.environment}] Monitoring: ${worst}`,
        text,
        (channel, error) =>
          this.logger.error('Monitoring alert delivery failed', {
            channel,
            reason: error instanceof Error ? error.message : 'unknown',
          }),
      );
      // Undelivered alerts are retried on the next tick (unless there is no
      // channel at all; that is logged once at start).
      if (delivered > 0 || this.channels.length === 0) {
        for (const { key, next } of decisions) await this.store.save(key, next);
      }
      this.logger.info('Monitoring alerts', { count: decisions.length, delivered });
    }

    await this.maybeSendDigest(now, results, queues);
    return results;
  }

  private async maybeSendDigest(now: Date, results: CheckResult[], queues: QueueSample[]) {
    const { date, hour } = localDateHour(now, this.config.timeZone);
    if (hour < this.config.digestHour || (await this.store.lastDigestDate()) === date) return;
    const [moderation, databaseBytes, meiliBytes] = await Promise.all([
      this.sources.dailyModeration(now).catch(() => null),
      this.sources.databaseBytes(),
      this.sources.meiliBytes(),
    ]);
    const text = formatDigest({
      environment: this.config.environment,
      results,
      queues,
      moderation,
      databaseBytes,
      meiliBytes,
    });
    const delivered = await broadcast(
      this.channels,
      `[Kurvenfunk ${this.config.environment}] Tagesbericht ${date}`,
      text,
      (channel, error) =>
        this.logger.error('Monitoring digest delivery failed', {
          channel,
          reason: error instanceof Error ? error.message : 'unknown',
        }),
    );
    if (delivered > 0) await this.store.setLastDigestDate(date);
  }
}
