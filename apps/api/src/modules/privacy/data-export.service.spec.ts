jest.mock('@kurvenfunk/database', () => ({ createPrismaClient: () => ({}) }));

import { HttpException, ServiceUnavailableException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';

import {
  DATA_EXPORT_COOLDOWN_SECONDS,
  DataExportService,
  type ExportCooldownStore,
} from './data-export.service';

class MemoryCooldown implements ExportCooldownStore {
  readonly keys = new Map<string, number>();
  failing = false;

  acquire(key: string, ttlSeconds: number): Promise<boolean> {
    if (this.failing) return Promise.reject(new Error('redis down'));
    if (this.keys.has(key)) return Promise.resolve(false);
    this.keys.set(key, ttlSeconds);
    return Promise.resolve(true);
  }

  release(key: string): Promise<void> {
    this.keys.delete(key);
    return Promise.resolve();
  }
}

const config = {} as ConfigService;

describe('DataExportService', () => {
  it('exports once per cooldown window and per user', async () => {
    const store = new MemoryCooldown();
    const collect = jest.fn().mockResolvedValue({ format: 'kurvenfunk-data-export' });
    const service = new DataExportService(config, store, collect);

    await expect(service.exportFor('user-a', 'a@example.test')).resolves.toEqual({
      format: 'kurvenfunk-data-export',
    });
    expect(collect).toHaveBeenCalledWith(
      expect.anything(),
      'user-a',
      'a@example.test',
      expect.any(Date),
    );
    expect([...store.keys.values()]).toEqual([DATA_EXPORT_COOLDOWN_SECONDS]);

    const second = service.exportFor('user-a', null);
    await expect(second).rejects.toBeInstanceOf(HttpException);
    await expect(service.exportFor('user-a', null)).rejects.toMatchObject({ status: 429 });

    await expect(service.exportFor('user-b', null)).resolves.toBeDefined();
    expect(collect).toHaveBeenCalledTimes(2);
  });

  it('frees the slot again when collecting fails', async () => {
    const store = new MemoryCooldown();
    const collect = jest.fn().mockRejectedValueOnce(new Error('db')).mockResolvedValue({});
    const service = new DataExportService(config, store, collect);

    await expect(service.exportFor('user-a', null)).rejects.toThrow('db');
    await expect(service.exportFor('user-a', null)).resolves.toEqual({});
  });

  it('fails closed with 503 when the cooldown store is unavailable', async () => {
    const store = new MemoryCooldown();
    store.failing = true;
    const collect = jest.fn();
    const service = new DataExportService(config, store, collect);

    await expect(service.exportFor('user-a', null)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(collect).not.toHaveBeenCalled();
  });
});
