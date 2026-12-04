import { decide, formatDecision, type StoredState } from './alert-state';
import { broadcast, MailChannel, TelegramChannel, type AlertChannel } from './channels';
import {
  evaluateApiErrors,
  evaluateBackups,
  evaluateDisks,
  evaluateHost,
  evaluateImports,
  evaluateModeration,
  evaluateProbes,
  evaluateQueues,
  type CheckResult,
  type QueueSample,
} from './checks';
import { formatDigest, localDateHour } from './digest';
import { Monitor, type MonitorSources, type MonitorStore } from './monitor';
import { loadMonitorConfig } from './monitor.config';

const config = loadMonitorConfig({ MONITOR_ENVIRONMENT: 'dev' });
const t = config.thresholds;

describe('monitor config (29)', () => {
  it('uses safe defaults and parses lists', () => {
    const parsed = loadMonitorConfig({
      MONITOR_ENVIRONMENT: 'prod',
      MONITOR_TELEGRAM_BOT_TOKEN: '123:abc',
      MONITOR_TELEGRAM_CHAT_ID: '42',
      MONITOR_MAIL_TO: 'ops@example.invalid, second@example.invalid',
      MONITOR_BACKUP_DIRS: 'postgres=/backups/postgres:26,keycloak=/backups/keycloak',
      MONITOR_DISK_PATHS: '/host/srv',
      MONITOR_HOST_CHECKS: 'true',
    });
    expect(parsed.environment).toBe('PROD');
    expect(parsed.intervalMs).toBe(60_000);
    expect(parsed.telegram).toEqual({ token: '123:abc', chatId: '42' });
    expect(parsed.mailTo).toEqual(['ops@example.invalid', 'second@example.invalid']);
    expect(parsed.backups).toEqual([
      { name: 'postgres', path: '/backups/postgres', maxAgeHours: 26 },
      { name: 'keycloak', path: '/backups/keycloak', maxAgeHours: 26 },
    ]);
    expect(parsed.hostChecks).toBe(true);
    expect(parsed.apiUrl).toBe('http://api:3000');
  });

  it('rejects incomplete or malformed settings', () => {
    expect(() => loadMonitorConfig({})).toThrow('MONITOR_ENVIRONMENT');
    expect(() =>
      loadMonitorConfig({ MONITOR_ENVIRONMENT: 'dev', MONITOR_TELEGRAM_BOT_TOKEN: 'x' }),
    ).toThrow('CHAT_ID');
    expect(() =>
      loadMonitorConfig({ MONITOR_ENVIRONMENT: 'dev', MONITOR_MAIL_TO: 'not-an-address' }),
    ).toThrow('MONITOR_MAIL_TO');
    expect(() =>
      loadMonitorConfig({ MONITOR_ENVIRONMENT: 'dev', MONITOR_BACKUP_DIRS: 'relative=backups' }),
    ).toThrow('MONITOR_BACKUP_DIRS');
    expect(() =>
      loadMonitorConfig({ MONITOR_ENVIRONMENT: 'dev', MONITOR_INTERVAL_SECONDS: '5' }),
    ).toThrow('MONITOR_INTERVAL_SECONDS');
  });
});

