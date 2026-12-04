import { Injectable } from '@nestjs/common';
import { z } from 'zod';

import { apiDatabase } from '../../infrastructure/database/api-database';

export const AUDIT_PAGE_SIZE = 50;

export const AUDIT_CATEGORIES = [
  'AUTHORIZATION',
  'ACCOUNT',
  'MODERATION',
  'SANCTION',
  'IP_PROTECTION',
  'CONTENT',
  'FORUM',
  'EDITORIAL',
  'SECURITY',
  'SYSTEM',
] as const;

export const auditQuerySchema = z
  .object({
    category: z.enum(AUDIT_CATEGORIES).optional(),
    actorUserId: z.uuid().optional(),
    targetUserId: z.uuid().optional(),
    cursor: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,200}$/u)
      .optional(),
  })
  .strict();

export type AuditQuery = z.infer<typeof auditQuerySchema>;

interface Cursor {
  occurredAt: string;
  id: string;
}

const encodeCursor = (cursor: Cursor) => Buffer.from(JSON.stringify(cursor)).toString('base64url');

function decodeCursor(value: string | undefined): Cursor | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString()) as Partial<Cursor>;
    if (
      typeof parsed.occurredAt === 'string' &&
      !Number.isNaN(Date.parse(parsed.occurredAt)) &&
      typeof parsed.id === 'string' &&
      z.uuid().safeParse(parsed.id).success
    ) {
      return { occurredAt: parsed.occurredAt, id: parsed.id };
    }
  } catch {
    // fall through
  }
  return null;
}

/**
 * Phase 25.244: read-only audit viewer, newest first, keyset pagination.
 * IP protection entries stay SUPERADMIN-only (same rule as IP blocks); free
 * text and metadata are never returned.
 */
@Injectable()
export class AdminAuditService {
  private readonly database = apiDatabase();

  async list(query: AuditQuery, options: { includeIpProtection: boolean }) {
    const cursor = decodeCursor(query.cursor);
    const categoryFilter = query.category
      ? query.category === 'IP_PROTECTION' && !options.includeIpProtection
        ? { in: [] as never[] }
        : { equals: query.category }
      : options.includeIpProtection
        ? undefined
        : { not: 'IP_PROTECTION' as const };

    const rows = await this.database.auditLog.findMany({
      where: {
        ...(categoryFilter ? { category: categoryFilter } : {}),
        ...(query.actorUserId ? { actorUserId: query.actorUserId } : {}),
        ...(query.targetUserId ? { targetUserId: query.targetUserId } : {}),
        ...(cursor
          ? {
              OR: [
                { occurredAt: { lt: new Date(cursor.occurredAt) } },
                { occurredAt: new Date(cursor.occurredAt), id: { lt: cursor.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      take: AUDIT_PAGE_SIZE + 1,
      select: {
        id: true,
        occurredAt: true,
        actorType: true,
        actorLabel: true,
        action: true,
        category: true,
        targetType: true,
        targetId: true,
        // Deliberately omit reason, metadata, request/correlation IDs and IP
        // links: audit payloads may hold network diagnostics or private notes
        // (same rule as the moderation history, Task 188).
        actorUser: { select: { id: true, nickname: true } },
        targetUser: { select: { id: true, nickname: true } },
      },
    });

    const items = rows.slice(0, AUDIT_PAGE_SIZE);
    const last = items.at(-1);
    return {
      items,
      pagination: {
        hasNextPage: rows.length > AUDIT_PAGE_SIZE,
        nextCursor:
          rows.length > AUDIT_PAGE_SIZE && last
            ? encodeCursor({ occurredAt: last.occurredAt.toISOString(), id: last.id })
            : null,
      },
    };
  }
}
