import { formatBytes, type CheckResult, type QueueSample } from './checks';
import type { DailyModeration } from './collectors';

/** Phase 29: the daily report; its arrival also proves the monitor runs. */
export interface DigestInput {
  environment: string;
  results: CheckResult[];
  queues: QueueSample[];
  moderation: DailyModeration | null;
  databaseBytes: number | null;
  meiliBytes: number | null;
}

const marker = { ok: '✅', warn: '⚠️', crit: '🔴' } as const;

export function formatDigest(input: DigestInput): string {
  const bad = input.results.filter((result) => result.severity !== 'ok');
  const lines = [
    `📋 [${input.environment}] Tagesbericht Kurvenfunk`,
    bad.length === 0 ? 'Alle Prüfungen ok.' : `${bad.length} Prüfung(en) auffällig:`,
    ...bad.map((result) => `${marker[result.severity]} ${result.summary}`),
    '',
    'Queues:',
    ...input.queues.map((queue) =>
      queue.counts
        ? `• ${queue.name}: wartend ${queue.counts.waiting}, fehlgeschlagen ${queue.counts.failed}, erledigt ${queue.counts.completed}, Worker ${queue.workers}`
        : `• ${queue.name}: nicht lesbar`,
    ),
  ];
  if (input.moderation) {
    const m = input.moderation;
    const falsePositives =
      m.appealsDecided > 0
        ? ` (${Math.round((m.appealsAccepted / m.appealsDecided) * 100)} % stattgegeben)`
        : '';
    lines.push(
      '',
      'Moderation (24 h):',
      `• Meldungen ${m.reports}, offen gesamt ${m.openReports}`,
      `• Gelbe Karten ${m.yellowCards}, rote Karten ${m.redCards}, IP-Sperren ${m.ipBlocks}`,
      `• Einsprüche entschieden ${m.appealsDecided}, stattgegeben ${m.appealsAccepted}${falsePositives}`,
    );
  }
  const sizes = [
    input.databaseBytes === null ? null : `PostgreSQL ${formatBytes(input.databaseBytes)}`,
    input.meiliBytes === null ? null : `Meilisearch ${formatBytes(input.meiliBytes)}`,
  ].filter(Boolean);
  const disks = input.results.filter(
    (result) => result.key.startsWith('disk:') || result.key.startsWith('backup:'),
  );
  if (sizes.length > 0 || disks.length > 0) {
    lines.push('', 'Speicher:');
    if (sizes.length > 0) lines.push(`• ${sizes.join(', ')}`);
    lines.push(...disks.map((result) => `• ${result.summary}`));
  }
  const host = input.results.filter((result) => result.key.startsWith('host:'));
  if (host.length > 0) {
    lines.push('', 'Server:', ...host.map((result) => `• ${result.summary}`));
  }
  return lines.join('\n');
}

/** Local calendar date and hour in the configured zone. */
export function localDateHour(now: Date, timeZone: string): { date: string; hour: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')) };
}
