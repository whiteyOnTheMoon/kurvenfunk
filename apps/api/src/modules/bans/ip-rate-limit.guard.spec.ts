import { ServiceUnavailableException, type ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import Redis from 'ioredis';

import type { IpIdentityService } from './ip-identity.service';
import { IpLimited, IP_RATE_LIMITS, type IpLimitCategory } from './ip-limited.decorator';
import { IpRateLimitGuard } from './ip-rate-limit.guard';

const redisEval = jest.fn<(...args: unknown[]) => Promise<number>>().mockResolvedValue(1);
const redisDisconnect = jest.fn();

jest.mock('ioredis', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({
    eval: (...args: unknown[]): Promise<number> => redisEval(...args) as Promise<number>,
    disconnect: redisDisconnect,
    status: 'wait',
  })),
}));

function context(method: string, category: IpLimitCategory | null): ExecutionContext {
  const request = { method, originalUrl: '/irrelevant-for-classification' } as Request;
  class RouteController {}
  const handler = (): void => undefined;
  if (category) IpLimited(category)(handler);
  return {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => handler,
    getClass: () => RouteController,
  } as unknown as ExecutionContext;
}

function setup(enabled = true) {
  const ip = {
    fromRequest: jest.fn<() => Promise<string | null>>().mockResolvedValue('203.0.113.22'),
  };
  const identity = {
    isConfigured: true,
    hash: jest.fn().mockReturnValue({ ipHash: 'a'.repeat(64), hashKeyVersion: 'v2' }),
  };
  const config = {
    get: (key: string, fallback?: string | number) => {
      if (key === 'IP_RATE_LIMIT_ENABLED') return enabled ? 'true' : 'false';
      if (key === 'REDIS_PASSWORD') return 'test-redis-secret';
      return fallback;
    },
    getOrThrow: () => 'test-redis-secret',
  } as unknown as ConfigService;

  const guard = new IpRateLimitGuard(
    identity as unknown as IpIdentityService,
    ip,
    config,
    new Reflector(),
  );
  return { guard, ip, identity };
}

// Prevent the ESM Prisma package from loading in CommonJS Jest unit suites.
jest.mock('@kurvenfunk/database', () => ({
  createPrismaClient: jest.fn(() => ({
    $disconnect: jest.fn().mockResolvedValue(undefined),
  })),
}));

