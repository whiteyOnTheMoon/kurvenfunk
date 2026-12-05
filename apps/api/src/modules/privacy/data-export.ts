import type { DatabaseClient } from '@kurvenfunk/database';

/** Bump when the export layout changes in a way readers must notice. */
export const DATA_EXPORT_FORMAT_VERSION = 1;

/** Upper bound per collection, keeps one export bounded in memory and time. */
export const DATA_EXPORT_MAX_ROWS = 10_000;

export interface DataExportCollection<T> {
  items: T[];
  truncated: boolean;
}

function collection<T>(rows: T[]): DataExportCollection<T> {
  return rows.length > DATA_EXPORT_MAX_ROWS
    ? { items: rows.slice(0, DATA_EXPORT_MAX_ROWS), truncated: true }
    : { items: rows, truncated: false };
}

const take = DATA_EXPORT_MAX_ROWS + 1;
const oldestFirst = { createdAt: 'asc' } as const;

/**
 * Art. 15/20 DSGVO: everything Kurvenfunk stores about one account.
 *
 * Deliberately left out: internal moderator notes, the identity of the
 * moderators and of users who reported this account, IP data, and the
 * security audit log. Those protect third parties or the platform and are
 * documented in docs/security/data-protection.md.
 */
export async function collectUserData(
  database: DatabaseClient,
  userId: string,
  email: string | null,
  now: Date,
) {
  const user = await database.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      id: true,
      nickname: true,
      status: true,
      fanPreference: true,
      onboardingCompleted: true,
      createdAt: true,
      updatedAt: true,
      favoriteClub: { select: { id: true, name: true } },
      profile: {
        select: {
          displayName: true,
          bio: true,
          avatarMediaId: true,
          createdAt: true,
          updatedAt: true,
        },
      },
      roleAssignments: {
        select: { role: true, grantedAt: true, expiresAt: true },
        orderBy: { grantedAt: 'asc' },
      },
    },
  });

  const [
    comments,
    reactions,
    threads,
    posts,
    articles,
    subscriptions,
    readStates,
    reports,
    cards,
    sanctions,
    appeals,
    notifications,
    notificationPreferences,
  ] = await Promise.all([
    database.comment.findMany({
      where: { authorId: userId },
      select: {
        id: true,
        articleId: true,
        parentId: true,
        body: true,
        status: true,
        editedAt: true,
        deletedAt: true,
        createdAt: true,
      },
      orderBy: oldestFirst,
      take,
    }),
    database.reaction.findMany({
      where: { userId },
      select: { type: true, commentId: true, postId: true, createdAt: true },
      orderBy: oldestFirst,
      take,
    }),
    database.thread.findMany({
      where: { authorId: userId },
      select: { id: true, forumId: true, title: true, status: true, createdAt: true },
      orderBy: oldestFirst,
      take,
    }),
    database.post.findMany({
      where: { authorId: userId },
      select: {
        id: true,
        threadId: true,
        parentPostId: true,
        content: true,
        editedAt: true,
        deletedAt: true,
        createdAt: true,
      },
      orderBy: oldestFirst,
      take,
    }),
    database.article.findMany({
      where: { authorId: userId },
      select: { id: true, title: true, status: true, publishedAt: true, createdAt: true },
      orderBy: oldestFirst,
      take,
    }),
    database.threadSubscription.findMany({
      where: { userId },
      select: { threadId: true, createdAt: true },
      orderBy: oldestFirst,
      take,
    }),
    database.threadReadState.findMany({
      where: { userId },
      select: { threadId: true, lastReadSequenceNumber: true, lastReadAt: true },
      orderBy: oldestFirst,
      take,
    }),
    database.moderationReport.findMany({
      where: { reporterId: userId },
      select: {
        id: true,
        targetType: true,
        commentId: true,
        postId: true,
        reportedUserId: true,
        reason: true,
        details: true,
        status: true,
        resolution: true,
        resolvedAt: true,
        createdAt: true,
      },
      orderBy: oldestFirst,
      take,
    }),
    database.moderationCard.findMany({
      where: { userId },
      select: {
        id: true,
        type: true,
        status: true,
        reasonCode: true,
        userMessage: true,
        issuedAt: true,
        expiresAt: true,
        revokedAt: true,
      },
      orderBy: oldestFirst,
      take,
    }),
    database.sanction.findMany({
      where: { userId },
      select: {
        id: true,
        type: true,
        status: true,
        reasonCode: true,
        userMessage: true,
        startsAt: true,
        expiresAt: true,
        revokedAt: true,
      },
      orderBy: oldestFirst,
      take,
    }),
    database.appeal.findMany({
      where: { userId },
      select: {
        id: true,
        moderationCardId: true,
        sanctionId: true,
        reason: true,
        status: true,
        decisionNote: true,
        resolvedAt: true,
        createdAt: true,
      },
      orderBy: oldestFirst,
      take,
    }),
    database.notification.findMany({
      where: { userId },
      select: { type: true, title: true, body: true, url: true, readAt: true, createdAt: true },
      orderBy: oldestFirst,
      take,
    }),
    database.notificationPreference.findMany({
      where: { userId },
      select: { type: true, inAppEnabled: true, emailEnabled: true, updatedAt: true },
      orderBy: { type: 'asc' },
    }),
  ]);

  return {
    format: 'kurvenfunk-data-export',
    version: DATA_EXPORT_FORMAT_VERSION,
    generatedAt: now.toISOString(),
    account: {
      id: user.id,
      email,
      nickname: user.nickname,
      status: user.status,
      fanPreference: user.fanPreference,
      favoriteClub: user.favoriteClub,
      onboardingCompleted: user.onboardingCompleted,
      roles: user.roleAssignments,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    },
    profile: user.profile,
    notificationPreferences,
    content: {
      comments: collection(comments),
      forumThreads: collection(threads),
      forumPosts: collection(posts),
      articles: collection(articles),
      reactions: collection(reactions),
    },
    forumSubscriptions: collection(subscriptions),
    forumReadStates: collection(readStates),
    notifications: collection(notifications),
    moderation: {
      reportsFiled: collection(reports),
      cardsReceived: collection(cards),
      sanctionsReceived: collection(sanctions),
      appealsFiled: collection(appeals),
    },
  };
}

export type UserDataExport = Awaited<ReturnType<typeof collectUserData>>;
