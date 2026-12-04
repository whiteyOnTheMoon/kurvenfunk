/**
 * Phase 29: configuration of the monitor process. Every value comes from the
 * environment; secrets (Telegram token, mail credentials) are never logged.
 */
export interface BackupTarget {
  name: string;
  path: string;
  maxAgeHours: number;
}

export interface MonitorThresholds {
  queueWaitingWarn: number;
  queueWaitingCrit: number;
  queueFailedDeltaWarn: number;
  apiLatencyWarnMs: number;
  api5xxRatioWarn: number;
  loadPerCpuWarn: number;
  loadPerCpuCrit: number;
  memoryAvailableWarnPct: number;
  memoryAvailableCritPct: number;
  diskUsedWarnPct: number;
  diskUsedCritPct: number;
  importMaxAgeMinutes: number;
  importFailuresPerHourWarn: number;
  reportsPerHourWarn: number;
  ipBlocksPerHourWarn: number;
  redCardsPerHourWarn: number;
}

export interface MonitorConfig {
  environment: string;
  intervalMs: number;
  reminderMs: number;
  digestHour: number;
  timeZone: string;
  telegram: { token: string; chatId: string } | null;
  mailTo: string[];
  apiUrl: string;
  webUrl: string | null;
  keycloakUrl: string | null;
  meiliUrl: string | null;
  meiliKey: string | null;
  monitoringToken: string | null;
  hostChecks: boolean;
  diskPaths: string[];
  backups: BackupTarget[];
  thresholds: MonitorThresholds;
}

type Env = Record<string, string | undefined>;

function text(env: Env, name: string): string {
  return (env[name] ?? '').trim();
}

function number(env: Env, name: string, fallback: number, min = 0): number {
  const raw = text(env, name);
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < min) throw new Error(`MONITOR_CONFIG_INVALID: ${name}`);
  return parsed;
}

function url(env: Env, name: string, fallback: string | null): string | null {
  const raw = text(env, name) || fallback;
  if (!raw) return null;
  const parsed = new URL(raw);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`MONITOR_CONFIG_INVALID: ${name}`);
  }
  return raw.replace(/\/$/, '');
}

function list(env: Env, name: string): string[] {
  return text(env, name)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

/** `postgres=/backups/postgres:26,keycloak=/backups/keycloak:26` (hours optional). */
function backups(env: Env): BackupTarget[] {
  return list(env, 'MONITOR_BACKUP_DIRS').map((entry) => {
    const match = /^([a-z0-9-]+)=(\/[^:]+)(?::(\d+))?$/i.exec(entry);
    if (!match) throw new Error('MONITOR_CONFIG_INVALID: MONITOR_BACKUP_DIRS');
    return { name: match[1], path: match[2], maxAgeHours: Number(match[3] ?? 26) };
  });
}

export function loadMonitorConfig(env: Env = process.env): MonitorConfig {
  const environment = text(env, 'MONITOR_ENVIRONMENT').toUpperCase();
  if (!/^[A-Z][A-Z0-9-]{1,19}$/.test(environment)) {
    throw new Error('MONITOR_CONFIG_INVALID: MONITOR_ENVIRONMENT');
  }
  const token = text(env, 'MONITOR_TELEGRAM_BOT_TOKEN');
  const chatId = text(env, 'MONITOR_TELEGRAM_CHAT_ID');
  if (Boolean(token) !== Boolean(chatId)) {
    throw new Error('MONITOR_CONFIG_INVALID: MONITOR_TELEGRAM_BOT_TOKEN/CHAT_ID');
  }
  const mailTo = list(env, 'MONITOR_MAIL_TO');
  for (const address of mailTo) {
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(address)) {
      throw new Error('MONITOR_CONFIG_INVALID: MONITOR_MAIL_TO');
    }
  }
  return {
    environment,
    intervalMs: number(env, 'MONITOR_INTERVAL_SECONDS', 60, 15) * 1000,
    reminderMs: number(env, 'MONITOR_REMINDER_HOURS', 6, 1) * 3_600_000,
    digestHour: number(env, 'MONITOR_DIGEST_HOUR', 8),
    timeZone: text(env, 'MONITOR_TIME_ZONE') || 'Europe/Vienna',
    telegram: token ? { token, chatId } : null,
    mailTo,
    apiUrl: url(env, 'MONITOR_API_URL', 'http://api:3000')!,
    webUrl: url(env, 'MONITOR_WEB_URL', 'http://web:3000'),
    keycloakUrl: url(env, 'MONITOR_KEYCLOAK_URL', 'http://keycloak:8080'),
    meiliUrl: url(env, 'MEILI_URL', null),
    meiliKey: text(env, 'MEILI_MASTER_KEY') || null,
    monitoringToken: text(env, 'MONITORING_TOKEN') || null,
    hostChecks: text(env, 'MONITOR_HOST_CHECKS') === 'true',
    diskPaths: list(env, 'MONITOR_DISK_PATHS'),
    backups: backups(env),
    thresholds: {
      queueWaitingWarn: number(env, 'MONITOR_QUEUE_WAITING_WARN', 200),
      queueWaitingCrit: number(env, 'MONITOR_QUEUE_WAITING_CRIT', 2000),
      queueFailedDeltaWarn: number(env, 'MONITOR_QUEUE_FAILED_DELTA_WARN', 5, 1),
      apiLatencyWarnMs: number(env, 'MONITOR_API_LATENCY_WARN_MS', 1500),
      api5xxRatioWarn: number(env, 'MONITOR_API_5XX_RATIO_WARN', 0.05),
      loadPerCpuWarn: number(env, 'MONITOR_LOAD_PER_CPU_WARN', 1.5),
      loadPerCpuCrit: number(env, 'MONITOR_LOAD_PER_CPU_CRIT', 3),
      memoryAvailableWarnPct: number(env, 'MONITOR_MEMORY_AVAILABLE_WARN_PCT', 10),
      memoryAvailableCritPct: number(env, 'MONITOR_MEMORY_AVAILABLE_CRIT_PCT', 5),
      diskUsedWarnPct: number(env, 'MONITOR_DISK_USED_WARN_PCT', 80),
      diskUsedCritPct: number(env, 'MONITOR_DISK_USED_CRIT_PCT', 90),
      importMaxAgeMinutes: number(env, 'MONITOR_IMPORT_MAX_AGE_MINUTES', 0),
      importFailuresPerHourWarn: number(env, 'MONITOR_IMPORT_FAILURES_PER_HOUR_WARN', 3, 1),
      reportsPerHourWarn: number(env, 'MONITOR_REPORTS_PER_HOUR_WARN', 30, 1),
      ipBlocksPerHourWarn: number(env, 'MONITOR_IP_BLOCKS_PER_HOUR_WARN', 10, 1),
      redCardsPerHourWarn: number(env, 'MONITOR_RED_CARDS_PER_HOUR_WARN', 5, 1),
    },
  };
}