describe('checks (272–278)', () => {
  it('272: probes and API error rate', () => {
    const [api, web, slow] = evaluateProbes(
      [
        { name: 'API', status: 503, latencyMs: 20 },
        { name: 'Web', status: null, latencyMs: 5000, error: 'Zeitüberschreitung' },
        { name: 'Keycloak', status: 200, latencyMs: 2500 },
      ],
      t,
    );
    expect(api.severity).toBe('crit');
    expect(web.severity).toBe('crit');
    expect(web.summary).toContain('Zeitüberschreitung');
    expect(slow.severity).toBe('warn');
    expect(evaluateApiErrors({ requests: 100, serverErrors: 1 }, null, t).severity).toBe('ok');
    expect(
      evaluateApiErrors({ requests: 200, serverErrors: 20 }, { requests: 100, serverErrors: 1 }, t)
        .severity,
    ).toBe('warn');
    // Too few requests to judge.
    expect(
      evaluateApiErrors({ requests: 105, serverErrors: 4 }, { requests: 100, serverErrors: 1 }, t)
        .severity,
    ).toBe('ok');
    // A restarted API resets the counters.
    expect(
      evaluateApiErrors({ requests: 5, serverErrors: 5 }, { requests: 100, serverErrors: 1 }, t)
        .severity,
    ).toBe('ok');
  });

  it('273: queues need a worker, no backlog and no burst of failures', () => {
    const counts = { waiting: 0, active: 0, completed: 10, failed: 3, delayed: 0 };
    const samples: QueueSample[] = [
      { name: 'a', counts, workers: 1 },
      { name: 'b', counts, workers: 0 },
      { name: 'c', counts: { ...counts, waiting: 5000 }, workers: 1 },
      { name: 'd', counts: { ...counts, failed: 20 }, workers: 1 },
      { name: 'e', counts: null, workers: 0 },
    ];
    const results = evaluateQueues(samples, new Map([['d', 3]]), t);
    expect(results.map((result) => result.severity)).toEqual([
      'ok',
      'crit',
      'crit',
      'warn',
      'crit',
    ]);
    expect(results[3].summary).toContain('+17 neue Fehler');
  });

  it('274/275: imports and moderation', () => {
    const now = new Date('2026-12-04T12:00:00Z');
    expect(
      evaluateImports({ lastSuccessAt: now, failedLastHour: 0, deadLetterLastDay: 1 }, now, t)
        .severity,
    ).toBe('warn');
    expect(
      evaluateImports({ lastSuccessAt: now, failedLastHour: 5, deadLetterLastDay: 0 }, now, t)
        .severity,
    ).toBe('warn');
    expect(
      evaluateImports({ lastSuccessAt: null, failedLastHour: 0, deadLetterLastDay: 0 }, now, t)
        .severity,
    ).toBe('ok');
    const strict = { ...t, importMaxAgeMinutes: 60 };
    expect(
      evaluateImports(
        {
          lastSuccessAt: new Date('2026-12-04T09:00:00Z'),
          failedLastHour: 0,
          deadLetterLastDay: 0,
        },
        now,
        strict,
      ),
    ).toEqual({
      key: 'imports',
      severity: 'warn',
      summary: 'Letzter erfolgreicher Import vor 180 min',
    });
    expect(
      evaluateModeration({ reportsLastHour: 2, ipBlocksLastHour: 0, redCardsLastHour: 0 }, t)
        .severity,
    ).toBe('ok');
    const busy = evaluateModeration(
      { reportsLastHour: 40, ipBlocksLastHour: 12, redCardsLastHour: 0 },
      t,
    );
    expect(busy.severity).toBe('warn');
    expect(busy.summary).toContain('40 Meldungen/h, 12 IP-Sperren/h');
  });

  it('276/277: host load, memory and disks', () => {
    const [cpu, memory] = evaluateHost(
      { load5: 13, cpus: 4, memTotalKb: 8_000_000, memAvailableKb: 300_000 },
      t,
    );
    expect(cpu.severity).toBe('crit');
    expect(memory.severity).toBe('crit');
    const [calmCpu, calmMemory] = evaluateHost(
      { load5: 1, cpus: 4, memTotalKb: 8_000_000, memAvailableKb: 4_000_000 },
      t,
    );
    expect([calmCpu.severity, calmMemory.severity]).toEqual(['ok', 'ok']);
    const gb = 1024 ** 3;
    expect(
      evaluateDisks(
        [
          { path: '/a', totalBytes: 100 * gb, freeBytes: 50 * gb },
          { path: '/b', totalBytes: 100 * gb, freeBytes: 15 * gb },
          { path: '/c', totalBytes: 100 * gb, freeBytes: 5 * gb },
          { path: '/d', totalBytes: 0, freeBytes: 0 },
        ],
        t,
      ).map((result) => result.severity),
    ).toEqual(['ok', 'warn', 'crit', 'crit']);
  });

  it('278: missing, stale, tiny and unreadable backups are critical', () => {
    const now = new Date('2026-12-04T12:00:00Z');
    const target = { name: 'postgres', path: '/backups/postgres', maxAgeHours: 26 };
    const results = evaluateBackups(
      [
        {
          target,
          newest: { name: 'fresh', modifiedAt: new Date('2026-12-04T03:00:00Z'), bytes: 5_000_000 },
        },
        {
          target,
          newest: { name: 'old', modifiedAt: new Date('2026-12-02T03:00:00Z'), bytes: 5_000_000 },
        },
        {
          target,
          newest: { name: 'empty', modifiedAt: new Date('2026-12-04T03:00:00Z'), bytes: 10 },
        },
        { target, newest: null },
        { target, newest: null, error: 'Verzeichnis nicht lesbar' },
      ],
      now,
    );
    expect(results.map((result) => result.severity)).toEqual([
      'ok',
      'crit',
      'crit',
      'crit',
      'crit',
    ]);
  });
});

