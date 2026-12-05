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
 * Phase 26 (250): self-service data export over HTTP with real auth and a
 * disposable database. Internal moderator notes never leave the platform.
 */
describe('Phase 26 – data export over HTTP with disposable PostgreSQL', () => {
  let app: INestApplication<App>;
  let database: DatabaseClient;
  let jwks: Server;
  let signingKey: KeyLike;
  const suffix = randomUUID().slice(0, 8);
  const subjects = { fan: 'p26-fan-' + suffix, other: 'p26-other-' + suffix };
  const ids = new Map<string, string>();
  const secretNote = 'p26-internal-note-' + suffix;
  const oldJwksUrl = process.env.KEYCLOAK_JWKS_URL;
  const tokens = new Map<string, string>();

  async function token(subject: string, email: string) {
    return new SignJWT({ email_verified: true, email })
      .setProtectedHeader({ alg: 'RS256', kid: 'p26-' + suffix })
      .setSubject(subject)
      .setIssuer(process.env.KEYCLOAK_ISSUER!)
      .setAudience(process.env.KEYCLOAK_AUDIENCE!)
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(signingKey);
  }
  const exportAs = (subject?: string) => {
    const call = request(app.getHttpServer()).get('/api/v1/privacy/me/export');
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
      throw new Error('P26_REQUIRES_DISPOSABLE_POSTGRES_REDIS');
    }
    const pair = await generateKeyPair('RS256');
    signingKey = pair.privateKey;
    const publicKey = await exportJWK(pair.publicKey);
    jwks = createServer((_req, res) => {
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          keys: [{ ...publicKey, kid: 'p26-' + suffix, use: 'sig', alg: 'RS256' }],
        }),
      );
    });
    await new Promise<void>((resolve) => jwks.listen(0, '127.0.0.1', resolve));
    process.env.KEYCLOAK_JWKS_URL =
      'http://127.0.0.1:' + (jwks.address() as AddressInfo).port + '/jwks';

    database = createPrismaClient();
    for (const [subject, nickname] of [
      [subjects.fan, 'p26fan' + suffix],
      [subjects.other, 'p26other' + suffix],
    ] as const) {
      const item = await database.user.create({
        data: {
          keycloakSubject: subject,
          nickname,
          onboardingCompleted: true,
          roleAssignments: { create: { role: 'USER' } },
          profile: { create: { displayName: nickname.toUpperCase(), bio: 'Bio ' + nickname } },
        },
        select: { id: true },
      });
      ids.set(subject, item.id);
    }
    await database.moderationCard.create({
      data: {
        userId: ids.get(subjects.fan)!,
        moderatorId: ids.get(subjects.other)!,
        type: 'YELLOW',
        reasonCode: 'SPAM',
        userMessage: 'Bitte keine Werbung.',
        moderatorNote: secretNote,
      },
    });
    await database.notificationPreference.create({
      data: {
        userId: ids.get(subjects.fan)!,
        type: 'SYSTEM',
        inAppEnabled: true,
        emailEnabled: false,
      },
    });

    tokens.set(subjects.fan, await token(subjects.fan, 'fan-' + suffix + '@example.org'));
    tokens.set(subjects.other, await token(subjects.other, 'other-' + suffix + '@example.org'));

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
        await database.moderationCard.deleteMany({ where: { userId: { in: userIds } } });
        await database.notificationPreference.deleteMany({ where: { userId: { in: userIds } } });
        await database.user.deleteMany({ where: { id: { in: userIds } } });
        await database.$disconnect();
      }
    } finally {
      if (jwks?.listening) await new Promise<void>((resolve) => jwks.close(() => resolve()));
      if (oldJwksUrl === undefined) delete process.env.KEYCLOAK_JWKS_URL;
      else process.env.KEYCLOAK_JWKS_URL = oldJwksUrl;
    }
  });

  it('250: requires authentication', async () => {
    await exportAs().expect(401);
  });

  it('250: exports own data as a download, without internal notes', async () => {
    const response = await exportAs(subjects.fan).expect(200);
    expect(response.headers['cache-control']).toContain('no-store');
    expect(response.headers['content-disposition']).toContain('attachment');

    const data = (
      response.body as {
        data: {
          format: string;
          account: { id: string; email: string; nickname: string; roles: { role: string }[] };
          profile: { displayName: string };
          notificationPreferences: { type: string; emailEnabled: boolean }[];
          moderation: {
            cardsReceived: { items: { type: string; userMessage: string }[]; truncated: boolean };
          };
        };
      }
    ).data;
    expect(data.format).toBe('kurvenfunk-data-export');
    expect(data.account).toMatchObject({
      id: ids.get(subjects.fan),
      email: 'fan-' + suffix + '@example.org',
      nickname: 'p26fan' + suffix,
    });
    expect(data.account.roles.map((r) => r.role)).toEqual(['USER']);
    expect(data.profile.displayName).toBe(('p26fan' + suffix).toUpperCase());
    expect(data.notificationPreferences).toEqual([
      expect.objectContaining({ type: 'SYSTEM', emailEnabled: false }),
    ]);
    expect(data.forumReadStates).toEqual({ items: [], truncated: false });
    expect(data.moderation.cardsReceived).toEqual({
      items: [expect.objectContaining({ type: 'YELLOW', userMessage: 'Bitte keine Werbung.' })],
      truncated: false,
    });

    const raw = JSON.stringify(response.body);
    expect(raw).not.toContain(secretNote);
    expect(raw).not.toContain(ids.get(subjects.other)!); // moderator identity
    expect(raw).not.toContain('p26other' + suffix);
    expect(raw).not.toContain(subjects.fan); // Keycloak subject stays internal
  });

  it('250: one export per user and cooldown window', async () => {
    const limited = await exportAs(subjects.fan).expect(429);
    expect(JSON.stringify(limited.body)).toContain('DATA_EXPORT_RATE_LIMITED');
    // Other users are not affected by someone else's cooldown.
    await exportAs(subjects.other).expect(200);
  });
});
