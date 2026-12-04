import { createHash } from 'node:crypto';

import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

const PREFIX = 'kurvenfunk:read-cache:v1';

export type ReadCacheNamespace = 'sport';

export interface ReadCacheStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  incr(key: string): Promise<number>;
}

class RedisReadCacheStore implements ReadCacheStore {
  constructor(private readonly redis: Redis) {}

  get(key: string) {
    return this.redis.get(key);
  }

  async set(key: string, value: string, ttlSeconds: number) {
    await this.redis.set(key, value, 'EX', ttlSeconds);
  }

  incr(key: string) {
    return this.redis.incr(key);
  }
}

export interface ReadCacheResult<T> {
  value: T;
  hit: boolean;
}

/**
 * Phase 27.258: short-lived read cache for public, user-independent data.
 *
 * Invalidation is O(1): every namespace has a version counter that is part
 * of each key, a write bumps it and old entries simply expire by TTL.
 * Fails open: without Redis every request goes to the database as before.
 */
@Injectable()
export class ReadCacheService implements OnModuleDestroy {
  private readonly logger = new Logger(ReadCacheService.name);
  private readonly redis: Redis | null;
  private readonly store: ReadCacheStore | null;

  constructor(config: ConfigService, store?: ReadCacheStore) {
    if (store) {
      this.redis = null;
      this.store = store;
      return;
    }
    if (config.get<string>('READ_CACHE_ENABLED', 'true') === 'false') {
      this.redis = null;
      this.store = null;
      return;
    }
    this.redis = new Redis({
      host: config.get<string>('REDIS_HOST', 'redis'),
      port: Number(config.get<number>('REDIS_PORT', 6379)),
      password: config.getOrThrow<string>('REDIS_PASSWORD'),
      lazyConnect: true,
      connectTimeout: 1000,
      commandTimeout: 250,
      maxRetriesPerRequest: 0,
      enableOfflineQueue: false,
      retryStrategy: (attempt) => Math.min(attempt * 200, 2000),
    });
    this.redis.on('error', () => undefined);
    this.store = new RedisReadCacheStore(this.redis);
  }

  static keyFor(namespace: ReadCacheNamespace, version: string, request: string): string {
    const digest = createHash('sha256').update(request).digest('hex').slice(0, 32);
    return `${PREFIX}:${namespace}:${version}:${digest}`;
  }

  async getOrLoad<T>(
    namespace: ReadCacheNamespace,
    request: string,
    ttlSeconds: number,
    load: () => Promise<T>,
  ): Promise<ReadCacheResult<T>> {
    const store = this.store;
    if (!store) return { value: await load(), hit: false };

    let key: string | null = null;
    try {
      await this.connect();
      const version = (await store.get(`${PREFIX}:${namespace}:version`)) ?? '0';
      key = ReadCacheService.keyFor(namespace, version, request);
      const cached = await store.get(key);
      if (cached !== null) return { value: JSON.parse(cached) as T, hit: true };
    } catch {
      key = null; // Redis unavailable: serve from the database.
    }

    const value = await load();
    if (key !== null && value !== undefined) {
      try {
        await store.set(key, JSON.stringify(value), ttlSeconds);
      } catch {
        // Not cacheable or Redis gone; the response itself is unaffected.
      }
    }
    return { value, hit: false };
  }

  async invalidate(namespace: ReadCacheNamespace): Promise<void> {
    if (!this.store) return;
    try {
      await this.connect();
      await this.store.incr(`${PREFIX}:${namespace}:version`);
    } catch {
      // Entries expire by TTL anyway; a missed bump only delays freshness.
      this.logger.warn(`READ_CACHE_INVALIDATION_FAILED namespace=${namespace}`);
    }
  }

  private async connect(): Promise<void> {
    if (this.redis && this.redis.status === 'wait') await this.redis.connect();
  }

  onModuleDestroy(): void {
    if (this.redis && this.redis.status !== 'end') this.redis.disconnect();
  }
}