describe('alert state (29)', () => {
  const warn: CheckResult = { key: 'x', severity: 'warn', summary: 'langsam' };
  const crit: CheckResult = { key: 'x', severity: 'crit', summary: 'down' };
  const fine: CheckResult = { key: 'x', severity: 'ok', summary: 'ok' };
  const hour = 3_600_000;

  it('alerts on a new problem, stays quiet, reminds, escalates and recovers', () => {
    expect(decide(fine, null, 0, 6 * hour).decision).toBeNull();
    const first = decide(warn, null, 0, 6 * hour);
    expect(first.decision?.kind).toBe('alert');
    const quiet = decide(warn, first.next, hour, 6 * hour);
    expect(quiet.decision).toBeNull();
    const escalated = decide(crit, quiet.next, 2 * hour, 6 * hour);
    expect(escalated.decision?.kind).toBe('alert');
    expect(escalated.next.since).toBe(0);
    const reminder = decide(crit, escalated.next, 8 * hour, 6 * hour);
    expect(reminder.decision).toMatchObject({ kind: 'reminder', sinceMs: 8 * hour });
    const lower = decide(warn, reminder.next, 9 * hour, 6 * hour);
    expect(lower.decision).toBeNull();
    const recovered = decide(fine, lower.next, 10 * hour, 6 * hour);
    expect(recovered.decision).toMatchObject({ kind: 'recovery', sinceMs: 10 * hour });
    expect(decide(fine, recovered.next, 11 * hour, 6 * hour).decision).toBeNull();
  });

  it('formats messages with environment and duration', () => {
    expect(formatDecision('PROD', { kind: 'alert', result: crit, sinceMs: 0 })).toBe(
      '🔴 [PROD] KRITISCH: down',
    );
    expect(
      formatDecision('PROD', { kind: 'reminder', result: warn, sinceMs: 2 * hour + 5 * 60_000 }),
    ).toBe('⚠️ [PROD] Warnung: langsam (besteht seit 2 h 5 min)');
    expect(formatDecision('DEV', { kind: 'recovery', result: fine, sinceMs: 30 * 60_000 })).toBe(
      '✅ [DEV] Wieder ok nach 30 min: ok',
    );
  });
});

