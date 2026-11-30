import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { createPrismaClient } from '@kurvenfunk/database';

import {
  apiDatabase,
  apiDatabasePoolMax,
  DEFAULT_API_DATABASE_POOL_MAX,
  disconnectApiDatabase,
} from './api-database';
import { ApiDatabaseLifecycle } from './api-database.lifecycle';

jest.mock('@kurvenfunk/database', () => ({
  createPrismaClient: jest.fn(() => ({
    $disconnect: jest.fn().mockResolvedValue(undefined),
  })),
}));

const SOURCE_ROOT = join(__dirname, '..', '..');

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return path.endsWith('.ts') && !path.endsWith('.spec.ts') ? [path] : [];
  });
}

describe('shared API database client', () => {
  const originalPoolMax = process.env.DATABASE_POOL_MAX;

  afterEach(() => {
    if (originalPoolMax === undefined) delete process.env.DATABASE_POOL_MAX;
    else process.env.DATABASE_POOL_MAX = originalPoolMax;
  });

  it('creates exactly one client (one pool) for all callers', () => {
    const first = apiDatabase();
    const second = apiDatabase();

    expect(second).toBe(first);
    expect(createPrismaClient).toHaveBeenCalledTimes(1);
    expect(createPrismaClient).toHaveBeenCalledWith(process.env.DATABASE_URL, {
      poolMax: DEFAULT_API_DATABASE_POOL_MAX,
    });
  });

  it('applies a configured pool size', () => {
    process.env.DATABASE_POOL_MAX = '20';
    apiDatabase();

    expect(createPrismaClient).toHaveBeenLastCalledWith(process.env.DATABASE_URL, {
      poolMax: 20,
    });
  });

  it.each(['0', '-1', '1.5', '101', 'many'])('rejects DATABASE_POOL_MAX=%s', (value) => {
    expect(() => apiDatabasePoolMax(value)).toThrow('DATABASE_POOL_MAX');
  });

  it('disconnects once on shutdown and opens a fresh client afterwards', async () => {
    const client = apiDatabase();
    const disconnect = (client as unknown as { $disconnect: jest.Mock }).$disconnect;

    await new ApiDatabaseLifecycle().onApplicationShutdown();
    await disconnectApiDatabase();

    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(apiDatabase()).not.toBe(client);
  });

  it('is the only place in the API that creates or disconnects a Prisma client', () => {
    const offenders = sourceFiles(SOURCE_ROOT)
      .filter((path) => !path.endsWith(join('infrastructure', 'database', 'api-database.ts')))
      .filter((path) => {
        const source = readFileSync(path, 'utf8');
        return /createPrismaClient\s*\(|\.database\.\$disconnect\s*\(/u.test(source);
      })
      .map((path) => relative(SOURCE_ROOT, path));

    expect(offenders).toEqual([]);
  });
});
