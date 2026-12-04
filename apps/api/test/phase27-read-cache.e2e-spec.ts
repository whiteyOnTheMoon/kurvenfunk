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
 * Phase 27.258: public sport reads are served from the Redis read cache and
 * every successful admin write invalidates them immediately.
 */
describe('Phase 27 – read cache over HTTP with disposable PostgreSQL and Redis', () => {
  let app: INestApplication<App>;
  let database: DatabaseClient;
  let jwks: Server;
  let signingKey: KeyLike;
  const suffix = randomUUID().slice(0, 8);
  const adminSubject = 'p27-admin-' + suffix;
  const userIds: string[] = [];
  const slugs: string[] = [];
  let adminToken = '';
  const saved = {
    jwks: process.env.KEYCLOAK_JWKS_URL,
    cache: process.env.READ_CACHE_ENABLED,
  };

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? '');
    if (
      process.env.API_E2E_ISOLATED !== 'true' ||
      url.hostname !== '127.0.0.1' ||
      url.pathname !== '/kurvenfunk_e2e' ||
      process.env.REDIS_HOST !== '127.0.0.1'
    ) {
      throw new Error('P27_REQUIRES_DISPOSABLE_POSTGRES_REDIS');
    }
    const pair = await generateKeyPair('RS256');
    signingKey = pair.privateKey;
    const publicKey = await exportJWK(pair.publicKey);
    jwks = createServer((_req, res) => {
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          keys: [{ ...publicKey, kid: 'p27-' + suffix, use: 'sig', alg: 'RS256' }],
        }),
      );
    });
    await new Promise<void>((resolve) => jwks.listen(0, '127.0.0.1', resolve));
    process.env.KEYCLOAK_JWKS_URL =
      'http://127.0.0.1:' + (jwks.address() as AddressInfo).port + '/jwks';
    process.env.READ_CACHE_ENABLED = 'true';

    database = createPrismaClient();
    const admin = await database.user.create({
      data: {
        keycloakSubject: adminSubject,
        nickname: 'p27admin' + suffix,
        onboardingCompleted: true,
        roleAssignments: { create: { role: 'ADMIN' } },
      },
      select: { id: true },
    });
    userIds.push(admin.id);
    adminToken = await new SignJWT({ email_verified: true })
      .setProtectedHeader({ alg: 'RS256', kid: 'p27-' + suffix })
      .setSubject(adminSubject)
      .setIssuer(process.env.KEYCLOAK_ISSUER!)
      .setAudience(process.env.KEYCLOAK_AUDIENCE!)
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(signingKey);

    const { AppModule } =
      (await import('../src/app.module')) as unknown as typeof import('../src/app.module');
    const { configureApplication } =
      (await import('../src/bootstrap')) as unknown as typeof import('../src/bootstrap');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    configureApplication(app);
    await app.init();

    // Start from a clean namespace version, whatever earlier suites cached.
    const { ReadCacheService } =
      (await import('../src/infrastructure/cache/read-cache.service')) as unknown as typeof import('../src/infrastructure/cache/read-cache.service');
    await app.get(ReadCacheService).invalidate('sport');
  }, 30000);

  afterAll(async () => {
    try {
      await app?.close();
      if (database) {
        await database.club.deleteMany({ where: { slug: { in: slugs } } });
        await database.userRoleAssignment.deleteMany({ where: { userId: { in: userIds } } });
        await database.user.deleteMany({ where: { id: { in: userIds } } });
        await database.$disconnect();
      }
    } finally {
      if (jwks?.listening) await new Promise<void>((resolve) => jwks.close(() => resolve()));
      if (saved.jwks === undefined) delete process.env.KEYCLOAK_JWKS_URL;
      else process.env.KEYCLOAK_JWKS_URL = saved.jwks;
      if (saved.cache === undefined) delete process.env.READ_CACHE_ENABLED;
      else process.env.READ_CACHE_ENABLED = saved.cache;
    }
  });

  const clubs = () => request(app.getHttpServer()).get('/api/v1/clubs');
  const names = (body: unknown) => (body as { data: { name: string }[] }).data.map((c) => c.name);

  it('258: the second public read is a cache hit with identical content', async () => {
    const first = await clubs().expect(200);
    const second = await clubs().expect(200);
    expect(first.headers['x-read-cache']).toBe('miss');
    expect(second.headers['x-read-cache']).toBe('hit');
    expect((second.body as { data: unknown }).data).toEqual((first.body as { data: unknown }).data);
  });

  it('258: data written behind the API stays cached until the TTL, never forever', async () => {
    const slug = 'p27-direct-' + suffix;
    slugs.push(slug);
    await database.club.create({
      data: {
        name: 'P27 Direkt ' + suffix,
        slug,
        color1Hex: '#112233',
        color1Rgba: 'rgba(17, 34, 51, 1)',
        active: true,
      },
    });
    const cached = await clubs().expect(200);
    expect(cached.headers['x-read-cache']).toBe('hit');
    expect(names(cached.body)).not.toContain('P27 Direkt ' + suffix);
  });

  it('258: a successful admin write invalidates the namespace immediately', async () => {
    const slug = 'p27-api-' + suffix;
    slugs.push(slug);
    await request(app.getHttpServer())
      .post('/api/v1/clubs')
      .set('Authorization', 'Bearer ' + adminToken)
      .send({ name: 'P27 API ' + suffix, slug, color1Hex: '#445566' })
      .expect(201);

    const fresh = await clubs().expect(200);
    expect(fresh.headers['x-read-cache']).toBe('miss');
    expect(names(fresh.body)).toEqual(
      expect.arrayContaining(['P27 API ' + suffix, 'P27 Direkt ' + suffix]),
    );
    expect((await clubs().expect(200)).headers['x-read-cache']).toBe('hit');
  });

  it('258: rejected writes do not invalidate, and errors are never cached', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/clubs')
      .set('Authorization', 'Bearer ' + adminToken)
      .send({ name: '' })
      .expect(400);
    expect((await clubs().expect(200)).headers['x-read-cache']).toBe('hit');

    const missing = '/api/v1/clubs/p27-missing-' + suffix;
    await request(app.getHttpServer()).get(missing).expect(404);
    const again = await request(app.getHttpServer()).get(missing).expect(404);
    expect(again.headers['x-read-cache']).toBeUndefined();
  });
});
