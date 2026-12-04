import { createPrismaClient } from '@kurvenfunk/database';
import { createLogger } from '@kurvenfunk/logger';
import Redis from 'ioredis';

import { NotificationMailer } from '../notifications/notification-mailer';
import { loadNotificationMailConfig } from '../notifications/notification-mail.config';
import type { StoredState } from './alert-state';
import { MailChannel, TelegramChannel, type AlertChannel } from './channels';
import {
  apiTrafficSample,
  backupSample,
  dailyModeration,
  databaseSizeBytes,
  diskSamples,
  hostSample,
  importStats,
  meiliSizeBytes,
  moderationStats,
  probes,
  QueueCollector,
} from './collectors';
import { Monitor, type MonitorStore } from './monitor';
import { loadMonitorConfig } from './monitor.config';

/**
 * Phase 29: entry point of the monitor container (same image as the worker,
 * `node dist/monitoring/main.js`). It runs apart from the worker so a dead
 * worker is still reported.
 */
const logger = createLogger({ service: 'monitor' });

function redisStore(redis: Redis, environment: string): MonitorStore {
  const stateKey = `kurvenfunk:monitor:${environment}:state`;
  const digestKey = `kurvenfunk:monitor:${environment}:digest`;
  return {
    async load() {
      const raw = await redis.hgetall(stateKey);
      const states = new Map<string, StoredState>();
      for (const [key, value] of Object.entries(raw)) {
        try {
          states.set(key, JSON.parse(value) as StoredState);
        } catch {
          // A corrupt entry is treated as unknown and rewritten.
        }
      }
      return states;
    },
    async save(key, state) {
      await redis.hset(stateKey, key, JSON.stringify(state));
    },
    lastDigestDate: () => redis.get(digestKey),
    async setLastDigestDate(date) {
      await redis.set(digestKey, date, 'EX', 3 * 86_400);
    },
  };
}

async function main() {
  const config = loadMonitorConfig();
  const connection = {
    host: process.env.REDIS_HOST ?? 'redis',
    port: Number(process.env.REDIS_PORT ?? 6379),
    password: process.env.REDIS_PASSWORD,
  };
  const redis = new Redis({ ...connection, maxRetriesPerRequest: 2 });
  const database = createPrismaClient();
  const queues = new QueueCollector(connection);

  const channels: AlertChannel[] = [];
  if (config.telegram) {
    channels.push(new TelegramChannel(config.telegram.token, config.telegram.chatId));
  }
  if (config.mailTo.length > 0) {
    const mailConfig = loadNotificationMailConfig();
    const mailer = new NotificationMailer(mailConfig);
    if (mailer.enabled) channels.push(new MailChannel(mailer, config.mailTo));
  }
  if (channels.length === 0) {
    logger.error('Monitor has no alert channel; set Telegram and/or MONITOR_MAIL_TO', {
      event: 'monitor.no_channel',
    });
  }

  const monitor = new Monitor(
    config,
    {
      probes: () => probes(config),
      apiTraffic: () => apiTrafficSample(config),
      queues: () => queues.sample(),
      imports: (now) => importStats(database, now),
      moderation: (now) => moderationStats(database, now),
      host: () => hostSample(),
      disks: () => diskSamples(config.diskPaths),
      backups: () => Promise.all(config.backups.map((target) => backupSample(target))),
      dailyModeration: (now) => dailyModeration(database, now),
      databaseBytes: () => databaseSizeBytes(database),
      meiliBytes: () => meiliSizeBytes(config),
    },
    redisStore(redis, config.environment),
    channels,
    {
      info: (message, metadata) => logger.info(message, { event: 'monitor', metadata }),
      error: (message, metadata) => logger.error(message, { event: 'monitor', metadata }),
    },
  );

  logger.info('Monitor started', {
    event: 'monitor.started',
    metadata: {
      environment: config.environment,
      intervalSeconds: config.intervalMs / 1000,
      channels: channels.map((channel) => channel.name),
      hostChecks: config.hostChecks,
      backups: config.backups.map((target) => target.name),
    },
  });

  let stopping = false;
  const stop = () => {
    stopping = true;
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);

  while (!stopping) {
    const started = Date.now();
    try {
      const results = await monitor.tick();
      const bad = results.filter((result) => result.severity !== 'ok');
      logger.info('Monitor tick', {
        event: 'monitor.tick',
        metadata: { checks: results.length, bad: bad.map((result) => result.key) },
      });
    } catch (error) {
      logger.error('Monitor tick failed', {
        event: 'monitor.tick.failed',
        metadata: { reason: error instanceof Error ? error.message : 'unknown' },
      });
    }
    const wait = Math.max(1000, config.intervalMs - (Date.now() - started));
    for (let waited = 0; waited < wait && !stopping; waited += 1000) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }

  await queues.close();
  await database.$disconnect();
  redis.disconnect();
}

void main().catch((error: unknown) => {
  logger.error('Monitor failed to start', {
    event: 'monitor.start.failed',
    metadata: { reason: error instanceof Error ? error.message : 'unknown' },
  });
  process.exitCode = 1;
});