describe('Task 182 – API IP rate limits', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    redisEval.mockResolvedValue(1);
  });

  it('classifies only by the resolved route handler, never by the request URL', async () => {
    const { guard } = setup();
    try {
      // URL spelling is irrelevant: Express routes case-insensitively, so a
      // URL-based check was bypassable with e.g. POST /API/V1/Threads/...
      await expect(guard.canActivate(context('POST', 'forum'))).resolves.toBe(true);
      expect(redisEval).toHaveBeenCalledTimes(1);
      expect((redisEval.mock.calls[0] as unknown[] | undefined)?.[2]).toContain(':forum:');
    } finally {
      guard.onModuleDestroy();
    }
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE', 'post'])(
    'limits %s on a marked route',
    async (method) => {
      const { guard } = setup();
      try {
        await expect(guard.canActivate(context(method, 'comments'))).resolves.toBe(true);
        expect(redisEval).toHaveBeenCalledTimes(1);
      } finally {
        guard.onModuleDestroy();
      }
    },
  );

  it.each([
    ['GET', 'comments'],
    ['HEAD', 'forum'],
    ['OPTIONS', 'reports'],
    ['POST', null],
    ['DELETE', null],
  ] as const)('does not throttle %s on route category %s', async (method, category) => {
    const { guard } = setup();
    try {
      await expect(guard.canActivate(context(method, category))).resolves.toBe(true);
      expect(redisEval).not.toHaveBeenCalled();
    } finally {
      guard.onModuleDestroy();
    }
  });

  it('lets a method-level category override the controller category', async () => {
    const { guard } = setup();
    class ForumController {}
    IpLimited('forum')(ForumController);
    const handler = (): void => undefined;
    IpLimited('reports')(handler);
    const reportContext = {
      switchToHttp: () => ({ getRequest: () => ({ method: 'POST' }) as Request }),
      getHandler: () => handler,
      getClass: () => ForumController,
    } as unknown as ExecutionContext;
    try {
      await guard.canActivate(reportContext);
      expect((redisEval.mock.calls[0] as unknown[] | undefined)?.[2]).toContain(':reports:');
    } finally {
      guard.onModuleDestroy();
    }
  });

  it('has documented per-minute thresholds and is off by default', async () => {
    expect(IP_RATE_LIMITS).toEqual({ comments: 30, forum: 30, reports: 10, search: 60 });
    const { guard, ip } = setup(false);
    try {
      await expect(guard.canActivate(context('POST', 'comments'))).resolves.toBe(true);
      expect(ip.fromRequest).not.toHaveBeenCalled();
      expect(redisEval).not.toHaveBeenCalled();
    } finally {
      guard.onModuleDestroy();
    }
  });

  it('counts trusted clients under HMAC keys without storing raw addresses', async () => {
    const { guard } = setup();
    try {
      await expect(guard.canActivate(context('POST', 'reports'))).resolves.toBe(true);
      expect(redisEval).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(redisEval.mock.calls)).not.toContain('203.0.113.22');
      expect(JSON.stringify(redisEval.mock.calls)).toContain('ip-write-rate:v1:v2:reports:');
      const calls = redisEval.mock.calls as unknown[][];
      expect(calls[0]?.[1]).toBe(1);
      expect(calls[0]?.[3]).toBe(60000);
    } finally {
      guard.onModuleDestroy();
    }
  });

  it('returns 429 on the first over-limit request and permits the threshold', async () => {
    const { guard } = setup();
    try {
      redisEval.mockResolvedValueOnce(30).mockResolvedValueOnce(31);
      await expect(guard.canActivate(context('POST', 'comments'))).resolves.toBe(true);
      const attempt = guard.canActivate(context('POST', 'comments'));
      await expect(attempt).rejects.toMatchObject({ status: 429 });
    } finally {
      guard.onModuleDestroy();
    }
  });

  it('fails closed if the socket is untrusted or CF header is absent', async () => {
    const { guard, ip } = setup();
    try {
      ip.fromRequest.mockResolvedValue(null);
      await expect(guard.canActivate(context('POST', 'comments'))).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      expect(redisEval).not.toHaveBeenCalled();
    } finally {
      guard.onModuleDestroy();
    }
  });

  it('fails closed if the HMAC key is missing', async () => {
    const { guard, identity } = setup();
    try {
      identity.isConfigured = false;
      await expect(guard.canActivate(context('POST', 'reports'))).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      expect(redisEval).not.toHaveBeenCalled();
    } finally {
      guard.onModuleDestroy();
    }
  });

  it('fails closed on Redis errors, never bypasses rate limits', async () => {
    const { guard } = setup();
    try {
      redisEval.mockRejectedValueOnce(new Error('private backend failure'));
      await expect(guard.canActivate(context('POST', 'reports'))).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
    } finally {
      guard.onModuleDestroy();
    }
  });

  it('reconnects in the background while refusing to queue unprotected writes', () => {
    const { guard } = setup();
    try {
      expect(Redis).toHaveBeenCalledWith(
        expect.objectContaining({
          lazyConnect: false,
          enableOfflineQueue: false,
          maxRetriesPerRequest: 1,
        }),
      );
    } finally {
      guard.onModuleDestroy();
    }
  });

  it('rejects requests while Redis is unavailable and enforces quotas after recovery', async () => {
    const { guard } = setup();
    const report = context('POST', 'reports');
    try {
      redisEval.mockRejectedValueOnce(new Error('synthetic Redis outage'));
      await expect(guard.canActivate(report)).rejects.toMatchObject({ status: 503 });
      redisEval.mockResolvedValueOnce(1).mockResolvedValueOnce(11);
      await expect(guard.canActivate(report)).resolves.toBe(true);
      await expect(guard.canActivate(report)).rejects.toMatchObject({ status: 429 });
    } finally {
      guard.onModuleDestroy();
    }
  });

  it('does not count public reads, including when Redis is unavailable', async () => {
    const { guard } = setup();
    try {
      redisEval.mockRejectedValue(new Error('Redis unavailable'));
      await expect(guard.canActivate(context('GET', 'comments'))).resolves.toBe(true);
      expect(redisEval).not.toHaveBeenCalled();
    } finally {
      guard.onModuleDestroy();
    }
  });

  it.each(['GET', 'HEAD'])('257: limits %s on the search route', async (method) => {
    const { guard } = setup();
    try {
      await expect(guard.canActivate(context(method, 'search'))).resolves.toBe(true);
      expect(redisEval).toHaveBeenCalledTimes(1);
      expect((redisEval.mock.calls[0] as unknown[] | undefined)?.[2]).toContain(':search:');
    } finally {
      guard.onModuleDestroy();
    }
  });

  it('257: returns 429 above 60 searches per minute', async () => {
    const { guard } = setup();
    try {
      redisEval.mockResolvedValueOnce(60).mockResolvedValueOnce(61);
      await expect(guard.canActivate(context('GET', 'search'))).resolves.toBe(true);
      await expect(guard.canActivate(context('GET', 'search'))).rejects.toMatchObject({
        status: 429,
      });
    } finally {
      guard.onModuleDestroy();
    }
  });
});
