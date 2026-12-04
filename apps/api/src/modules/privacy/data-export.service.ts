import { HttpException, HttpStatus, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ServiceUnavailableException } from '@nestjs/common';
import Redis from 'ioredis';

import { apiDatabase } from '../../infrastructure/database/api-database';
import { collectUserData, type UserDataExport } from './data-export';

/** One export per account and window; an export reads every user table. */
export const DATA_EXPORT_COOLDOWN_SECONDS = 5 * 60;

export interface ExportCooldownStore {
  /** Returns true when the slot was free and is now taken. */
  acquire(key: string, ttlSeconds: number): Promise<boolean>;
  release(key: string): Promise<void>;
}

export class RedisExportCooldownStore implements ExportCooldownStore {
  constructor(private readonly redis: Redis) {}

  async acquire(key: string, ttlSeconds: number): Promise<boolean> {
    return (await this.redis.set(key, '1', 'EX', ttlSeconds, 'NX')) === 'OK';
  }

  async release(key: string): Promise<void> {
    await this.redis.del(key);
  }
}

@Injectable()
export class DataExportService implements OnModuleDestroy {
  private readonly redis: Redis | null;
  private readonly cooldown: ExportCooldownStore;

  constructor(
    config: ConfigService,
    cooldown?: ExportCooldownStore,
    private readonly collect: typeof collectUserData = collectUserData,
  ) {
    if (cooldown) {
      this.redis = null;
      this.cooldown = cooldown;
    } else {
      this.redis = new Redis({
        host: config.get<string>('REDIS_HOST', 'redis'),
        port: Number(config.get<number>('REDIS_PORT', 6379)),
        password: config.getOrThrow<string>('REDIS_PASSWORD'),
        lazyConnect: true,
        connectTimeout: 1500,
        maxRetriesPerRequest: 1,
      });
      this.cooldown = new RedisExportCooldownStore(this.redis);
    }
  }

  async exportFor(userId: string, email: string | null): Promise<UserDataExport> {
    const key = `kurvenfunk:privacy:export-cooldown:v1:${userId}`;

    let acquired: boolean;
    try {
      acquired = await this.cooldown.acquire(key, DATA_EXPORT_COOLDOWN_SECONDS);
    } catch {
      throw new ServiceUnavailableException({
        code: 'DATA_EXPORT_UNAVAILABLE',
        message: 'Der Datenexport ist vorübergehend nicht verfügbar.',
      });
    }

    if (!acquired) {
      throw new HttpException(
        {
          code: 'DATA_EXPORT_RATE_LIMITED',
          message: 'Du kannst deine Daten höchstens alle fünf Minuten exportieren.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    try {
      return await this.collect(apiDatabase(), userId, email, new Date());
    } catch (error) {
      // A failed export must not lock the user out for the whole window.
      await this.cooldown.release(key).catch(() => undefined);
      throw error;
    }
  }

  onModuleDestroy(): void {
    if (this.redis && this.redis.status !== 'end') {
      this.redis.disconnect();
    }
  }
}