describe('channels (29)', () => {
  it('Telegram posts to the bot API and hides the token on failure', async () => {
    const calls: Array<[string, string]> = [];
    const ok: typeof fetch = (input, init) => {
      calls.push([
        input instanceof Request ? input.url : input.toString(),
        typeof init?.body === 'string' ? init.body : '',
      ]);
      return Promise.resolve(new Response('{}', { status: 200 }));
    };
    await new TelegramChannel('123:secret', '42', ok).send('s', 'Hallo');
    expect(calls[0][0]).toBe('https://api.telegram.org/bot123:secret/sendMessage');
    expect(JSON.parse(calls[0][1])).toEqual({
      chat_id: '42',
      text: 'Hallo',
      disable_web_page_preview: true,
    });

    const failing: typeof fetch = () => Promise.resolve(new Response('{}', { status: 401 }));
    const error = await new TelegramChannel('123:secret', '42', failing)
      .send('s', 'x')
      .catch((reason: Error) => reason);
    expect((error as Error).message).toBe('TELEGRAM_SEND_FAILED_401');
    expect((error as Error).message).not.toContain('secret');
  });

  it('mail goes to every recipient with escaped HTML', async () => {
    const sent: Array<{ to: string; html: string }> = [];
    const mailer = {
      send: (to: string, email: { html: string }) => {
        sent.push({ to, html: email.html });
        return Promise.resolve();
      },
    };
    await new MailChannel(mailer, ['a@example.invalid', 'b@example.invalid']).send('s', '<b>x</b>');
    expect(sent.map((item) => item.to)).toEqual(['a@example.invalid', 'b@example.invalid']);
    expect(sent[0].html).toContain('&lt;b&gt;x&lt;/b&gt;');
  });

  it('broadcast survives a failing channel', async () => {
    const errors: string[] = [];
    const good: AlertChannel = { name: 'good', send: () => Promise.resolve() };
    const bad: AlertChannel = { name: 'bad', send: () => Promise.reject(new Error('x')) };
    expect(await broadcast([good, bad], 's', 't', (name) => errors.push(name))).toBe(1);
    expect(errors).toEqual(['bad']);
  });
});

describe('digest (29)', () => {
  it('summarises problems, queues, moderation and storage', () => {
    const text = formatDigest({
      environment: 'PROD',
      results: [
        { key: 'http:API', severity: 'ok', summary: 'API erreichbar' },
        { key: 'disk:/host', severity: 'warn', summary: '/host: 85 % belegt' },
        { key: 'backup:postgres', severity: 'ok', summary: 'Backup postgres: ok' },
        { key: 'host:cpu', severity: 'ok', summary: 'CPU-Last 0.50' },
      ],
      queues: [
        {
          name: 'notifications',
          counts: { waiting: 1, active: 0, completed: 50, failed: 2, delayed: 0 },
          workers: 1,
        },
      ],
      moderation: {
        reports: 4,
        openReports: 2,
        yellowCards: 1,
        redCards: 0,
        ipBlocks: 0,
        appealsDecided: 4,
        appealsAccepted: 1,
      },
      databaseBytes: 50 * 1024 * 1024,
      meiliBytes: null,
    });
    expect(text).toContain('[PROD] Tagesbericht');
    expect(text).toContain('1 Prüfung(en) auffällig');
    expect(text).toContain('⚠️ /host: 85 % belegt');
    expect(text).toContain('notifications: wartend 1, fehlgeschlagen 2');
    expect(text).toContain('stattgegeben 1 (25 % stattgegeben)');
    expect(text).toContain('PostgreSQL 50.0 MB');
    expect(text).toContain('Backup postgres: ok');
  });

  it('computes the local date and hour in Vienna', () => {
    expect(localDateHour(new Date('2026-12-04T07:30:00Z'), 'Europe/Vienna')).toEqual({
      date: '2026-12-04',
      hour: 8,
    });
    expect(localDateHour(new Date('2026-12-04T23:30:00Z'), 'Europe/Vienna')).toEqual({
      date: '2026-12-05',
      hour: 0,
    });
  });
});

