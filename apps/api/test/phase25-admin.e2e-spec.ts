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
 * Phase 25 (237–239, 244, 245): admin dashboard, user search/detail, audit
 * viewer and system status over HTTP with real RBAC and a disposable database.
 */
describe('Phase 25 – admin system over HTTP with disposable PostgreSQL', () => {
  let app: INestApplication<App>;
  let database: DatabaseClient;
  let jwks: Server;
  let signingKey: KeyLike;
  const suffix = randomUUID().slice(0, 8);
  const subjects = {
    admin: 'p25-admin-' + suffix,
    root: 'p25-root-' + suffix,
    editor: 'p25-editor-' + suffix,
    moderator: 'p25-mod-' + suffix,
    user: 'p25-user-' + suffix,
    target: 'p25-target-' + suffix,
  };
  const ids = new Map<string, string>();
  const auditIds: string[] = [];
  const secret = '192.0.2.25';
  const oldJwksUrl = process.env.KEYCLOAK_JWKS_URL;

  async function token(subject: string) {
    return new SignJWT({ email_verified: true })
      .setProtectedHeader({ alg: 'RS256', kid: 'p25-' + suffix })
      .setSubject(subject)
      .setIssuer(process.env.KEYCLOAK_ISSUER!)
      .setAudience(process.env.KEYCLOAK_AUDIENCE!)
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(signingKey);
  }
  const tokens = new Map<string, string>();
  const get = (path: string, subject?: string) => {
    const call = request(app.getHttpServer()).get('/api/v1/admin/' + path);
    return subject ? call.set('Authorization', 'Bearer ' + tokens.get(subject)!) : call;
  };

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? '');
    if (
      process.env.API_E2E_ISOLATED !== 'true' ||
      url.hostname !== '127.0.0.1' ||
      url.pathname !== '/kurvenfunk_e2e' ||
      process.env.REDIS_HOST !== '127.0.0.1'
    ) {
      throw new Error('P25_REQUIRES_DISPOSABLE_POSTGRES_REDIS');
    }
    const pair = await generateKeyPair('RS256');
    signingKey = pair.privateKey;
    const publicKey = await exportJWK(pair.publicKey);
    jwks = createServer((_req, res) => {
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          keys: [{ ...publicKey, kid: 'p25-' + suffix, use: 'sig', alg: 'RS256' }],
        }),
      );
    });
    await new Promise<void>((resolve) => jwks.listen(0, '127.0.0.1', resolve));
    process.env.KEYCLOAK_JWKS_URL =
      'http://127.0.0.1:' + (jwks.address() as AddressInfo).port + '/jwks';
    // No directory credentials and no search key: those parts must degrade.
    delete process.env.KEYCLOAK_MAILER_CLIENT_ID;
    delete process.env.KEYCLOAK_MAILER_CLIENT_SECRET;
    delete process.env.MEILI_SEARCH_KEY;
    process.env.MEILI_URL = 'http://127.0.0.1:9';

    database = createPrismaClient();
    for (const [subject, role, status, nickname] of [
      [subjects.admin, 'ADMIN', 'ACTIVE', 'p25admin' + suffix],
      [subjects.root, 'SUPERADMIN', 'ACTIVE', 'p25root' + suffix],
      [subjects.editor, 'EDITOR', 'ACTIVE', 'p25editor' + suffix],
      [subjects.moderator, 'MODERATOR', 'ACTIVE', 'p25mod' + suffix],
      [subjects.user, 'USER', 'ACTIVE', 'p25user' + suffix],
      [subjects.target, 'USER', 'LIMITED', 'P25Ziel' + suffix],
    ] as const) {
      const item = await database.user.create({
        data: {
          keycloakSubject: subject,
          nickname,
          status,
          onboardingCompleted: true,
          roleAssignments: { create: { role } },
        },
        select: { id: true },
      });
      ids.set(subject, item.id);
    }
    const targetId = ids.get(subjects.target)!;
    for (const [category, action] of [
      ['ACCOUNT', 'USER_STATUS_CHANGED'],
      ['IP_PROTECTION', 'IP_BLOCK_CREATED'],
    ] as const) {
      const row = await database.auditLog.create({
        data: {
          actorType: 'USER',
          actorUserId: ids.get(subjects.admin),
          action,
          category,
          targetType: 'USER',
          targetUserId: targetId,
          reason: secret,
          metadata: { rawAddress: secret },
        },
        select: { id: true },
      });
      auditIds.push(row.id);
    }

    for (const subject of Object.values(subjects)) tokens.set(subject, await token(subject));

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
      if (database) {
        await database.auditLog.deleteMany({ where: { id: { in: auditIds } } });
        await database.userRoleAssignment.deleteMany({
          where: { userId: { in: [...ids.values()] } },
        });
        await database.user.deleteMany({ where: { id: { in: [...ids.values()] } } });
        await database.$disconnect();
      }
    } finally {
      if (jwks?.listening) await new Promise<void>((resolve) => jwks.close(() => resolve()));
      if (oldJwksUrl === undefined) delete process.env.KEYCLOAK_JWKS_URL;
      else process.env.KEYCLOAK_JWKS_URL = oldJwksUrl;
    }
  });

  it('237: dashboard for staff only, counters without personal data', async () => {
    await get('dashboard').expect(401);
    await get('dashboard', subjects.user).expect(403);
    for (const subject of [subjects.editor, subjects.moderator, subjects.admin]) {
      const response = await get('dashboard', subject).expect(200);
      expect(response.headers['cache-control']).toContain('no-store');
    }
    const body: unknown = (await get('dashboard', subjects.admin).expect(200)).body;
    const data = (body as { data: { users: { limited: number; total: number } } }).data;
    expect(data.users.limited).toBeGreaterThanOrEqual(1);
    expect(data.users.total).toBeGreaterThanOrEqual(6);
    expect(JSON.stringify(body)).not.toContain(subjects.target);
  });

  it('238: user search is administrator-only and supports nickname and id', async () => {
    for (const subject of [subjects.user, subjects.editor, subjects.moderator]) {
      await get('users?q=p25', subject).expect(403);
    }
    const byNickname = await get('users?q=p25ziel' + suffix, subjects.admin).expect(200);
    const items = (
      byNickname.body as {
        data: { mode: string; items: { id: string; roles: string[]; status: string }[] };
      }
    ).data;
    expect(items.mode).toBe('nickname');
    expect(items.items).toEqual([
      expect.objectContaining({ id: ids.get(subjects.target), status: 'LIMITED', roles: ['USER'] }),
    ]);
    expect(JSON.stringify(byNickname.body)).not.toContain(subjects.target); // no Keycloak subject

    const byId = await get('users?q=' + ids.get(subjects.target), subjects.admin).expect(200);
    expect((byId.body as { data: { mode: string; items: unknown[] } }).data.mode).toBe('id');
    expect((byId.body as { data: { items: unknown[] } }).data.items).toHaveLength(1);

    await get('users?q=x', subjects.admin).expect(400);
    // Without the read-only directory client, e-mail search is unavailable.
    const email = await get(
      'users?q=' + encodeURIComponent('fan@example.org'),
      subjects.admin,
    ).expect(503);
    expect(JSON.stringify(email.body)).toContain('USER_DIRECTORY_UNAVAILABLE');
  });

  it('239: user detail with profile, roles and counters', async () => {
    await get('users/' + ids.get(subjects.target), subjects.moderator).expect(403);
    const body: unknown = (
      await get('users/' + ids.get(subjects.target), subjects.admin).expect(200)
    ).body;
    const data = (body as { data: Record<string, unknown> }).data;
    expect(data).toMatchObject({
      id: ids.get(subjects.target),
      status: 'LIMITED',
      roles: ['USER'],
      account: { unavailable: true },
      counts: { comments: 0, threads: 0, posts: 0, reportsCreated: 0, reportsReceived: 0 },
    });
    await get('users/' + randomUUID(), subjects.admin).expect(404);
    await get('users/not-a-uuid', subjects.admin).expect(400);
  });

  it('244: audit viewer hides free text, metadata and (for ADMIN) IP protection', async () => {
    await get('audit', subjects.moderator).expect(403);
    const targetId = ids.get(subjects.target)!;
    const admin = await get('audit?targetUserId=' + targetId, subjects.admin).expect(200);
    const adminItems = (admin.body as { data: { items: { category: string; action: string }[] } })
      .data.items;
    expect(adminItems.map((item) => item.action)).toEqual(['USER_STATUS_CHANGED']);
    expect(JSON.stringify(admin.body)).not.toContain(secret);

    const root = await get('audit?targetUserId=' + targetId, subjects.root).expect(200);
    const rootItems = (root.body as { data: { items: { action: string }[] } }).data.items;
    expect(rootItems.map((item) => item.action).sort()).toEqual([
      'IP_BLOCK_CREATED',
      'USER_STATUS_CHANGED',
    ]);
    expect(JSON.stringify(root.body)).not.toContain(secret);

    await get('audit?category=IP_PROTECTION&targetUserId=' + targetId, subjects.admin)
      .expect(200)
      .then((response) =>
        expect((response.body as { data: { items: unknown[] } }).data.items).toEqual([]),
      );
    await get('audit?unknown=1', subjects.admin).expect(400);
    await get('audit?category=NOPE', subjects.admin).expect(400);
  });

  it('245: system status reports each dependency without leaking configuration', async () => {
    await get('system/status', subjects.editor).expect(403);
    const body: unknown = (await get('system/status', subjects.admin).expect(200)).body;
    const data = (
      body as {
        data: { overall: string; components: Record<string, { state: string }>; queues: object };
      }
    ).data;
    expect(data.components.postgres.state).toBe('ok');
    expect(data.components.redis.state).toBe('ok');
    expect(data.components.keycloak.state).toBe('ok');
    expect(data.components.meilisearch.state).toBe('down');
    expect(data.overall).toBe('degraded');
    expect(Object.keys(data.queues)).toEqual(
      expect.arrayContaining(['search-index', 'notifications', 'news-import']),
    );
    expect(JSON.stringify(body)).not.toMatch(/127\.0\.0\.1|password|secret/iu);
  });

  it('261: slow-query report lists normalized statements without parameter values', async () => {
    // A unique literal that must never show up in the report.
    await database.$queryRawUnsafe('SELECT pg_sleep(0.01)::text, $1::text', 'p27-' + suffix);
    const body: unknown = (await get('system/status', subjects.admin).expect(200)).body;
    const report = (
      body as {
        data: {
          slowQueries: {
            available: boolean;
            thresholdMs: number;
            items: { query: string; calls: number; meanMs: number }[];
          };
        };
      }
    ).data.slowQueries;
    expect(report.available).toBe(true);
    expect(report.thresholdMs).toBe(500);
    expect(report.items.length).toBeGreaterThan(0);
    expect(report.items.length).toBeLessThanOrEqual(10);
    for (const item of report.items) {
      expect(typeof item.query).toBe('string');
      expect(item.query.length).toBeLessThanOrEqual(300);
      expect(typeof item.calls).toBe('number');
      expect(typeof item.meanMs).toBe('number');
    }
    expect(JSON.stringify(report)).not.toContain('p27-' + suffix);
    expect(JSON.stringify(report)).not.toMatch(/pg_stat_statements/u);
  });
});
