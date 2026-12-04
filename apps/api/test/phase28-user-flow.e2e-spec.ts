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
 * Phase 28 (265/267/270): the user flow after Keycloak over HTTP with a
 * disposable PostgreSQL/Redis: unverified e-mail is rejected → first login
 * creates the account → nickname → club → personalised startpage with club
 * news first → comment → club change → neutral change. Registration, the
 * verification mail and password reset are Keycloak pages; they are covered
 * by the browser test against a real Keycloak (token-refresh-browser.yml).
 */
describe('Phase 28 – user flow from first login to personalised startpage', () => {
  let app: INestApplication<App>;
  let database: DatabaseClient;
  let jwks: Server;
  let signingKey: KeyLike;
  const suffix = randomUUID().slice(0, 8);
  const subject = randomUUID();
  const otherSubject = randomUUID();
  const clubs = { home: '', rival: '' };
  const articles = { home: '', rival: '', league: '' };
  const competitionSlug = 'austrian-bundesliga';
  let savedJwks: string | undefined;

  const http = () => request(app.getHttpServer());

  async function token(sub: string, emailVerified = true) {
    return new SignJWT({ email_verified: emailVerified })
      .setProtectedHeader({ alg: 'RS256', kid: 'p28u-' + suffix })
      .setSubject(sub)
      .setIssuer(process.env.KEYCLOAK_ISSUER!)
      .setAudience(process.env.KEYCLOAK_AUDIENCE!)
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(signingKey);
  }

  async function startpage(bearer: string) {
    const response = await http()
      .get('/api/v1/articles/startpage')
      .set('Authorization', 'Bearer ' + bearer)
      .expect(200);
    return (
      response.body as {
        data: {
          variant: 'CLUB' | 'NEUTRAL';
          favoriteClub: { id: string } | null;
          articles: Array<{ id: string }>;
        };
      }
    ).data;
  }

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? '');
    if (
      process.env.API_E2E_ISOLATED !== 'true' ||
      url.hostname !== '127.0.0.1' ||
      url.pathname !== '/kurvenfunk_e2e' ||
      process.env.REDIS_HOST !== '127.0.0.1'
    ) {
      throw new Error('P28U_REQUIRES_DISPOSABLE_POSTGRES_REDIS');
    }
    const pair = await generateKeyPair('RS256');
    signingKey = pair.privateKey;
    const publicKey = await exportJWK(pair.publicKey);
    jwks = createServer((_req, res) => {
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          keys: [{ ...publicKey, kid: 'p28u-' + suffix, use: 'sig', alg: 'RS256' }],
        }),
      );
    });
    await new Promise<void>((resolve) => jwks.listen(0, '127.0.0.1', resolve));
    savedJwks = process.env.KEYCLOAK_JWKS_URL;
    process.env.KEYCLOAK_JWKS_URL =
      'http://127.0.0.1:' + (jwks.address() as AddressInfo).port + '/jwks';

    database = createPrismaClient();
    const competition = await database.competition.upsert({
      where: { slug: competitionSlug },
      update: {},
      create: { name: 'Bundesliga', slug: competitionSlug, type: 'LEAGUE' },
      select: { id: true },
    });
    for (const key of ['home', 'rival'] as const) {
      clubs[key] = (
        await database.club.create({
          data: {
            name: `P28 ${key} ${suffix}`,
            slug: `p28-${key}-${suffix}`,
            color1Hex: key === 'home' ? '#00663A' : '#7A1B2D',
            color1Rgba: key === 'home' ? 'rgba(0, 102, 58, 1)' : 'rgba(122, 27, 45, 1)',
          },
          select: { id: true },
        })
      ).id;
    }
    // The rival and league articles are newer: only personalisation can put
    // the home club's article first.
    const now = Date.now();
    const article = (key: keyof typeof articles, minutesAgo: number, clubId?: string) =>
      database.article.create({
        data: {
          title: `P28 ${key} ${suffix}`,
          slug: `p28-${key}-${suffix}`,
          status: 'PUBLISHED',
          publishedAt: new Date(now - minutesAgo * 60_000),
          competitionId: competition.id,
          content: { type: 'doc', content: [] },
          ...(clubId ? { clubs: { create: { clubId } } } : {}),
        },
        select: { id: true },
      });
    articles.home = (await article('home', 30, clubs.home)).id;
    articles.rival = (await article('rival', 2, clubs.rival)).id;
    articles.league = (await article('league', 1)).id;
    await database.user.create({
      data: {
        keycloakSubject: otherSubject,
        nickname: 'P28Taken' + suffix,
        onboardingCompleted: true,
        fanPreference: 'NEUTRAL',
        roleAssignments: { create: { role: 'USER' } },
      },
    });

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
      if (jwks?.listening) await new Promise<void>((resolve) => jwks.close(() => resolve()));
      if (savedJwks === undefined) delete process.env.KEYCLOAK_JWKS_URL;
      else process.env.KEYCLOAK_JWKS_URL = savedJwks;
    }
  });

  it('270/265/267: verification gate, onboarding, club startpage, club and neutral change', async () => {
    // Verification: an unverified e-mail identity cannot use the API.
    await http()
      .get('/api/v1/auth/me')
      .set('Authorization', 'Bearer ' + (await token(subject, false)))
      .expect(401);
    expect(await database.user.count({ where: { keycloakSubject: subject } })).toBe(0);

    // First verified login creates the account, onboarding still open.
    const bearer = await token(subject);
    const me = await http()
      .get('/api/v1/auth/me')
      .set('Authorization', 'Bearer ' + bearer)
      .expect(200);
    expect((me.body as { data: { onboardingCompleted: boolean } }).data.onboardingCompleted).toBe(
      false,
    );

    // Nickname: a taken name is reported, a free one accepted.
    const taken = await http()
      .get('/api/v1/onboarding/nickname/availability')
      .query({ nickname: 'P28Taken' + suffix })
      .set('Authorization', 'Bearer ' + bearer)
      .expect(200);
    expect((taken.body as { data: { available: boolean } }).data.available).toBe(false);
    const nickname = 'P28Fan' + suffix;
    const free = await http()
      .get('/api/v1/onboarding/nickname/availability')
      .query({ nickname })
      .set('Authorization', 'Bearer ' + bearer)
      .expect(200);
    expect((free.body as { data: { available: boolean } }).data.available).toBe(true);

    // Club selection completes onboarding.
    await http()
      .patch('/api/v1/onboarding/complete')
      .set('Authorization', 'Bearer ' + bearer)
      .send({ nickname, fanPreference: 'CLUB', favoriteClubId: clubs.home })
      .expect(200);
    const completed = await http()
      .get('/api/v1/auth/me')
      .set('Authorization', 'Bearer ' + bearer)
      .expect(200);
    expect(completed.body).toMatchObject({
      data: { onboardingCompleted: true, favoriteClubId: clubs.home },
    });

    // Club theme: the web derives it from the club's colours.
    const club = await http().get(`/api/v1/clubs/p28-home-${suffix}`).expect(200);
    expect(club.body).toMatchObject({ data: { id: clubs.home, color1Hex: '#00663A' } });

    // Personalised startpage: the older home-club article is first.
    const personal = await startpage(bearer);
    expect(personal.variant).toBe('CLUB');
    expect(personal.favoriteClub?.id).toBe(clubs.home);
    expect(personal.articles[0].id).toBe(articles.home);
    const neutralView = await http().get('/api/v1/articles/startpage/neutral').expect(200);
    const neutralIds = (neutralView.body as { data: { articles: Array<{ id: string }> } }).data
      .articles;
    expect(neutralIds[0].id).not.toBe(articles.home);

    // Comment after onboarding.
    await http()
      .post(`/api/v1/articles/${articles.league}/comments`)
      .set('Authorization', 'Bearer ' + bearer)
      .send({ body: 'Mein erster Kommentar nach dem Onboarding.' })
      .expect(201);

    // Club change: the rival's article moves to the top.
    await http()
      .patch('/api/v1/profiles/me/fan-preference')
      .set('Authorization', 'Bearer ' + bearer)
      .send({ fanPreference: 'CLUB', favoriteClubId: clubs.rival })
      .expect(200);
    const switched = await startpage(bearer);
    expect(switched.favoriteClub?.id).toBe(clubs.rival);
    expect(switched.articles[0].id).toBe(articles.rival);

    // Neutral change: no club, standard theme, neutral feed.
    await http()
      .patch('/api/v1/profiles/me/fan-preference')
      .set('Authorization', 'Bearer ' + bearer)
      .send({ fanPreference: 'NEUTRAL', favoriteClubId: null })
      .expect(200);
    const neutral = await startpage(bearer);
    expect(neutral.variant).toBe('NEUTRAL');
    expect(neutral.favoriteClub).toBeNull();
    const after = await http()
      .get('/api/v1/auth/me')
      .set('Authorization', 'Bearer ' + bearer)
      .expect(200);
    expect((after.body as { data: { favoriteClubId: string | null } }).data.favoriteClubId).toBe(
      null,
    );

    // A preference pointing at an unknown club is rejected.
    await http()
      .patch('/api/v1/profiles/me/fan-preference')
      .set('Authorization', 'Bearer ' + bearer)
      .send({ fanPreference: 'CLUB', favoriteClubId: randomUUID() })
      .expect((response) => expect([400, 404]).toContain(response.status));
  });
});