describe('Monitor tick (29)', () => {
  function setup(overrides: Partial<MonitorSources> = {}) {
    const sent: string[] = [];
    const states = new Map<string, StoredState>();
    let digestDate: string | null = null;
    const store: MonitorStore = {
      load: () => Promise.resolve(new Map(states)),
      save: (key, state) => {
        states.set(key, state);
        return Promise.resolve();
      },
      lastDigestDate: () => Promise.resolve(digestDate),
      setLastDigestDate: (date) => {
        digestDate = date;
        return Promise.resolve();
      },
    };
    const counts = { waiting: 0, active: 0, completed: 1, failed: 0, delayed: 0 };
    const sources: MonitorSources = {
      probes: () => Promise.resolve([{ name: 'API', status: 200, latencyMs: 10 }]),
      apiTraffic: () => Promise.resolve(null),
      queues: () => Promise.resolve([{ name: 'notifications', counts, workers: 1 }]),
      imports: () =>
        Promise.resolve({ lastSuccessAt: null, failedLastHour: 0, deadLetterLastDay: 0 }),
      moderation: () =>
        Promise.resolve({ reportsLastHour: 0, ipBlocksLastHour: 0, redCardsLastHour: 0 }),
      host: () => Promise.resolve(null),
      disks: () => Promise.resolve([]),
      backups: () => Promise.resolve([]),
      dailyModeration: () => Promise.resolve(null),
      databaseBytes: () => Promise.resolve(null),
      meiliBytes: () => Promise.resolve(null),
      ...overrides,
    };
    const channel: AlertChannel = {
      name: 'test',
      send: (subject, text) => {
        sent.push(`${subject}\n${text}`);
        return Promise.resolve();
      },
    };
    const logger = { info: jest.fn(), error: jest.fn() };
    const monitor = new Monitor({ ...config, digestHour: 8 }, sources, store, [channel], logger);
    return { monitor, sent, states, sources };
  }

  it('sends one alert per incident, then a recovery, and one digest per day', async () => {
    let workers = 1;
    const { monitor, sent } = setup({
      queues: () =>
        Promise.resolve([
          {
            name: 'notifications',
            counts: { waiting: 0, active: 0, completed: 1, failed: 0, delayed: 0 },
            workers,
          },
        ]),
    });
    const night = new Date('2026-12-04T01:00:00Z'); // 02:00 Vienna, before the digest hour
    await monitor.tick(night);
    expect(sent).toHaveLength(0);

    workers = 0;
    await monitor.tick(new Date(night.getTime() + 60_000));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('[Kurvenfunk DEV] Monitoring: KRITISCH');
    expect(sent[0]).toContain('kein Worker');
    await monitor.tick(new Date(night.getTime() + 120_000));
    expect(sent).toHaveLength(1);

    workers = 1;
    await monitor.tick(new Date(night.getTime() + 180_000));
    expect(sent).toHaveLength(2);
    expect(sent[1]).toContain('Entwarnung');

    const morning = new Date('2026-12-04T07:05:00Z'); // 08:05 Vienna
    await monitor.tick(morning);
    await monitor.tick(new Date(morning.getTime() + 60_000));
    expect(sent).toHaveLength(3);
    expect(sent[2]).toContain('Tagesbericht 2026-12-04');
  });

  it('retries an alert that no channel delivered', async () => {
    const { monitor, states } = setup({
      probes: () =>
        Promise.resolve([{ name: 'API', status: null, latencyMs: 1, error: 'Verbindungsfehler' }]),
    });
    (monitor as unknown as { channels: AlertChannel[] }).channels.splice(0, 1, {
      name: 'down',
      send: () => Promise.reject(new Error('offline')),
    });
    await monitor.tick(new Date('2026-12-04T01:00:00Z'));
    expect(states.has('http:API')).toBe(false);
  });

  it('reports an unreadable database as critical instead of crashing', async () => {
    const { monitor, sent } = setup({
      imports: () => Promise.reject(new Error('db down')),
      moderation: () => Promise.reject(new Error('db down')),
    });
    const results = await monitor.tick(new Date('2026-12-04T01:00:00Z'));
    expect(results.find((result) => result.key === 'imports')?.severity).toBe('crit');
    expect(sent[0]).toContain('Importstatus nicht lesbar');
  });
});
