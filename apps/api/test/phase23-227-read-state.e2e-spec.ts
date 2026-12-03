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

describe('Phase 23.227 – recipient-bound read/unread over HTTP with disposable PostgreSQL', () => {
  let app: INestApplication<App>;
  let database: DatabaseClient;
  let jwks: Server;
  let signingKey: KeyLike;
  const marker = randomUUID().slice(0, 8);
  const previousJwks = process.env.KEYCLOAK_JWKS_URL;
  const subjects = {
    owner: 'p227-owner-' + marker,
    other: 'p227-other-' + marker,
    limited: 'p227-limited-' + marker,
    banned: 'p227-banned-' + marker,
  };
  const users = new Map<string, string>();
  const ids = { own: '', ownSecond: '', expired: '', foreign: '', limited: '', banned: '' };

  async function tokenFor(subject: string) {
    return new SignJWT({ email_verified: true })
      .setProtectedHeader({ alg: 'RS256', kid: 'p227-' + marker })
      .setSubject(subject)
      .setIssuer(process.env.KEYCLOAK_ISSUER!)
      .setAudience(process.env.KEYCLOAK_AUDIENCE!)
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(signingKey);
  }

  async function notify(subject: string, extra: Record<string, unknown> = {}) {
    const row = await database.notification.create({
      data: {
        userId: users.get(subject)!,
        type: 'COMMENT_REPLY',
        title: 'P227',
        body: 'P227 ' + marker,
        ...extra,
      },
      select: { id: true },
    });
    return row.id;
  }

  async function readAt(id: string) {
    return (await database.notification.findUnique({ where: { id }, select: { readAt: true } }))
      ?.readAt;
  }

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? '');
    if (
      process.env.API_E2E_ISOLATED !== 'true' ||
      url.hostname !== '127.0.0.1' ||
      url.pathname !== '/kurvenfunk_e2e' ||
      process.env.REDIS_HOST !== '127.0.0.1'
    ) {
      throw new Error('PHASE23_227_DISPOSABLE_LOCAL_POSTGRES_AND_REDIS_REQUIRED');
    }
    const keys = await generateKeyPair('RS256');
    signingKey = keys.privateKey;
    const publicJwk = {
      ...(await exportJWK(keys.publicKey)),
      kid: 'p227-' + marker,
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
    ids.own = await notify(subjects.owner);
    ids.ownSecond = await notify(subjects.owner);
    ids.expired = await notify(subjects.owner, { expiresAt: new Date(Date.now() - 60_000) });
    ids.foreign = await notify(subjects.other);
    ids.limited = await notify(subjects.limited, { type: 'LIMITED' });
    ids.banned = await notify(subjects.banned, { type: 'BAN' });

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

  it('requires authentication and rejects banned accounts', async () => {
    const server = app.getHttpServer();
    await request(server)
      .put('/api/v1/notifications/' + ids.own + '/read')
      .expect(401);
    await request(server).post('/api/v1/notifications/read-all').send({}).expect(401);
    await request(server)
      .put('/api/v1/notifications/' + ids.banned + '/read')
      .set('Authorization', 'Bearer ' + (await tokenFor(subjects.banned)))
      .expect(403);
    expect(await readAt(ids.own)).toBeNull();
    expect(await readAt(ids.banned)).toBeNull();
  });

  it('marks read idempotently without moving an existing readAt, then unread again', async () => {
    const auth = 'Bearer ' + (await tokenFor(subjects.owner));
    const first = await request(app.getHttpServer())
      .put('/api/v1/notifications/' + ids.own + '/read')
      .set('Authorization', auth)
      .expect(200);
    expect(first.headers['cache-control']).toBe('private, no-store');
    const firstReadAt = dataOf<{ id: string; readAt: string }>(first).readAt;
    expect(typeof firstReadAt).toBe('string');

    const repeated = await Promise.all(
      [1, 2, 3].map(() =>
        request(app.getHttpServer())
          .put('/api/v1/notifications/' + ids.own + '/read')
          .set('Authorization', auth)
          .expect(200),
      ),
    );
    for (const response of repeated) {
      expect(dataOf<{ readAt: string }>(response).readAt).toBe(firstReadAt);
    }

    const count = await request(app.getHttpServer())
      .get('/api/v1/notifications/unread-count')
      .set('Authorization', auth)
      .expect(200);
    expect(dataOf<{ count: number }>(count).count).toBe(1);

    const unread = await request(app.getHttpServer())
      .delete('/api/v1/notifications/' + ids.own + '/read')
      .set('Authorization', auth)
      .expect(200);
    expect(dataOf<{ readAt: string | null }>(unread).readAt).toBeNull();
    expect(await readAt(ids.own)).toBeNull();
  });

  it('never reveals or changes foreign or expired notifications (404)', async () => {
    const auth = 'Bearer ' + (await tokenFor(subjects.owner));
    for (const id of [ids.foreign, ids.expired, randomUUID()]) {
      const response = await request(app.getHttpServer())
        .put('/api/v1/notifications/' + id + '/read')
        .set('Authorization', auth)
        .expect(404);
      expect(JSON.stringify(response.body)).not.toContain('P227 ' + marker);
    }
    expect(await readAt(ids.foreign)).toBeNull();
    expect(await readAt(ids.expired)).toBeNull();
  });

  it('rejects malformed IDs and unexpected body fields before any database write', async () => {
    const auth = 'Bearer ' + (await tokenFor(subjects.owner));
    await request(app.getHttpServer())
      .put('/api/v1/notifications/not-a-uuid/read')
      .set('Authorization', auth)
      .expect(400);
    await request(app.getHttpServer())
      .post('/api/v1/notifications/read-all')
      .set('Authorization', auth)
      .send({ userId: users.get(subjects.other) })
      .expect(400);
    await request(app.getHttpServer())
      .post('/api/v1/notifications/read-all')
      .set('Authorization', auth)
      .send({ before: 'yesterday' })
      .expect(400);
    expect(await readAt(ids.foreign)).toBeNull();
  });

  it('marks all own notifications up to the cutoff, never newer, expired or foreign ones', async () => {
    const auth = 'Bearer ' + (await tokenFor(subjects.owner));
    const cutoff = new Date();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const newer = await notify(subjects.owner);

    const response = await request(app.getHttpServer())
      .post('/api/v1/notifications/read-all')
      .set('Authorization', auth)
      .send({ before: cutoff.toISOString() })
      .expect(200);
    expect(dataOf<{ updated: number }>(response).updated).toBe(2);

    expect(await readAt(ids.own)).not.toBeNull();
    expect(await readAt(ids.ownSecond)).not.toBeNull();
    expect(await readAt(newer)).toBeNull();
    expect(await readAt(ids.expired)).toBeNull();
    expect(await readAt(ids.foreign)).toBeNull();

    const again = await request(app.getHttpServer())
      .post('/api/v1/notifications/read-all')
      .set('Authorization', auth)
      .send({})
      .expect(200);
    expect(dataOf<{ updated: number }>(again).updated).toBe(1);
    expect(await readAt(newer)).not.toBeNull();
  });

  it('lets LIMITED accounts acknowledge their own moderation notice', async () => {
    await request(app.getHttpServer())
      .put('/api/v1/notifications/' + ids.limited + '/read')
      .set('Authorization', 'Bearer ' + (await tokenFor(subjects.limited)))
      .expect(200);
    expect(await readAt(ids.limited)).not.toBeNull();
  });
});
