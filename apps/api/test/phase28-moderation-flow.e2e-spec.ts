import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { createPrismaClient, type DatabaseClient } from '@kurvenfunk/database';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import request from 'supertest';
import type { App } from 'supertest/types';

/**
 * Phase 28 (266/271): the complete moderation chain over HTTP with a
 * disposable PostgreSQL/Redis and a fake Keycloak:
 * comment → report → moderator removes it and resolves the report → yellow
 * card → notification → further violations → third yellow → automatic red
 * card → BANNED → Keycloak session revocation → the old token is rejected.
 */
describe('Phase 28 – moderation flow from report to automatic red card', () => {
  let app: INestApplication<App>;
  let database: DatabaseClient;
  let keycloak: Server;
  let signingKey: KeyLike;
  const loggedOut: string[] = [];
  const suffix = randomUUID().slice(0, 8);
  const subjects = { fan: randomUUID(), reporter: randomUUID(), moderator: randomUUID() };
  const ids = new Map<string, string>();
  const tokens = new Map<string, string>();
  let articleId = '';
  const saved = Object.fromEntries(
    [
      'KEYCLOAK_JWKS_URL',
      'KEYCLOAK_ADMIN_INTERNAL_URL',
      'KEYCLOAK_REVOKER_CLIENT_ID',
      'KEYCLOAK_REVOKER_CLIENT_SECRET',
    ].map((name) => [name, process.env[name]]),
  );

  const http = () => request(app.getHttpServer());
  const as = (subject: string) => 'Bearer ' + tokens.get(subject)!;

  async function token(subject: string) {
    return new SignJWT({ email_verified: true })
      .setProtectedHeader({ alg: 'RS256', kid: 'p28m-' + suffix })
      .setSubject(subject)
      .setIssuer(process.env.KEYCLOAK_ISSUER!)
      .setAudience(process.env.KEYCLOAK_AUDIENCE!)
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(signingKey);
  }

  async function yellowCard(commentId: string, reasonCode: string) {
    const response = await http()
      .post('/api/v1/moderation/yellow-cards')
      .set('Authorization', as(subjects.moderator))
      .send({
        userId: ids.get(subjects.fan),
        reasonCode,
        moderatorNote: 'Phase 28 Ablauftest',
        userMessage: 'Bitte halte dich an die Regeln.',
        sourceType: 'COMMENT',
        sourceId: commentId,
      })
      .expect(201);
    return (
      response.body as {
        data: {
          id: string;
          yellowCardCount: number;
          counterStage: string;
          redCardRequired: boolean;
          redCardId: string | null;
          accountStatus: string;
          sessionRevocation: string | null;
        };
      }
    ).data;
  }

  async function violatingComment(body: string) {
    // Further violations are seeded directly: the comment rate limit is not
    // part of this flow.
    const comment = await database.comment.create({
      data: { articleId, authorId: ids.get(subjects.fan)!, body },
      select: { id: true },
    });
    return comment.id;
  }

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? '');
    if (
      process.env.API_E2E_ISOLATED !== 'true' ||
      url.hostname !== '127.0.0.1' ||
      url.pathname !== '/kurvenfunk_e2e' ||
      process.env.REDIS_HOST !== '127.0.0.1'
    ) {
      throw new Error('P28M_REQUIRES_DISPOSABLE_POSTGRES_REDIS');
    }
    const pair = await generateKeyPair('RS256');
    signingKey = pair.privateKey;
    const publicKey = await exportJWK(pair.publicKey);
    keycloak = createServer((req, res) => {
      const path = req.url ?? '';
      if (path === '/jwks') {
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({
            keys: [{ ...publicKey, kid: 'p28m-' + suffix, use: 'sig', alg: 'RS256' }],
          }),
        );
        return;
      }
      if (req.method === 'POST' && path.endsWith('/protocol/openid-connect/token')) {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ access_token: 'service-token' }));
        return;
      }
      const logout = /^\/admin\/realms\/kurvenfunk\/users\/([^/]+)\/logout$/.exec(path);
      if (req.method === 'POST' && logout && req.headers.authorization === 'Bearer service-token') {
        loggedOut.push(decodeURIComponent(logout[1]));
        res.statusCode = 204;
        res.end();
        return;
      }
      res.statusCode = 404;
      res.end();
    });
    await new Promise<void>((resolve) => keycloak.listen(0, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:' + (keycloak.address() as AddressInfo).port;
    process.env.KEYCLOAK_JWKS_URL = base + '/jwks';
    process.env.KEYCLOAK_ADMIN_INTERNAL_URL = base;
    process.env.KEYCLOAK_REVOKER_CLIENT_ID = 'p28m-revoker';
    process.env.KEYCLOAK_REVOKER_CLIENT_SECRET = 'p28m-secret';

    database = createPrismaClient();
    for (const [subject, role, nickname] of [
      [subjects.fan, 'USER', 'P28Fan' + suffix],
      [subjects.reporter, 'USER', 'P28Rep' + suffix],
      [subjects.moderator, 'MODERATOR', 'P28Mod' + suffix],
    ] as const) {
      const user = await database.user.create({
        data: {
          keycloakSubject: subject,
          nickname,
          onboardingCompleted: true,
          fanPreference: 'NEUTRAL',
          roleAssignments: { create: { role } },
        },
        select: { id: true },
      });
      ids.set(subject, user.id);
      tokens.set(subject, await token(subject));
    }
    articleId = (
      await database.article.create({
        data: {
          title: 'Phase 28 Moderationsablauf',
          slug: 'phase28-moderation-' + suffix,
          status: 'PUBLISHED',
          publishedAt: new Date(),
          content: { type: 'doc', content: [] },
        },
        select: { id: true },
      })
    ).id;

    const { AppModule } =
      (await import('../src/app.module')) as unknown as typeof import('../src/app.module');
    const { configureApplication } =
      (await import('../src/bootstrap')) as unknown as typeof import('../src/bootstrap');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    configureApplication(app);
    await app.init();
  }, 30000);

  afterAll(async () => {
    try {
      await app?.close();
      await database?.$disconnect();
    } finally {
      if (keycloak?.listening)
        await new Promise<void>((resolve) => keycloak.close(() => resolve()));
      for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });

  it('271: report → removal → yellow → yellow → yellow → red → session revoke', async () => {
    const fanId = ids.get(subjects.fan)!;

    // 1. The fan comments.
    const created = await http()
      .post(`/api/v1/articles/${articleId}/comments`)
      .set('Authorization', as(subjects.fan))
      .send({ body: 'Ein beleidigender Kommentar für den Ablauftest.' })
      .expect(201);
    const firstComment = (created.body as { data: { id: string } }).data.id;

    // 2. Another user reports it; the moderator sees the open report.
    await http()
      .post(`/api/v1/comments/${firstComment}/reports`)
      .set('Authorization', as(subjects.reporter))
      .send({ reason: 'HARASSMENT', details: 'Beleidigung' })
      .expect(201);
    const open = await http()
      .get('/api/v1/moderation/comment-reports')
      .set('Authorization', as(subjects.moderator))
      .expect(200);
    const report = (
      open.body as { data: Array<{ id: string; commentId?: string; comment?: { id: string } }> }
    ).data.find((item) => (item.commentId ?? item.comment?.id) === firstComment);
    expect(report).toBeDefined();

    // 3. Removal and resolution: ACTION_TAKEN needs a real moderator measure.
    await http()
      .delete(`/api/v1/moderation/comments/${firstComment}`)
      .set('Authorization', as(subjects.moderator))
      .send({ reason: 'Beleidigung in der Diskussion' })
      .expect(200);
    await http()
      .post(`/api/v1/moderation/comment-reports/${report!.id}/resolve`)
      .set('Authorization', as(subjects.moderator))
      .send({ resolution: 'ACTION_TAKEN', moderatorNote: 'Kommentar entfernt, Karte folgt.' })
      .expect(201);

    // 4. First yellow card, linked to the removed comment.
    const first = await yellowCard(firstComment, 'HARASSMENT');
    expect(first).toMatchObject({
      yellowCardCount: 1,
      counterStage: 'YELLOW',
      redCardRequired: false,
      accountStatus: 'ACTIVE',
      sessionRevocation: null,
    });

    // 5. The fan is notified in the inbox.
    const inbox = await http()
      .get('/api/v1/notifications')
      .set('Authorization', as(subjects.fan))
      .expect(200);
    const notices = (inbox.body as { data: { items: Array<{ type: string; body: string }> } }).data
      .items;
    expect(notices.filter((item) => item.type === 'YELLOW_CARD')).toHaveLength(1);
    expect(notices[0].body).toContain('gelbe Karte');

    // 6. Second violation: second yellow with the explicit red warning.
    const second = await yellowCard(await violatingComment('Zweiter Verstoß'), 'SPAM');
    expect(second).toMatchObject({ yellowCardCount: 2, counterStage: 'SECOND_YELLOW' });
    const warned = await database.notification.findFirstOrThrow({
      where: { userId: fanId, type: 'YELLOW_CARD', sourceId: second.id },
      select: { body: true },
    });
    expect(warned.body).toContain('zweite aktive gelbe Karte');

    // The fan can still write while ACTIVE.
    await http()
      .get('/api/v1/notifications/unread-count')
      .set('Authorization', as(subjects.fan))
      .expect(200);

    // 7. Third yellow: automatic red card, BANNED and session revocation.
    const third = await yellowCard(await violatingComment('Dritter Verstoß'), 'HATE_OR_ABUSE');
    expect(third).toMatchObject({
      yellowCardCount: 3,
      counterStage: 'RED_CARD_REQUIRED',
      redCardRequired: true,
      accountStatus: 'BANNED',
      sessionRevocation: 'REVOKED',
    });
    expect(third.redCardId).toEqual(expect.any(String));
    // Other suites' pending revocations may be retried meanwhile; only the
    // banned fan must be logged out, never the other participants.
    expect(loggedOut).toContain(subjects.fan);
    expect(loggedOut).not.toContain(subjects.reporter);
    expect(loggedOut).not.toContain(subjects.moderator);

    const user = await database.user.findUniqueOrThrow({
      where: { id: fanId },
      select: { status: true },
    });
    expect(user.status).toBe('BANNED');
    const red = await database.moderationCard.findUniqueOrThrow({
      where: { id: third.redCardId! },
      select: { type: true, escalationSource: true, reasonCode: true },
    });
    expect(red).toEqual({
      type: 'RED',
      escalationSource: 'THREE_YELLOW_CARDS',
      reasonCode: 'THREE_YELLOW_CARDS',
    });
    const redNotice = await database.notification.findFirstOrThrow({
      where: { userId: fanId, type: 'RED_CARD' },
      select: { metadata: true },
    });
    expect((redNotice.metadata as { sessionRevocation?: string }).sessionRevocation).toBe(
      'REVOKED',
    );
    // Mandatory types are handed to the e-mail outbox.
    expect(
      await database.notificationOutbox.count({
        where: { notification: { userId: fanId, type: { in: ['YELLOW_CARD', 'RED_CARD'] } } },
      }),
    ).toBe(4);
    const audit = await database.auditLog.findMany({
      where: { targetUserId: fanId, reason: 'THREE_YELLOW_CARDS' },
      select: { action: true, actorType: true },
    });
    expect(audit).toEqual(
      expect.arrayContaining([
        { action: 'MODERATION_CARD_CREATED', actorType: 'SECURITY_AUTOMATION' },
        { action: 'USER_STATUS_CHANGED', actorType: 'SECURITY_AUTOMATION' },
      ]),
    );

    // 8. A still unexpired token from before the ban is rejected.
    const blocked = await http()
      .post(`/api/v1/articles/${articleId}/comments`)
      .set('Authorization', as(subjects.fan))
      .send({ body: 'Nach der Sperre' })
      .expect(403);
    expect(JSON.stringify(blocked.body)).toContain('ACCOUNT_BANNED');

    // 9. No further cards on a banned account.
    const again = await http()
      .post('/api/v1/moderation/yellow-cards')
      .set('Authorization', as(subjects.moderator))
      .send({
        userId: fanId,
        reasonCode: 'SPAM',
        moderatorNote: 'Nach Sperre',
        sourceType: 'NONE',
      })
      .expect(409);
    expect(JSON.stringify(again.body)).toContain('YELLOW_CARD_USER_ALREADY_BANNED');
  });

  it('266: a regular user can neither list reports nor issue cards', async () => {
    await http()
      .get('/api/v1/moderation/comment-reports')
      .set('Authorization', as(subjects.reporter))
      .expect(403);
    await http()
      .post('/api/v1/moderation/yellow-cards')
      .set('Authorization', as(subjects.reporter))
      .send({
        userId: ids.get(subjects.moderator),
        reasonCode: 'SPAM',
        moderatorNote: 'unberechtigt',
        sourceType: 'NONE',
      })
      .expect(403);
  });
});
