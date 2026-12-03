/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access -- Supertest responses in isolated HTTP E2E are dynamically typed. */
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { createPrismaClient, type DatabaseClient } from '@kurvenfunk/database';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import request from 'supertest';
import type { App } from 'supertest/types';

function dataOf<T>(response: { body: unknown }): T {
  return (response.body as { data: T }).data;
}

describe('Phase 23.229 – own notification preferences over HTTP with disposable PostgreSQL', () => {
  let app: INestApplication<App>;
  let database: DatabaseClient;
  let jwks: Server;
  let signingKey: KeyLike;
  const marker = randomUUID().slice(0, 8);
  const previousJwks = process.env.KEYCLOAK_JWKS_URL;
  const subjects = {
    owner: 'p229-owner-' + marker,
    other: 'p229-other-' + marker,
    limited: 'p229-limited-' + marker,
    banned: 'p229-banned-' + marker,
  };
  const users = new Map<string, string>();

  async function tokenFor(subject: string) {
    return new SignJWT({ email_verified: true })
      .setProtectedHeader({ alg: 'RS256', kid: 'p229-' + marker })
      .setSubject(subject)
      .setIssuer(process.env.KEYCLOAK_ISSUER!)
      .setAudience(process.env.KEYCLOAK_AUDIENCE!)
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(signingKey);
  }

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? '');
    if (
      process.env.API_E2E_ISOLATED !== 'true' ||
      url.hostname !== '127.0.0.1' ||
      url.pathname !== '/kurvenfunk_e2e' ||
      process.env.REDIS_HOST !== '127.0.0.1'
    ) {
      throw new Error('PHASE23_229_DISPOSABLE_LOCAL_POSTGRES_AND_REDIS_REQUIRED');
    }
    const keys = await generateKeyPair('RS256');
    signingKey = keys.privateKey;
    const publicJwk = {
      ...(await exportJWK(keys.publicKey)),
      kid: 'p229-' + marker,
      alg: 'RS256',
      use: 'sig',
    };
    jwks = createServer((_req, response) => {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ keys: [publicJwk] }));
    });
    await new Promise<void>((resolve) => jwks.listen(0, '127.0.0.1', resolve));
    process.env.KEYCLOAK_JWKS_URL =
      'http://127.0.0.1:' + (jwks.address() as AddressInfo).port + '/jwks';

    database = createPrismaClient();
    for (const [subject, status] of [
      [subjects.owner, 'ACTIVE'],
      [subjects.other, 'ACTIVE'],
      [subjects.limited, 'LIMITED'],
      [subjects.banned, 'BANNED'],
    ] as const) {
      const user = await database.user.create({
        data: { keycloakSubject: subject, status, onboardingCompleted: true },
        select: { id: true },
      });
      users.set(subject, user.id);
    }

    const { AppModule } =
      (await import('../src/app.module')) as unknown as typeof import('../src/app.module');
    const { configureApplication } =
      (await import('../src/bootstrap')) as unknown as typeof import('../src/bootstrap');
    const ref = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = ref.createNestApplication();
    configureApplication(app);
    await app.init();
  }, 30000);

  afterAll(async () => {
    try {
      if (app) await app.close();
      if (database) {
        const owners = [...users.values()];
        if (owners.length) {
          await database.notification.deleteMany({ where: { userId: { in: owners } } });
          await database.user.deleteMany({ where: { id: { in: owners } } });
        }
        await database.$disconnect();
      }
    } finally {
      if (jwks?.listening) {
        await new Promise<void>((resolve, reject) =>
          jwks.close((error) => (error ? reject(error) : resolve())),
        );
      }
      if (previousJwks === undefined) delete process.env.KEYCLOAK_JWKS_URL;
      else process.env.KEYCLOAK_JWKS_URL = previousJwks;
    }
  });

  const url = '/api/v1/notifications/preferences';
  type Item = { type: string; channel: string; locked: boolean };
  function items(response: { body: unknown }) {
    return Object.fromEntries(
      dataOf<{ items: Item[] }>(response).items.map((item) => [item.type, item]),
    );
  }

  it('requires authentication and rejects banned accounts', async () => {
    await request(app.getHttpServer()).get(url).expect(401);
    await request(app.getHttpServer())
      .put(url)
      .send({ items: [{ type: 'COMMENT_REPLY', channel: 'OFF' }] })
      .expect(401);
    await request(app.getHttpServer())
      .get(url)
      .set('Authorization', 'Bearer ' + (await tokenFor(subjects.banned)))
      .expect(403);
  });

  it('returns defaults with locked moderation types and private headers', async () => {
    const response = await request(app.getHttpServer())
      .get(url)
      .set('Authorization', 'Bearer ' + (await tokenFor(subjects.owner)))
      .expect(200);
    expect(response.headers['cache-control']).toBe('private, no-store');
    const byType = items(response);
    expect(byType.COMMENT_REPLY).toEqual({
      type: 'COMMENT_REPLY',
      channel: 'IN_APP',
      locked: false,
    });
    expect(byType.RED_CARD).toEqual({ type: 'RED_CARD', channel: 'IN_APP_EMAIL', locked: true });
  });

  it('stores only the own preferences and keeps another account unchanged', async () => {
    const owner = 'Bearer ' + (await tokenFor(subjects.owner));
    const saved = await request(app.getHttpServer())
      .put(url)
      .set('Authorization', owner)
      .send({
        items: [
          { type: 'COMMENT_REPLY', channel: 'OFF' },
          { type: 'THREAD_REPLY', channel: 'IN_APP_EMAIL' },
        ],
      })
      .expect(200);
    expect(items(saved).COMMENT_REPLY.channel).toBe('OFF');
    expect(items(saved).THREAD_REPLY.channel).toBe('IN_APP_EMAIL');

    // Idempotent repeat and a change back.
    await request(app.getHttpServer())
      .put(url)
      .set('Authorization', owner)
      .send({ items: [{ type: 'COMMENT_REPLY', channel: 'OFF' }] })
      .expect(200);
    const rows = await database.notificationPreference.findMany({
      where: { userId: users.get(subjects.owner)! },
    });
    expect(rows).toHaveLength(2);

    const other = await request(app.getHttpServer())
      .get(url)
      .set('Authorization', 'Bearer ' + (await tokenFor(subjects.other)))
      .expect(200);
    expect(items(other).COMMENT_REPLY.channel).toBe('IN_APP');
    expect(
      await database.notificationPreference.count({
        where: { userId: users.get(subjects.other)! },
      }),
    ).toBe(0);
  });

  it('rejects disabling mandatory types and malformed bodies without writing', async () => {
    const auth = 'Bearer ' + (await tokenFor(subjects.other));
    for (const body of [
      { items: [{ type: 'BAN', channel: 'OFF' }] },
      { items: [{ type: 'YELLOW_CARD', channel: 'IN_APP' }] },
      { items: [{ type: 'COMMENT_REPLY', channel: 'EMAIL_ONLY' }] },
      { items: [{ type: 'COMMENT_REPLY', channel: 'OFF' }], userId: users.get(subjects.owner) },
      { items: [] },
    ]) {
      await request(app.getHttpServer()).put(url).set('Authorization', auth).send(body).expect(400);
    }
    expect(
      await database.notificationPreference.count({
        where: { userId: users.get(subjects.other)! },
      }),
    ).toBe(0);
  });

  it('suppresses an optional notification switched off, never a mandatory one', async () => {
    const { NotificationsService } =
      (await import('../src/modules/notifications/notifications.service')) as unknown as typeof import('../src/modules/notifications/notifications.service');
    const service = app.get(NotificationsService);
    const ownerId = users.get(subjects.owner)!;
    const source = randomUUID();
    await expect(
      service.persist({
        userId: ownerId,
        type: 'COMMENT_REPLY',
        eventKey: 'p229-reply-' + marker,
        sourceType: 'COMMENT',
        sourceId: source,
        actorUserId: users.get(subjects.other)!,
      }),
    ).resolves.toEqual({ status: 'SKIPPED_PREFERENCE', id: null });
    const created = await service.persist({
      userId: ownerId,
      type: 'RED_CARD',
      eventKey: 'p229-red-' + marker,
      sourceType: 'MODERATION_CARD',
      sourceId: source,
    });
    expect(created.status).toBe('CREATED');
    expect(await database.notification.count({ where: { userId: ownerId } })).toBe(1);
  });

  it('lets LIMITED accounts manage their preferences', async () => {
    await request(app.getHttpServer())
      .put(url)
      .set('Authorization', 'Bearer ' + (await tokenFor(subjects.limited)))
      .send({ items: [{ type: 'SYSTEM', channel: 'OFF' }] })
      .expect(200);
  });
});
