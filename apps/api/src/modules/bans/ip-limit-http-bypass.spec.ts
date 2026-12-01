import { Controller, Get, type INestApplication, Post } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';

import type { IpIdentityService } from './ip-identity.service';
import { IpLimited } from './ip-limited.decorator';
import { IpRateLimitGuard } from './ip-rate-limit.guard';
import { TemporaryIpBlockGuard } from './temporary-ip-block.guard';
import type { TemporaryIpBlockService } from './temporary-ip-block.service';
import type { TrustedClientIpService } from './trusted-client-ip.service';

// In-memory stand-in for the Redis fixed-window counter.
const counters = new Map<string, number>();
jest.mock('ioredis', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({
    eval: (_script: string, _keys: number, key: string) => {
      const next = (counters.get(key) ?? 0) + 1;
      counters.set(key, next);
      return Promise.resolve(next);
    },
    disconnect: jest.fn(),
    status: 'wait',
  })),
}));

// Prevent the ESM Prisma package from loading in CommonJS Jest unit suites.
jest.mock('@kurvenfunk/database', () => ({
  createPrismaClient: jest.fn(() => ({
    $disconnect: jest.fn().mockResolvedValue(undefined),
  })),
}));

@Controller('threads')
@IpLimited('forum')
class DisposableThreadController {
  @Get(':id')
  read() {
    return { ok: true };
  }

  @Post(':id/posts')
  reply() {
    return { ok: true };
  }
}

/**
 * Regression for the case-insensitive routing bypass: Express routes
 * `/API/V1/Threads/...` to the same handler as `/api/v1/threads/...`, so
 * every spelling must share one quota and one IP-block check.
 */
describe('IP protection is independent of URL spelling (HTTP)', () => {
  let app: INestApplication<App>;
  const blocks = { findActive: jest.fn().mockResolvedValue(null) };

  beforeAll(async () => {
    const config = {
      get: (key: string, fallback?: string) =>
        ['IP_RATE_LIMIT_ENABLED', 'IP_TEMP_BLOCK_ENABLED'].includes(key) ? 'true' : fallback,
      getOrThrow: () => 'test-redis-secret',
    } as unknown as ConfigService;
    const trustedIp = {
      fromRequest: jest.fn().mockResolvedValue('203.0.113.50'),
    } as unknown as TrustedClientIpService;
    const identity = {
      isConfigured: true,
      hash: () => ({ ipHash: 'b'.repeat(64), hashKeyVersion: 'v1' }),
    } as unknown as IpIdentityService;
    const reflector = new Reflector();

    const moduleRef = await Test.createTestingModule({
      controllers: [DisposableThreadController],
      providers: [
        {
          provide: APP_GUARD,
          useValue: new TemporaryIpBlockGuard(
            trustedIp,
            blocks as unknown as TemporaryIpBlockService,
            config,
            reflector,
          ),
        },
        {
          provide: APP_GUARD,
          useValue: new IpRateLimitGuard(identity, trustedIp, config, reflector),
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('counts every spelling of a forum write against one shared quota', async () => {
    const spellings = [
      '/api/v1/threads/x/posts',
      '/API/V1/Threads/x/posts',
      '/Api/V1/THREADS/x/POSTS',
    ];

    for (let attempt = 0; attempt < 30; attempt += 1) {
      await request(app.getHttpServer())
        .post(spellings[attempt % spellings.length])
        .expect(201);
    }
    for (const spelling of spellings) {
      await request(app.getHttpServer()).post(spelling).expect(429);
    }
    expect(blocks.findActive).toHaveBeenCalledTimes(33);
  });

  it('enforces an active temporary IP block regardless of URL spelling', async () => {
    blocks.findActive.mockResolvedValueOnce({ id: 'block', expiresAt: null });
    await request(app.getHttpServer()).post('/API/V1/THREADS/x/posts').expect(403);
  });

  it('never limits reads', async () => {
    blocks.findActive.mockClear();
    await request(app.getHttpServer()).get('/API/V1/Threads/x').expect(200);
    expect(blocks.findActive).not.toHaveBeenCalled();
  });
});
