import { randomUUID } from 'node:crypto';

import { type DatabaseClient, type Prisma } from '@kurvenfunk/database';
import { ConflictException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import type {
  CreateForumReplyInput,
  CreateForumThreadInput,
  MoveForumThreadInput,
  MergeForumThreadInput,
} from '@kurvenfunk/validation';

import { CommentSpamProtectionService } from '../comments/comment-spam-protection.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  encodeForumCursor,
  parsePostPageCursor,
  parseThreadPageCursor,
  POST_PAGE_SIZE,
  THREAD_PAGE_SIZE,
  threadKeysetAfter,
} from './forum-pagination';
import { apiDatabase } from '../../infrastructure/database/api-database';

const MAX_REPLY_CONFLICT_RETRIES = 5;
/** Upper bound per reply; very large audiences need a queue-based fan-out. */
const MAX_REPLY_NOTIFICATION_RECIPIENTS = 500;

class RetryThreadReplyTransaction extends Error {}

function retryableThreadConflict(error: unknown): boolean {
  if (error instanceof RetryThreadReplyTransaction) return true;
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2034';
}

function missingThread(): NotFoundException {
  return new NotFoundException({
    code: 'THREAD_NOT_FOUND',
    message: 'Dieses Diskussionsthema ist nicht verfügbar.',
  });
}

const publicThreadSelect = {
  id: true,
  forumId: true,
  title: true,
  slug: true,
  status: true,
  pinnedAt: true,
  postCount: true,
  lastPostAt: true,
  createdAt: true,
  author: { select: { id: true, nickname: true } },
} satisfies Prisma.ThreadSelect;

function visibleForumWhere(slug: string): Prisma.ForumWhereInput {
  return {
    slug,
    active: true,
    category: { active: true },
    OR: [{ clubId: null }, { club: { is: { active: true } } }],
  };
}

function missingForum(): NotFoundException {
  return new NotFoundException({
    code: 'FORUM_NOT_FOUND',
    message: 'Dieses Forum ist nicht verfügbar.',
  });
}

function threadSlug(title: string): string {
  const readable = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 70)
    .replace(/-+$/gu, '');

  return (readable || 'thema') + '-' + randomUUID();
}

@Injectable()
export class ForumThreadsService {
  private readonly database: DatabaseClient = apiDatabase();

  private readonly logger = new Logger(ForumThreadsService.name);

