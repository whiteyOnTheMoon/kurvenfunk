import type { ConfigService } from '@nestjs/config';

import { ReadCacheService, type ReadCacheStore } from './read-cache.service';

class MemoryStore implements ReadCacheStore {
  readonly data = new Map<string, string>();
  readonly ttls = new Map<string, number>();
  failing = false;

  get(key: string) {
    if (this.failing) return Promise.reject(new Error('down'));
    return Promise.resolve(this.data.get(key) ?? null);
  }

  set(key: string, value: string, ttlSeconds: number) {
    if (this.failing) return Promise.reject(new Error('down'));
    this.data.set(key, value);
    this.ttls.set(key, ttlSeconds);
    return Promise.resolve();
  }

  incr(key: string) {
    if (this.failing) return Promise.reject(new Error('down'));
    const next = Number(this.data.get(key) ?? '0') + 1;
    this.data.set(key, String(next));
    return Promise.resolve(next);
  }
}

const config = {} as ConfigService;

describe('ReadCacheService (Phase 27.258)', () => {
  it('serves the second read from the cache with the route TTL', async () => {
    const store = new MemoryStore();
    const cache = new ReadCacheService(config, store);
    const load = jest
      .fn()
      .mockResolvedValue({ table: [1, 2], at: new Date('2026-12-04T10:00:00Z') });

    const first = await cache.getOrLoad('sport', '/api/v1/standings/bundesliga?', 60, load);
    const second = await cache.getOrLoad('sport', '/api/v1/standings/bundesliga?', 60, load);

    expect(first.hit).toBe(false);
    expect(second).toEqual({
      hit: true,
      value: { table: [1, 2], at: '2026-12-04T10:00:00.000Z' },
    });
    expect(load).toHaveBeenCalledTimes(1);
    expect([...store.ttls.values()]).toEqual([60]);
  });

  it('keys by request, so different routes and queries never mix', async () => {
    const cache = new ReadCacheService(config, new MemoryStore());
    await cache.getOrLoad('sport', '/api/v1/matches?competition=a', 60, () => Promise.resolve('a'));
    const other = await cache.getOrLoad('sport', '/api/v1/matches?competition=b', 60, () =>
      Promise.resolve('b'),
    );
    expect(other).toEqual({ hit: false, value: 'b' });
  });

  it('invalidates a whole namespace by bumping its version', async () => {
    const store = new MemoryStore();
    const cache = new ReadCacheService(config, store);
    const load = jest.fn().mockResolvedValueOnce('old').mockResolvedValueOnce('new');

    await cache.getOrLoad('sport', '/x', 300, load);
    await cache.invalidate('sport');
    const after = await cache.getOrLoad('sport', '/x', 300, load);

    expect(after).toEqual({ hit: false, value: 'new' });
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('fails open: without Redis every read goes to the loader', async () => {
    const store = new MemoryStore();
    store.failing = true;
    const cache = new ReadCacheService(config, store);
    const load = jest.fn().mockResolvedValue('db');

    await expect(cache.getOrLoad('sport', '/x', 60, load)).resolves.toEqual({
      hit: false,
      value: 'db',
    });
    await expect(cache.getOrLoad('sport', '/x', 60, load)).resolves.toEqual({
      hit: false,
      value: 'db',
    });
    await expect(cache.invalidate('sport')).resolves.toBeUndefined();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('never caches loader errors', async () => {
    const store = new MemoryStore();
    const cache = new ReadCacheService(config, store);
    await expect(
      cache.getOrLoad('sport', '/x', 60, () => Promise.reject(new Error('404'))),
    ).rejects.toThrow('404');
    expect([...store.data.keys()].filter((key) => !key.endsWith(':version'))).toEqual([]);
  });
});
