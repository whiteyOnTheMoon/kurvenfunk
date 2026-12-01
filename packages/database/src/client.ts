import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from '../generated/prisma/client.js';

export interface PrismaClientOptions {
  /**
   * Upper bound of PostgreSQL connections in this client's pool. Defaults to
   * the node-postgres default (10). Every client owns a separate pool, so a
   * process should create ONE long-lived client and share it.
   */
  poolMax?: number;
}

export function createPrismaClient(
  databaseUrl = process.env.DATABASE_URL,
  options: PrismaClientOptions = {},
) {
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is not defined');
  }

  if (
    options.poolMax !== undefined &&
    (!Number.isSafeInteger(options.poolMax) || options.poolMax < 1)
  ) {
    throw new Error('poolMax must be a positive integer');
  }

  const adapter = new PrismaPg({
    connectionString: databaseUrl,
    ...(options.poolMax !== undefined ? { max: options.poolMax } : {}),
  });

  return new PrismaClient({
    adapter,
  });
}

export type DatabaseClient = ReturnType<typeof createPrismaClient>;
