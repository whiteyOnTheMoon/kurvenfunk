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
 * Phase 26 (251): self-service account deletion over HTTP with a disposable
 * database and a fake Keycloak (JWKS, service-account token, admin DELETE).
 */
describe('Phase 26 – account deletion over HTTP with disposable PostgreSQL', () => {
  let app: INestApplication<App>;
  let database: DatabaseClient;
  let keycloak: Server;
  let signingKey: KeyLike;
  let keycloakFails = false;
  const deletedSubjects: string[] = [];
  const suffix = randomUUID().slice(0, 8);
  const subjects = {
    fan: randomUUID(),
    moderator: randomUUID(),
  };
  const ids = new Map<string, string>();
  const tokens = new Map<string, string>();
  const auditIds: string[] = [];
  const saved = Object.fromEntries(
    [
      'KEYCLOAK_JWKS_URL',
      'KEYCLOAK_ADMIN_INTERNAL_URL',
      'KEYCLOAK_REVOKER_CLIENT_ID',
      'KEYCLOAK_REVOKER_CLIENT_SECRET',
    ].map((name) => [name, process.env[name]]),
  );

  async function token(subject: string) {
    return new SignJWT({ email_verified: true })
      .setProtectedHeader({ alg: 'RS256', kid: 'p26d-' + suffix })
      .setSubject(subject)
      .setIssuer(process.env.KEYCLOAK_ISSUER!)
      .setAudience(process.env.KEYCLOAK_AUDIENCE!)
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(signingKey);
  }
  const deletion = (subject: string, confirmation: string) =>
    request(app.getHttpServer())
      .post('/api/v1/privacy/me/deletion')
      .set('Authorization', 'Bearer ' + tokens.get(subject)!)
      .send({ confirmation });

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? '');
    if (
      process.env.API_E2E_ISOLATED !== 'true' ||
      url.hostname !== '127.0.0.1' ||
      url.pathname !== '/kurvenfunk_e2e' ||
      process.env.REDIS_HOST !== '127.0.0.1'
    ) {
      throw new Error('P26D_REQUIRES_DISPOSABLE_POSTGRES_REDIS');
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
            keys: [{ ...publicKey, kid: 'p26d-' + suffix, use: 'sig', alg: 'RS256' }],
          }),
        );
        return;
      }
      if (req.method === 'POST' && path.endsWith('/protocol/openid-connect/token')) {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ access_token: 'service-token' }));
        return;
      }
      const match = /^\/admin\/realms\/kurvenfunk\/users\/([^/]+)$/.exec(path);
      if (req.method === 'DELETE' && match) {
        if (keycloakFails || req.headers.authorization !== 'Bearer service-token') {
          res.statusCode = 500;
          res.end();
          return;
        }
        deletedSubjects.push(decodeURIComponent(match[1]));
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
    process.env.KEYCLOAK_REVOKER_CLIENT_ID = 'p26d-revoker';
    process.env.KEYCLOAK_REVOKER_CLIENT_SECRET = 'p26d-secret';

    database = createPrismaClient();
    for (const [subject, role, nickname] of [
      [subjects.fan, 'USER', 'P26Del' + suffix],
      [subjects.moderator, 'MODERATOR', 'P26DelMod' + suffix],
    ] as const) {
      const item = await database.user.create({
        data: {
          keycloakSubject: subject,
          nickname,
          onboardingCompleted: true,
          fanPreference: 'NEUTRAL',
          roleAssignments: { create: { role } },
          profile: { create: { displayName: 'Anzeige ' + nickname, bio: 'Privat' } },
          notificationPreferences: {
            create: { type: 'SYSTEM', inAppEnabled: true, emailEnabled: true },
          },
        },
        select: { id: true },
      });
      ids.set(subject, item.id);
      tokens.set(subject, await token(subject));
    }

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
        const userIds = [...ids.values()];
        const audit = await database.auditLog.findMany({
          where: { targetUserId: { in: userIds } },
          select: { id: true },
        });
        auditIds.push(...audit.map((row) => row.id));
        await database.auditLog.deleteMany({ where: { id: { in: auditIds } } });
        await database.notificationPreference.deleteMany({ where: { userId: { in: userIds } } });
        await database.user.deleteMany({ where: { id: { in: userIds } } });
        await database.$disconnect();
      }
    } finally {
      if (keycloak?.listening)
        await new Promise<void>((resolve) => keycloak.close(() => resolve()));
      for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });

  it('251: rejects a wrong confirmation and malformed bodies', async () => {
    const wrong = await deletion(subjects.fan, 'jemand-anderes').expect(403);
    expect(JSON.stringify(wrong.body)).toContain('ACCOUNT_DELETION_CONFIRMATION_MISMATCH');
    await request(app.getHttpServer())
      .post('/api/v1/privacy/me/deletion')
      .set('Authorization', 'Bearer ' + tokens.get(subjects.fan)!)
      .send({ confirmation: 'x', extra: true })
      .expect(400);
    await request(app.getHttpServer()).post('/api/v1/privacy/me/deletion').expect(401);
  });

  it('251: staff accounts cannot delete themselves', async () => {
    const response = await deletion(subjects.moderator, 'p26delmod' + suffix).expect(409);
    expect(JSON.stringify(response.body)).toContain('ACCOUNT_DELETION_STAFF_ROLE');
  });

  it('251: nothing changes when Keycloak refuses the deletion', async () => {
    keycloakFails = true;
    try {
      await deletion(subjects.fan, 'P26Del' + suffix).expect(503);
    } finally {
      keycloakFails = false;
    }
    const user = await database.user.findUniqueOrThrow({
      where: { id: ids.get(subjects.fan)! },
      select: { keycloakSubject: true, nickname: true, deletedAt: true, profile: true },
    });
    expect(user).toMatchObject({ keycloakSubject: subjects.fan, deletedAt: null });
    expect(user.profile).not.toBeNull();
  });

  it('251: deletes identity and personal data, keeps an anonymous tombstone', async () => {
    const response = await deletion(subjects.fan, 'p26del' + suffix).expect(201);
    expect((response.body as { data: unknown }).data).toEqual({ deleted: true });
    expect(deletedSubjects).toEqual([subjects.fan]);

    const userId = ids.get(subjects.fan)!;
    const user = await database.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        keycloakSubject: true,
        nickname: true,
        fanPreference: true,
        deletedAt: true,
        profile: true,
        roleAssignments: true,
        notificationPreferences: true,
      },
    });
    expect(user.keycloakSubject).toMatch(/^deleted:[0-9a-f]{64}$/);
    expect(user.keycloakSubject).not.toContain(subjects.fan);
    expect(user).toMatchObject({
      nickname: null,
      fanPreference: 'UNSET',
      profile: null,
      roleAssignments: [],
      notificationPreferences: [],
    });
    expect(user.deletedAt).toBeInstanceOf(Date);

    const audit = await database.auditLog.findMany({
      where: { targetUserId: userId, action: 'ACCOUNT_DELETED' },
      select: { actorUserId: true, reason: true, metadata: true },
    });
    expect(audit).toEqual([{ actorUserId: userId, reason: null, metadata: null }]);
  });

  it('251: a still valid token cannot re-create the deleted account', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/profiles/me')
      .set('Authorization', 'Bearer ' + tokens.get(subjects.fan)!)
      .expect(401);
    expect(JSON.stringify(response.body)).toContain('ACCOUNT_DELETED');
    expect(await database.user.count({ where: { keycloakSubject: subjects.fan } })).toBe(0);
  });
});
