import { createPrismaClient, type DatabaseClient } from '@kurvenfunk/database';

/** Matches node-postgres' default; keep API + worker well below max_connections. */
export const DEFAULT_API_DATABASE_POOL_MAX = 10;

/**
 * Held on globalThis under a registered symbol so the Jest unit setup can
 * drop it between tests without importing the (ESM-only) database package.
 */
export const API_DATABASE_SLOT = Symbol.for('kurvenfunk.api-database');

type DatabaseSlot = { [API_DATABASE_SLOT]?: DatabaseClient };
const slot = globalThis as DatabaseSlot;

export function apiDatabasePoolMax(raw = process.env.DATABASE_POOL_MAX): number {
  if (raw === undefined || raw === '') return DEFAULT_API_DATABASE_POOL_MAX;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1 || value > 100) {
    throw new Error('DATABASE_POOL_MAX must be an integer between 1 and 100');
  }
  return value;
}

/**
 * The one Prisma client (and PostgreSQL pool) of this API process.
 *
 * Previously every service called createPrismaClient() itself, so the API
 * opened up to 37 independent pools (~370 connections at the pg default of
 * 10) against a server limited to max_connections=100. Services must use
 * this accessor and must NOT disconnect it; ApiDatabaseLifecycle owns that.
 */
export function apiDatabase(): DatabaseClient {
  slot[API_DATABASE_SLOT] ??= createPrismaClient(process.env.DATABASE_URL, {
    poolMax: apiDatabasePoolMax(),
  });
  return slot[API_DATABASE_SLOT];
}

/** Closes the shared pool once; a later apiDatabase() call opens a new one. */
export async function disconnectApiDatabase(): Promise<void> {
  const client = slot[API_DATABASE_SLOT];
  delete slot[API_DATABASE_SLOT];
  await client?.$disconnect();
}
