import { randomUUID } from 'node:crypto';

import { createPrismaClient, type DatabaseClient } from '@kurvenfunk/database';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import type { CommentsService as CommentsServiceType } from '../src/modules/comments/comments.service';
import type { ForumThreadsService as ForumThreadsServiceType } from '../src/modules/forums/forum-threads.service';

/**
 * Phase 23 producers: real Nest container (proves the optional notification
 * dependency is actually wired), disposable PostgreSQL and Redis.
 */
describe('Phase 23 – COMMENT_REPLY and THREAD_REPLY producers with disposable PostgreSQL', () => {
  let app: INestApplication;
  let database: DatabaseClient;
  const marker = randomUUID().slice(0, 8);
  const users: Record<string, string> = {};
  let categorySlug = '';
  let forumSlug = '';
  let articleSlug = '';
  let articleId = '';
  let parentCommentId = '';
  const cleanup = { categoryId: '', forumId: '', articleId: '' };

  async function notificationsOf(name: string) {
    return database.notification.findMany({
      where: { userId: users[name] },
      select: { type: true, url: true, sourceType: true, sourceId: true, outbox: true },
    });
  }

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? '');
    if (
      process.env.API_E2E_ISOLATED !== 'true' ||
      url.hostname !== '127.0.0.1' ||
      url.pathname !== '/kurvenfunk_e2e' ||
      process.env.REDIS_HOST !== '127.0.0.1'
    ) {
      throw new Error('PHASE23_PRODUCERS_DISPOSABLE_LOCAL_POSTGRES_AND_REDIS_REQUIRED');
    }
    database = createPrismaClient();
    for (const [name, status] of [
      ['creator', 'ACTIVE'],
      ['follower', 'ACTIVE'],
      ['muted', 'ACTIVE'],
      ['banned', 'BANNED'],
      ['replier', 'ACTIVE'],
      ['commenter', 'ACTIVE'],
    ] as const) {
      const user = await database.user.create({
        data: {
          keycloakSubject: 'p23prod-' + name + '-' + marker,
          status,
          onboardingCompleted: true,
        },
        select: { id: true },
      });
      users[name] = user.id;
    }
    // "muted" switched forum replies off (23.229).
    await database.notificationPreference.create({
      data: { userId: users.muted, type: 'THREAD_REPLY', inAppEnabled: false, emailEnabled: false },
    });

    categorySlug = 'p23prod-kat-' + marker;
    forumSlug = 'p23prod-forum-' + marker;
    const category = await database.forumCategory.create({
      data: { name: 'P23 Kategorie ' + marker, slug: categorySlug },
      select: { id: true },
    });
    cleanup.categoryId = category.id;
    const forum = await database.forum.create({
      data: { categoryId: category.id, name: 'P23 Forum ' + marker, slug: forumSlug },
      select: { id: true },
    });
    cleanup.forumId = forum.id;

    articleSlug = 'p23prod-artikel-' + marker;
    const article = await database.article.create({
      data: {
        slug: articleSlug,
        title: 'P23 Artikel ' + marker,
        content: { type: 'doc', content: [] },
        status: 'PUBLISHED',
        publishedAt: new Date(Date.now() - 60_000),
      },
      select: { id: true },
    });
    articleId = article.id;
    cleanup.articleId = article.id;
    const parent = await database.comment.create({
      data: { articleId, authorId: users.follower, body: 'Elternkommentar', status: 'VISIBLE' },
      select: { id: true },
    });
    parentCommentId = parent.id;

    const { AppModule } =
      (await import('../src/app.module')) as unknown as typeof import('../src/app.module');
    const ref = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = ref.createNestApplication();
    await app.init();
  }, 30000);

  afterAll(async () => {
    if (app) await app.close();
    if (database) {
      const ids = Object.values(users);
      await database.notification.deleteMany({ where: { userId: { in: ids } } });
      if (cleanup.forumId) {
        await database.threadSubscription.deleteMany({
          where: { thread: { forumId: cleanup.forumId } },
        });
        await database.thread.updateMany({
          where: { forumId: cleanup.forumId },
          data: { lastPostId: null },
        });
        await database.post.deleteMany({ where: { thread: { forumId: cleanup.forumId } } });
        await database.thread.deleteMany({ where: { forumId: cleanup.forumId } });
        await database.forum.delete({ where: { id: cleanup.forumId } });
      }
      if (cleanup.categoryId)
        await database.forumCategory.delete({ where: { id: cleanup.categoryId } });
      if (cleanup.articleId) {
        await database.comment.deleteMany({
          where: { articleId: cleanup.articleId, parentId: { not: null } },
        });
        await database.comment.deleteMany({ where: { articleId: cleanup.articleId } });
        await database.article.delete({ where: { id: cleanup.articleId } });
      }
      await database.notificationPreference.deleteMany({ where: { userId: { in: ids } } });
      await database.user.deleteMany({ where: { id: { in: ids } } });
      await database.$disconnect();
    }
  });

  it('notifies subscribers except the reply author, muted and banned accounts', async () => {
    const { ForumThreadsService } =
      (await import('../src/modules/forums/forum-threads.service')) as unknown as {
        ForumThreadsService: new (...args: never[]) => ForumThreadsServiceType;
      };
    const forum = app.get(ForumThreadsService);

    const thread = await forum.createThread(forumSlug, users.creator, {
      title: 'Derby Analyse ' + marker,
      body: 'Was sagt ihr zum Derby?',
    });
    // Subscriptions are explicit (Phase 22); the creator subscribes like anyone else.
    for (const name of ['creator', 'follower', 'muted', 'banned', 'replier']) {
      await database.threadSubscription.create({
        data: { threadId: thread.id, userId: users[name] },
      });
    }

    const post = await forum.replyToThread(forumSlug, thread.slug, users.replier, {
      body: 'Starke zweite Halbzeit ' + marker,
    });

    const expected = {
      type: 'THREAD_REPLY',
      url: '/forum/kategorie/' + categorySlug,
      sourceType: 'POST',
      sourceId: post.id,
    };
    for (const name of ['creator', 'follower']) {
      const rows = await notificationsOf(name);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject(expected);
      // Durable outbox row for later e-mail delivery (23.225/228).
      expect(rows[0]?.outbox).not.toBeNull();
    }
    for (const name of ['muted', 'banned', 'replier']) {
      expect({ name, rows: await notificationsOf(name) }).toEqual({ name, rows: [] });
    }
  });

  it('notifies the parent comment author, never on self-replies', async () => {
    const { CommentsService } =
      (await import('../src/modules/comments/comments.service')) as unknown as {
        CommentsService: new (...args: never[]) => CommentsServiceType;
      };
    const comments = app.get(CommentsService);
    const before = (await notificationsOf('follower')).length;

    const reply = await comments.createReply({
      articleId,
      parentId: parentCommentId,
      authorId: users.commenter,
      body: 'Sehe ich genauso ' + marker,
      userStatus: 'ACTIVE',
    });
    const rows = (await notificationsOf('follower')).filter((row) => row.type === 'COMMENT_REPLY');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      url: '/artikel/' + articleSlug + '#diskussion',
      sourceType: 'COMMENT',
      sourceId: reply.id,
    });

    // The follower replies to their own comment: no self-notification.
    await comments.createReply({
      articleId,
      parentId: parentCommentId,
      authorId: users.follower,
      body: 'Nachtrag vom Autor ' + marker,
      userStatus: 'ACTIVE',
    });
    expect((await notificationsOf('follower')).length).toBe(before + 1);
  });
});