  constructor(
    private readonly spamProtection: CommentSpamProtectionService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  /** Public, bounded keyset page. Ordering is deterministic even for timestamp ties. */
  async listPublicThreads(forumSlug: string, rawCursor?: unknown) {
    const forum = await this.database.forum.findFirst({
      where: visibleForumWhere(forumSlug),
      select: { id: true },
    });
    if (!forum) throw missingForum();
    const cursor = parseThreadPageCursor(rawCursor, forumSlug);

    const rows = await this.database.thread.findMany({
      where: {
        forumId: forum.id,
        status: { in: ['OPEN', 'LOCKED'] },
        mergedIntoThreadId: null,
        ...(cursor ? { AND: [threadKeysetAfter(cursor)] } : {}),
      },
      orderBy: [
        { pinnedAt: { sort: 'desc', nulls: 'last' } },
        { lastPostAt: { sort: 'desc', nulls: 'last' } },
        { createdAt: 'desc' },
        { id: 'asc' },
      ],
      take: THREAD_PAGE_SIZE + 1,
      select: publicThreadSelect,
    });

    const items = rows.slice(0, THREAD_PAGE_SIZE);
    const last = items.at(-1);
    const hasMore = rows.length > THREAD_PAGE_SIZE;

    return {
      items,
      hasMore,
      nextCursor:
        hasMore && last
          ? encodeForumCursor({
              version: 1,
              forumSlug,
              id: last.id,
              pinnedAt: last.pinnedAt?.toISOString() ?? null,
              lastPostAt: last.lastPostAt?.toISOString() ?? null,
              createdAt: last.createdAt.toISOString(),
            })
          : null,
    };
  }

  /** Public thread detail and bounded post page (deleted posts stay redacted). */
  async findPublicThread(forumSlug: string, threadSlug: string, rawCursor?: unknown) {
    const thread = await this.database.thread.findFirst({
      where: {
        slug: threadSlug,
        status: { in: ['OPEN', 'LOCKED'] },
        mergedIntoThreadId: null,
        forum: { is: visibleForumWhere(forumSlug) },
      },
      select: {
        ...publicThreadSelect,
        forum: {
          select: {
            name: true,
            slug: true,
            club: { select: { name: true, slug: true } },
          },
        },
      },
    });

    if (!thread) {
      throw new NotFoundException({
        code: 'THREAD_NOT_FOUND',
        message: 'Dieses Diskussionsthema ist nicht verfügbar.',
      });
    }

    const cursor = parsePostPageCursor(rawCursor, thread.id);
    const rows = await this.database.post.findMany({
      where: {
        threadId: thread.id,
        ...(cursor ? { sequenceNumber: { gt: cursor.sequenceNumber } } : {}),
      },
      orderBy: [{ sequenceNumber: 'asc' }, { id: 'asc' }],
      take: POST_PAGE_SIZE + 1,
      select: {
        id: true,
        parentPostId: true,
        sequenceNumber: true,
        content: true,
        createdAt: true,
        editedAt: true,
        deletedAt: true,
        author: { select: { id: true, nickname: true } },
      },
    });

    const page = rows.slice(0, POST_PAGE_SIZE);
    const lastPost = page.at(-1);
    const hasMorePosts = rows.length > POST_PAGE_SIZE;

    return {
      thread,
      posts: page.map((post) => ({
        id: post.id,
        parentPostId: post.parentPostId,
        sequenceNumber: post.sequenceNumber,
        createdAt: post.createdAt,
        editedAt: post.deletedAt ? null : post.editedAt,
        deleted: post.deletedAt !== null,
        // A deleted post must never leak its original text or author identity.
        content: post.deletedAt ? null : post.content,
        author: post.deletedAt ? null : post.author,
      })),
      hasMorePosts,
      nextPostCursor:
        hasMorePosts && lastPost
          ? encodeForumCursor({
              version: 1,
              threadId: thread.id,
              sequenceNumber: lastPost.sequenceNumber,
            })
          : null,
    };
  }

  /**
   * Moderation-only pin/unpin. A conditional UPDATE and audit INSERT share
   * one transaction, so repeated/concurrent same-state requests remain
   * idempotent and never duplicate moderator audit events.
   */
  async setThreadPinned(
    forumSlug: string,
    threadSlugValue: string,
    actorUserId: string,
    pinned: boolean,
  ) {
    return this.database.$transaction(async (tx) => {
      const where: Prisma.ThreadWhereInput = {
        slug: threadSlugValue,
        status: { in: ['OPEN', 'LOCKED'] },
        mergedIntoThreadId: null,
        forum: { is: visibleForumWhere(forumSlug) },
      };
      const before = await tx.thread.findFirst({
        where,
        select: { id: true, pinnedAt: true, pinnedByUserId: true },
      });
      if (!before) throw missingThread();
      if ((before.pinnedAt !== null) === pinned) {
        return { pinned, pinnedAt: before.pinnedAt };
      }

      const pinnedAt = pinned ? new Date() : null;
      const updated = await tx.thread.updateMany({
        where: {
          ...where,
          id: before.id,
          pinnedAt: pinned ? null : { not: null },
        },
        data: { pinnedAt, pinnedByUserId: pinned ? actorUserId : null },
      });

      // Another moderator may have committed an equivalent operation first.
      if (updated.count === 0) {
        const current = await tx.thread.findFirst({
          where: { ...where, id: before.id },
          select: { pinnedAt: true },
        });
        if (!current) throw missingThread();
        return { pinned: current.pinnedAt !== null, pinnedAt: current.pinnedAt };
      }

      await tx.auditLog.create({
        data: {
          actorType: 'USER',
          actorUserId,
          action: pinned ? 'THREAD_PINNED' : 'THREAD_UNPINNED',
          category: 'FORUM',
          targetType: 'THREAD',
          targetId: before.id,
          metadata: {
            forumSlug,
            threadSlug: threadSlugValue,
            before: {
              pinnedAt: before.pinnedAt?.toISOString() ?? null,
              pinnedByUserId: before.pinnedByUserId,
            },
            after: {
              pinnedAt: pinnedAt?.toISOString() ?? null,
              pinnedByUserId: pinned ? actorUserId : null,
            },
          },
        },
      });
      return { pinned, pinnedAt };
    });
  }

  /**
   * Moderator-only OPEN <-> LOCKED transition; atomic audit and conditional
   * update lock the same thread row that reply creation conditionally updates.
   * No state mutation or duplicate audit on an idempotent repeat.
   */
  async setThreadLocked(
    forumSlug: string,
    threadSlugValue: string,
    actorUserId: string,
    locked: boolean,
    reason?: string,
  ) {
    return this.database.$transaction(async (tx) => {
      const where: Prisma.ThreadWhereInput = {
        slug: threadSlugValue,
        status: { in: ['OPEN', 'LOCKED'] },
        mergedIntoThreadId: null,
        forum: { is: visibleForumWhere(forumSlug) },
      };
      const before = await tx.thread.findFirst({
        where,
        select: {
          id: true,
          status: true,
          lockedAt: true,
          lockedByUserId: true,
          lockReason: true,
        },
      });
      if (!before) throw missingThread();
      const status = locked ? 'LOCKED' : 'OPEN';
      if (before.status === status) {
        return { locked, status, lockedAt: before.lockedAt };
      }

      const lockedAt = locked ? new Date() : null;
      const updated = await tx.thread.updateMany({
        where: { ...where, id: before.id, status: locked ? 'OPEN' : 'LOCKED' },
        data: {
          status,
          lockedAt,
          lockedByUserId: locked ? actorUserId : null,
          lockReason: locked ? (reason ?? null) : null,
        },
      });
      if (updated.count === 0) {
        const current = await tx.thread.findFirst({
          where: { ...where, id: before.id },
          select: { status: true, lockedAt: true },
        });
        if (!current) throw missingThread();
        return {
          locked: current.status === 'LOCKED',
          status: current.status,
          lockedAt: current.lockedAt,
        };
      }

      await tx.auditLog.create({
        data: {
          actorType: 'USER',
          actorUserId,
          action: locked ? 'THREAD_LOCKED' : 'THREAD_UNLOCKED',
          category: 'FORUM',
          targetType: 'THREAD',
          targetId: before.id,
          reason: locked ? (reason ?? null) : null,
          metadata: {
            forumSlug,
            threadSlug: threadSlugValue,
            before: {
              status: before.status,
              lockedAt: before.lockedAt?.toISOString() ?? null,
              lockedByUserId: before.lockedByUserId,
              lockReason: before.lockReason,
            },
            after: {
              status,
              lockedAt: lockedAt?.toISOString() ?? null,
              lockedByUserId: locked ? actorUserId : null,
              lockReason: locked ? (reason ?? null) : null,
            },
          },
        },
      });
      return { locked, status, lockedAt };
    });
  }

  /**
   * Relocate a visible topic without rewriting thread identity or its posts,
   * subscriptions and personal read states. A conditional source-forum update
   * and audit are committed atomically; the destination's pin is not inherited.
   * The old scoped URL intentionally becomes 404 after a successful move.
   */
  async moveThread(
    sourceForumSlug: string,
    threadSlugValue: string,
    actorUserId: string,
    input: MoveForumThreadInput,
  ) {
    try {
      return await this.database.$transaction(async (tx) => {
        const sourceWhere: Prisma.ThreadWhereInput = {
          slug: threadSlugValue,
          status: { in: ['OPEN', 'LOCKED'] },
          mergedIntoThreadId: null,
          forum: { is: visibleForumWhere(sourceForumSlug) },
        };
        const source = await tx.thread.findFirst({
          where: sourceWhere,
          select: {
            id: true,
            forumId: true,
            status: true,
            pinnedAt: true,
            pinnedByUserId: true,
          },
        });
        if (!source) throw missingThread();

        const target = await tx.forum.findFirst({
          where: {
            id: input.targetForumId,
            active: true,
            category: { active: true },
            OR: [{ clubId: null }, { club: { is: { active: true } } }],
          },
          select: {
            id: true,
            slug: true,
            club: { select: { slug: true } },
          },
        });
        if (!target) {
          throw new NotFoundException({
            code: 'TARGET_FORUM_NOT_FOUND',
            message: 'Das Zielforum ist nicht verfügbar.',
          });
        }
        const forum = { id: target.id, slug: target.slug, club: target.club };
        if (source.forumId === target.id) {
          return { moved: false, threadId: source.id, threadSlug: threadSlugValue, forum };
        }

        const changed = await tx.thread.updateMany({
          where: {
            ...sourceWhere,
            id: source.id,
            forumId: source.forumId,
          },
          data: {
            forumId: target.id,
            pinnedAt: null,
            pinnedByUserId: null,
          },
        });
        if (changed.count !== 1) throw missingThread();

        await tx.auditLog.create({
          data: {
            actorType: 'USER',
            actorUserId,
            action: 'THREAD_MOVED',
            category: 'FORUM',
            targetType: 'THREAD',
            targetId: source.id,
            reason: input.reason ?? null,
            metadata: {
              threadSlug: threadSlugValue,
              sourceForumId: source.forumId,
              sourceForumSlug,
              targetForumId: target.id,
              targetForumSlug: target.slug,
              before: {
                status: source.status,
                forumId: source.forumId,
                pinnedAt: source.pinnedAt?.toISOString() ?? null,
                pinnedByUserId: source.pinnedByUserId,
              },
              after: {
                status: source.status,
                forumId: target.id,
                pinnedAt: null,
                pinnedByUserId: null,
              },
            },
          },
        });
        return { moved: true, threadId: source.id, threadSlug: threadSlugValue, forum };
      });
    } catch (error) {
      const candidate: unknown = error;
      if (
        typeof candidate === 'object' &&
        candidate !== null &&
        'code' in candidate &&
        candidate.code === 'P2002'
      ) {
        throw new ConflictException({
          code: 'THREAD_SLUG_CONFLICT',
          message: 'Im Zielforum existiert bereits ein Thema mit diesem Slug.',
        });
      }
      throw error;
    }
  }

  /**
   * A public, privacy-safe canonical location exists only while both source
   * and destination forums are visible. Archived or unknown threads remain 404.
   */
  async findPublicMergeTarget(forumSlug: string, threadSlugValue: string) {
    const source = await this.database.thread.findFirst({
      where: {
        slug: threadSlugValue,
        status: 'MERGED',
        mergedIntoThreadId: { not: null },
        forum: { is: visibleForumWhere(forumSlug) },
      },
      select: { mergedIntoThreadId: true },
    });
    if (!source?.mergedIntoThreadId) throw missingThread();

    const canonical = await this.database.thread.findFirst({
      where: {
        id: source.mergedIntoThreadId,
        status: { in: ['OPEN', 'LOCKED'] },
        mergedIntoThreadId: null,
        forum: {
          is: {
            active: true,
            category: { active: true },
            OR: [{ clubId: null }, { club: { is: { active: true } } }],
          },
        },
      },
      select: {
        id: true,
        slug: true,
        forum: {
          select: {
            slug: true,
            club: { select: { slug: true } },
          },
        },
      },
    });
    if (!canonical) throw missingThread();

    return {
      threadId: canonical.id,
      threadSlug: canonical.slug,
      forumSlug: canonical.forum.slug,
      clubSlug: canonical.forum.club?.slug ?? null,
    };
  }

  /**
   * Merge inside one visible forum. Lock both thread rows in deterministic ID
   * order before re-reading them, so concurrent replies and competing merges
   * cannot interleave with sequence renumbering or metadata changes.
   *
   * Post IDs, author/parent links, reactions and moderation reports are kept.
   * Existing target read states never advance automatically: otherwise
   * appended source posts would incorrectly appear already read.
   */
  async mergeThread(
    forumSlug: string,
    sourceSlug: string,
    actorUserId: string,
    input: MergeForumThreadInput,
  ) {
    return this.database.$transaction(async (tx) => {
      const sourceHint = await tx.thread.findFirst({
        where: {
          slug: sourceSlug,
          status: { in: ['OPEN', 'LOCKED', 'MERGED'] },
          forum: { is: visibleForumWhere(forumSlug) },
        },
        select: { id: true },
      });
      if (!sourceHint) throw missingThread();
      if (sourceHint.id === input.targetThreadId) {
        throw new ConflictException({
          code: 'THREAD_MERGE_SAME_THREAD',
          message: 'Ein Thema kann nicht mit sich selbst zusammengeführt werden.',
        });
      }

      const ids = [sourceHint.id, input.targetThreadId].sort();
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "Thread"
        WHERE "id" IN (CAST(${ids[0]} AS UUID), CAST(${ids[1]} AS UUID))
        ORDER BY "id"
        FOR UPDATE
      `;
      if (locked.length !== 2) throw missingThread();

      const source = await tx.thread.findFirst({
        where: {
          id: sourceHint.id,
          forum: { is: visibleForumWhere(forumSlug) },
        },
        select: {
          id: true,
          forumId: true,
          status: true,
          mergedIntoThreadId: true,
          pinnedAt: true,
          pinnedByUserId: true,
          lockedAt: true,
          lockedByUserId: true,
          lockReason: true,
          postCount: true,
          lastPostId: true,
          lastPostAt: true,
          lastPostSequenceNumber: true,
        },
      });
      if (!source) throw missingThread();

      const destination = await tx.thread.findFirst({
        where: {
          id: input.targetThreadId,
          forumId: source.forumId,
          status: { in: ['OPEN', 'LOCKED'] },
          mergedIntoThreadId: null,
          forum: { is: visibleForumWhere(forumSlug) },
        },
        select: {
          id: true,
          slug: true,
          status: true,
          postCount: true,
          lastPostAt: true,
          lastPostId: true,
          lastPostSequenceNumber: true,
        },
      });
      if (!destination) throw missingThread();

      const canonical = {
        id: destination.id,
        slug: destination.slug,
        forumSlug,
      };
      if (source.status === 'MERGED') {
        if (source.mergedIntoThreadId !== destination.id) throw missingThread();
        return { merged: false, sourceThreadId: source.id, target: canonical, movedPostCount: 0 };
      }
      if (source.status !== 'OPEN' && source.status !== 'LOCKED') throw missingThread();
      const lastSourcePost = await tx.post.findFirst({
        where: { threadId: source.id },
        orderBy: [{ sequenceNumber: 'desc' }, { id: 'desc' }],
        select: { id: true, sequenceNumber: true },
      });
      const sourceSequenceLength = lastSourcePost?.sequenceNumber ?? 0;
      const movedPostCount = await tx.post.count({ where: { threadId: source.id } });
      const sourceSubscribers = await tx.threadSubscription.findMany({
        where: { threadId: source.id },
        select: { userId: true },
      });

      // Release the source's last-post reference before changing post ownership.
      await tx.thread.update({
        where: { id: source.id },
        data: {
          status: 'MERGED',
          mergedIntoThreadId: destination.id,
          pinnedAt: null,
          pinnedByUserId: null,
          lockedAt: null,
          lockedByUserId: null,
          lockReason: null,
          postCount: 0,
          lastPostId: null,
          lastPostAt: null,
          lastPostSequenceNumber: 0,
        },
      });

      // The target's row is locked, so its last sequence is stable. This
      // preserves unique (threadId, sequenceNumber) without changing post IDs.
      if (movedPostCount > 0) {
        await tx.$executeRaw`
          UPDATE "Post"
          SET "threadId" = CAST(${destination.id} AS UUID),
              "sequenceNumber" = "sequenceNumber" + ${destination.lastPostSequenceNumber},
              "updatedAt" = NOW()
          WHERE "threadId" = CAST(${source.id} AS UUID)
        `;
      }

      await tx.thread.update({
        where: { id: destination.id },
        data: {
          postCount: { increment: movedPostCount },
          lastPostSequenceNumber: { increment: sourceSequenceLength },
          ...(lastSourcePost ? { lastPostId: lastSourcePost.id, lastPostAt: new Date() } : {}),
        },
      });

      // Make existing merged children point directly at the final canonical
      // thread. Neither post IDs nor historical audit records are rewritten.
      await tx.thread.updateMany({
        where: { mergedIntoThreadId: source.id },
        data: { mergedIntoThreadId: destination.id },
      });

      if (sourceSubscribers.length > 0) {
        await tx.threadSubscription.createMany({
          data: sourceSubscribers.map(({ userId }) => ({
            userId,
            threadId: destination.id,
          })),
          skipDuplicates: true,
        });
        await tx.threadSubscription.deleteMany({ where: { threadId: source.id } });
      }

      // Source read states remain private historical records. In particular
      // they are NOT copied to the target, which could mark unread target
      // posts as read. Existing target read states stay unchanged.
      await tx.auditLog.create({
        data: {
          actorType: 'USER',
          actorUserId,
          action: 'THREAD_MERGED',
          category: 'FORUM',
          targetType: 'THREAD',
          targetId: source.id,
          reason: input.reason ?? null,
          metadata: {
            sourceThreadId: source.id,
            sourceSlug,
            targetThreadId: destination.id,
            targetSlug: destination.slug,
            forumSlug,
            movedPostCount,
            transferredSubscriptions: sourceSubscribers.length,
            before: {
              status: source.status,
              mergedIntoThreadId: source.mergedIntoThreadId,
              postCount: source.postCount,
              lastPostSequenceNumber: source.lastPostSequenceNumber,
              pinnedAt: source.pinnedAt?.toISOString() ?? null,
              pinnedByUserId: source.pinnedByUserId,
              lockedAt: source.lockedAt?.toISOString() ?? null,
              lockedByUserId: source.lockedByUserId,
              lockReason: source.lockReason,
              targetPostCount: destination.postCount,
              targetLastPostAt: destination.lastPostAt?.toISOString() ?? null,
              targetLastPostId: destination.lastPostId,
              targetLastPostSequenceNumber: destination.lastPostSequenceNumber,
            },
            after: {
              status: 'MERGED',
              mergedIntoThreadId: destination.id,
              postCount: 0,
              targetPostCount: destination.postCount + movedPostCount,
              targetLastPostSequenceNumber:
                destination.lastPostSequenceNumber + sourceSequenceLength,
            },
          },
        },
      });
      return { merged: true, sourceThreadId: source.id, target: canonical, movedPostCount };
    });
  }

  /** Resolve only a public OPEN/LOCKED, non-merged thread; never reveal hidden IDs. */
  private async visibleSubscriptionThreadId(forumSlug: string, threadSlugValue: string) {
    const thread = await this.database.thread.findFirst({
      where: {
        slug: threadSlugValue,
        status: { in: ['OPEN', 'LOCKED'] },
        mergedIntoThreadId: null,
        forum: { is: visibleForumWhere(forumSlug) },
      },
      select: { id: true },
    });
    if (!thread) throw missingThread();
    return thread.id;
  }

  /** Personal state is never included in the public thread detail response. */
  async getThreadSubscription(forumSlug: string, threadSlugValue: string, userId: string) {
    const threadId = await this.visibleSubscriptionThreadId(forumSlug, threadSlugValue);
    const subscription = await this.database.threadSubscription.findUnique({
      where: { userId_threadId: { userId, threadId } },
      select: { id: true },
    });
    return { subscribed: subscription !== null };
  }

  /** Database uniqueness + ON CONFLICT DO NOTHING make concurrent PUT requests idempotent. */
  async subscribeToThread(forumSlug: string, threadSlugValue: string, userId: string) {
    const threadId = await this.visibleSubscriptionThreadId(forumSlug, threadSlugValue);
    await this.database.threadSubscription.createMany({
      data: [{ userId, threadId }],
      skipDuplicates: true,
    });
    return { subscribed: true };
  }

  /** A second DELETE is a success and never affects another user's subscription. */
  async unsubscribeFromThread(forumSlug: string, threadSlugValue: string, userId: string) {
    const threadId = await this.visibleSubscriptionThreadId(forumSlug, threadSlugValue);
    await this.database.threadSubscription.deleteMany({ where: { userId, threadId } });
    return { subscribed: false };
  }

  /** Private status only: never expose users' reading habits in public responses. */
  async getThreadUnreadStatus(forumSlug: string, threadSlugValue: string, userId: string) {
    const threadId = await this.visibleSubscriptionThreadId(forumSlug, threadSlugValue);
    const [thread, state] = await Promise.all([
      this.database.thread.findUniqueOrThrow({
        where: { id: threadId },
        select: { lastPostSequenceNumber: true },
      }),
      this.database.threadReadState.findUnique({
        where: { userId_threadId: { userId, threadId } },
        select: { lastReadSequenceNumber: true, lastReadPostId: true },
      }),
    ]);
    const lastReadSequenceNumber = state?.lastReadSequenceNumber ?? 0;
    return {
      unread: thread.lastPostSequenceNumber > lastReadSequenceNumber,
      lastReadSequenceNumber,
      lastReadPostId: state?.lastReadPostId ?? null,
      latestSequenceNumber: thread.lastPostSequenceNumber,
    };
  }

  /**
   * Explicitly mark the currently known thread as read. Atomic GREATEST prevents
   * older concurrent requests from moving a user's read state backwards.
   * Precise per-post read position is reserved for phase 22.217.
   */
  async markThreadRead(forumSlug: string, threadSlugValue: string, userId: string) {
    const threadId = await this.visibleSubscriptionThreadId(forumSlug, threadSlugValue);
    const thread = await this.database.thread.findUniqueOrThrow({
      where: { id: threadId },
      select: { lastPostSequenceNumber: true },
    });
    const latestSequenceNumber = thread.lastPostSequenceNumber;
    const rows = await this.database.$queryRaw<{ lastReadSequenceNumber: number }[]>`
      INSERT INTO "ThreadReadState"
        ("id", "userId", "threadId", "lastReadSequenceNumber", "lastReadAt", "createdAt", "updatedAt")
      VALUES (
        CAST(${randomUUID()} AS UUID), CAST(${userId} AS UUID), CAST(${threadId} AS UUID),
        ${latestSequenceNumber}, NOW(), NOW(), NOW()
      )
      ON CONFLICT ("userId", "threadId") DO UPDATE SET
        "lastReadSequenceNumber" = GREATEST(
          "ThreadReadState"."lastReadSequenceNumber",
          EXCLUDED."lastReadSequenceNumber"
        ),
        "lastReadAt" = NOW(),
        "updatedAt" = NOW()
      RETURNING "lastReadSequenceNumber"
    `;
    const lastReadSequenceNumber = rows[0].lastReadSequenceNumber;
    return {
      unread: latestSequenceNumber > lastReadSequenceNumber,
      lastReadSequenceNumber,
      latestSequenceNumber,
    };
  }

  /** Atomically set a precise post position without allowing backwards movement. */
  async setThreadReadPosition(
    forumSlug: string,
    threadSlugValue: string,
    userId: string,
    postId: string,
  ) {
    const threadId = await this.visibleSubscriptionThreadId(forumSlug, threadSlugValue);
    const post = await this.database.post.findFirst({
      where: { id: postId, threadId, deletedAt: null },
      select: { sequenceNumber: true },
    });
    if (!post) throw missingThread();

    const rows = await this.database.$queryRaw<
      { lastReadSequenceNumber: number; lastReadPostId: string | null }[]
    >`
      INSERT INTO "ThreadReadState"
        ("id", "userId", "threadId", "lastReadPostId", "lastReadSequenceNumber",
         "lastReadAt", "createdAt", "updatedAt")
      VALUES (
        CAST(${randomUUID()} AS UUID), CAST(${userId} AS UUID),
        CAST(${threadId} AS UUID), CAST(${postId} AS UUID),
        ${post.sequenceNumber}, NOW(), NOW(), NOW()
      )
      ON CONFLICT ("userId", "threadId") DO UPDATE SET
        "lastReadPostId" = CASE
          WHEN EXCLUDED."lastReadSequenceNumber" >= "ThreadReadState"."lastReadSequenceNumber"
          THEN EXCLUDED."lastReadPostId"
          ELSE "ThreadReadState"."lastReadPostId"
        END,
        "lastReadSequenceNumber" = GREATEST(
          "ThreadReadState"."lastReadSequenceNumber",
          EXCLUDED."lastReadSequenceNumber"
        ),
        "lastReadAt" = NOW(),
        "updatedAt" = NOW()
      RETURNING "lastReadSequenceNumber", "lastReadPostId"
    `;

    const latest = await this.database.thread.findUniqueOrThrow({
      where: { id: threadId },
      select: { lastPostSequenceNumber: true },
    });
    const lastReadSequenceNumber = rows[0].lastReadSequenceNumber;
    return {
      unread: latest.lastPostSequenceNumber > lastReadSequenceNumber,
      lastReadSequenceNumber,
      lastReadPostId: rows[0].lastReadPostId,
      latestSequenceNumber: latest.lastPostSequenceNumber,
    };
  }

  /**
   * Atomically claim the next sequence number before inserting a post.
   * The conditional increment holds a row lock until the post and
   * lastPost metadata have committed, preventing concurrent duplicates.
   */
  async replyToThread(
    forumSlug: string,
    threadSlugValue: string,
    authorId: string,
    input: CreateForumReplyInput,
  ) {
    const reservation = await this.spamProtection.reserve(authorId, input.body);

    try {
      for (let attempt = 0; attempt < MAX_REPLY_CONFLICT_RETRIES; attempt++) {
        try {
          const post = await this.database.$transaction(async (tx) => {
            const thread = await tx.thread.findFirst({
              where: {
                slug: threadSlugValue,
                status: { in: ['OPEN', 'LOCKED'] },
                mergedIntoThreadId: null,
                forum: { is: visibleForumWhere(forumSlug) },
              },
              select: { id: true, status: true, lastPostSequenceNumber: true },
            });
            if (!thread) throw missingThread();
            if (thread.status !== 'OPEN') {
              throw new ConflictException({
                code: 'THREAD_LOCKED',
                message: 'Dieses Thema ist für Antworten geschlossen.',
              });
            }

            if (input.parentPostId) {
              const parent = await tx.post.findFirst({
                where: {
                  id: input.parentPostId,
                  threadId: thread.id,
                  deletedAt: null,
                },
                select: { id: true },
              });
              if (!parent) {
                throw new ConflictException({
                  code: 'PARENT_POST_UNAVAILABLE',
                  message: 'Der referenzierte Beitrag ist nicht verfügbar.',
                });
              }
            }

            const claimed = await tx.thread.updateMany({
              where: {
                id: thread.id,
                status: 'OPEN',
                mergedIntoThreadId: null,
                lastPostSequenceNumber: thread.lastPostSequenceNumber,
                forum: { is: visibleForumWhere(forumSlug) },
              },
              data: {
                lastPostSequenceNumber: { increment: 1 },
                postCount: { increment: 1 },
              },
            });
            if (claimed.count !== 1) throw new RetryThreadReplyTransaction();

            const post = await tx.post.create({
              data: {
                threadId: thread.id,
                authorId,
                parentPostId: input.parentPostId ?? null,
                sequenceNumber: thread.lastPostSequenceNumber + 1,
                content: input.body,
              },
              select: {
                id: true,
                threadId: true,
                parentPostId: true,
                sequenceNumber: true,
                content: true,
                createdAt: true,
                author: { select: { id: true, nickname: true } },
              },
            });

            await tx.thread.update({
              where: { id: thread.id },
              data: {
                lastPostId: post.id,
                lastPostAt: post.createdAt,
              },
            });

            return post;
          });
          await this.notifyThreadSubscribers(post.threadId, post.id, authorId);
          return post;
        } catch (error) {
          if (retryableThreadConflict(error)) continue;
          throw error;
        }
      }

      throw new ConflictException({
        code: 'THREAD_REPLY_CONFLICT',
        message: 'Die Diskussion wurde gleichzeitig aktualisiert. Bitte erneut versuchen.',
      });
    } catch (error) {
      try {
        await this.spamProtection.release(reservation);
      } catch {
        // Keep the original transaction or authorization error.
      }
      throw error;
    }
  }

  /** Thread and opening post are committed together or not at all. */
  async createThread(forumSlug: string, authorId: string, input: CreateForumThreadInput) {
    const reservation = await this.spamProtection.reserve(authorId, input.body);

    try {
      return await this.database.$transaction(async (tx) => {
        const forum = await tx.forum.findFirst({
          where: visibleForumWhere(forumSlug),
          select: { id: true, threadCreationEnabled: true },
        });
        if (!forum) throw missingForum();
        if (!forum.threadCreationEnabled) {
          throw new ConflictException({
            code: 'THREAD_CREATION_DISABLED',
            message: 'In diesem Forum können keine Themen eröffnet werden.',
          });
        }

        const thread = await tx.thread.create({
          data: {
            forumId: forum.id,
            authorId,
            title: input.title,
            slug: threadSlug(input.title),
          },
          select: { id: true },
        });

        const firstPost = await tx.post.create({
          data: {
            threadId: thread.id,
            authorId,
            content: input.body,
            sequenceNumber: 1,
          },
          select: { id: true, createdAt: true },
        });

        return tx.thread.update({
          where: { id: thread.id },
          data: {
            postCount: 1,
            lastPostId: firstPost.id,
            lastPostAt: firstPost.createdAt,
            lastPostSequenceNumber: 1,
          },
          select: publicThreadSelect,
        });
      });
    } catch (error) {
      try {
        await this.spamProtection.release(reservation);
      } catch {
        // Preserve the original database or permission error.
      }
      throw error;
    }
  }

  /**
   * THREAD_REPLY to every subscriber except the author, after the reply has
   * committed. Best effort: a notification problem never fails or retries
   * the reply itself; persist() is idempotent per post and recipient and
   * honours each recipient's preferences.
   */
  private async notifyThreadSubscribers(threadId: string, postId: string, authorId: string) {
    if (!this.notifications) return;
    try {
      const thread = await this.database.thread.findUnique({
        where: { id: threadId },
        select: {
          slug: true,
          forum: {
            select: { club: { select: { slug: true } }, category: { select: { slug: true } } },
          },
        },
      });
      if (!thread) return;
      const url = thread.forum.club
        ? `/forum/verein/${encodeURIComponent(thread.forum.club.slug)}/thema/${encodeURIComponent(thread.slug)}`
        : `/forum/kategorie/${encodeURIComponent(thread.forum.category.slug)}`;
      const subscribers = await this.database.threadSubscription.findMany({
        where: { threadId, userId: { not: authorId }, user: { status: { not: 'BANNED' } } },
        select: { userId: true },
        orderBy: { createdAt: 'asc' },
        take: MAX_REPLY_NOTIFICATION_RECIPIENTS,
      });
      for (const { userId } of subscribers) {
        try {
          await this.notifications.persist({
            userId,
            type: 'THREAD_REPLY',
            eventKey: 'thread-reply:' + postId,
            sourceType: 'POST',
            sourceId: postId,
            actorUserId: authorId,
            url,
          });
        } catch {
          this.logger.warn('Thread reply notification could not be stored');
        }
      }
    } catch {
      this.logger.warn('Thread reply notifications skipped');
    }
  }
}
