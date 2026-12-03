import { type DatabaseClient } from '@kurvenfunk/database';
import { Injectable, NotFoundException } from '@nestjs/common';

import {
  encodeNotificationCursor,
  parseNotificationCursor,
  parseNotificationFilter,
  parseNotificationLimit,
} from './notification-inbox-pagination';
import { apiDatabase } from '../../infrastructure/database/api-database';

@Injectable()
export class NotificationInboxService {
  private readonly database: DatabaseClient = apiDatabase();

  async listForUser(
    userId: string,
    input: { cursor?: unknown; limit?: unknown; filter?: unknown },
  ) {
    const filter = parseNotificationFilter(input.filter);
    const limit = parseNotificationLimit(input.limit);
    const cursor = parseNotificationCursor(input.cursor, filter);
    const now = new Date();

    const items = await this.database.notification.findMany({
      where: {
        userId,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        ...(filter === 'unread' ? { readAt: null } : {}),
        ...(cursor
          ? {
              AND: [
                {
                  OR: [
                    { createdAt: { lt: cursor.createdAt } },
                    { createdAt: cursor.createdAt, id: { lt: cursor.id } },
                  ],
                },
              ],
            }
          : {}),
      },
      // Explicit projection keeps moderation metadata, actor identity, source,
      // dedupe keys and the outbox hidden from public-facing API responses.
      select: {
        id: true,
        type: true,
        title: true,
        body: true,
        url: true,
        createdAt: true,
        readAt: true,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });

    const hasNextPage = items.length > limit;
    const visible = items.slice(0, limit);
    const last = visible.at(-1);
    return {
      items: visible,
      pagination: {
        hasNextPage,
        nextCursor:
          hasNextPage && last
            ? encodeNotificationCursor({ id: last.id, createdAt: last.createdAt, filter })
            : null,
      },
    };
  }

  async countUnreadForUser(userId: string): Promise<{ count: number }> {
    const now = new Date();
    const count = await this.database.notification.count({
      where: {
        userId,
        readAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
    });
    return { count };
  }

  /**
   * Recipient-bound, idempotent read state. A conditional UPDATE scoped to
   * the authenticated owner is atomic; repeated or concurrent calls never
   * move an existing readAt and never touch another account. Expired or
   * foreign notifications are indistinguishable from unknown IDs (404).
   */
  async setReadState(userId: string, id: string, read: boolean, now: Date = new Date()) {
    const visible = { id, userId, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] };
    await this.database.notification.updateMany({
      where: { ...visible, readAt: read ? null : { not: null } },
      data: { readAt: read ? now : null },
    });
    const row = await this.database.notification.findFirst({
      where: visible,
      select: { id: true, readAt: true },
    });
    if (!row) {
      throw new NotFoundException({
        code: 'NOTIFICATION_NOT_FOUND',
        message: 'Benachrichtigung nicht gefunden.',
      });
    }
    return row;
  }

  /**
   * Marks the owner's unread, unexpired notifications as read. Only rows
   * created at or before `before` (the moment the list was shown) are
   * affected, so a notification arriving meanwhile stays unread.
   */
  async markAllRead(userId: string, before: Date | undefined, now: Date = new Date()) {
    const cutoff = before && before.getTime() < now.getTime() ? before : now;
    const result = await this.database.notification.updateMany({
      where: {
        userId,
        readAt: null,
        createdAt: { lte: cutoff },
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      data: { readAt: now },
    });
    return { updated: result.count };
  }
}
