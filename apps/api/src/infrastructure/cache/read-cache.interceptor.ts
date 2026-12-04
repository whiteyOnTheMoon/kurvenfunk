import {
  applyDecorators,
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  SetMetadata,
  UseInterceptors,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { from, type Observable, of, switchMap, tap } from 'rxjs';

import { ReadCacheService, type ReadCacheNamespace } from './read-cache.service';

const CACHED = 'kurvenfunk:read-cache:cached';
const INVALIDATES = 'kurvenfunk:read-cache:invalidates';

interface CachedRoute {
  namespace: ReadCacheNamespace;
  ttlSeconds: number;
}

function canonicalRequest(request: Request): string {
  const url = new URL(request.originalUrl, 'http://cache.local');
  const query = [...url.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b));
  return url.pathname.toLowerCase() + '?' + new URLSearchParams(query).toString();
}

@Injectable()
export class ReadCacheInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly cache: ReadCacheService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<Request>();
    const response = context.switchToHttp().getResponse<Response>();
    const targets = [context.getHandler(), context.getClass()];

    if (request.method === 'GET') {
      const route = this.reflector.getAllAndOverride<CachedRoute | undefined>(CACHED, targets);
      if (!route) return next.handle();
      return from(
        this.cache.getOrLoad(
          route.namespace,
          canonicalRequest(request),
          route.ttlSeconds,
          () =>
            new Promise<unknown>((resolve, reject) => {
              next.handle().subscribe({ next: resolve, error: reject });
            }),
        ),
      ).pipe(
        tap((result) => response.setHeader('X-Read-Cache', result.hit ? 'hit' : 'miss')),
        switchMap((result) => of(result.value)),
      );
    }

    const namespace = this.reflector.getAllAndOverride<ReadCacheNamespace | undefined>(
      INVALIDATES,
      targets,
    );
    if (!namespace) return next.handle();
    return next
      .handle()
      .pipe(
        switchMap((value: unknown) =>
          from(this.cache.invalidate(namespace)).pipe(switchMap(() => of(value))),
        ),
      );
  }
}

/**
 * Caches a public GET response for every caller alike. Only for routes whose
 * result never depends on the user, cookies or headers; the key is the
 * normalized path plus sorted query.
 */
export const ReadCached = (namespace: ReadCacheNamespace, ttlSeconds: number) =>
  applyDecorators(
    SetMetadata(CACHED, { namespace, ttlSeconds } satisfies CachedRoute),
    UseInterceptors(ReadCacheInterceptor),
  );

/** Every successful non-GET request of the controller/handler bumps the namespace. */
export const InvalidatesReadCache = (namespace: ReadCacheNamespace) =>
  applyDecorators(SetMetadata(INVALIDATES, namespace), UseInterceptors(ReadCacheInterceptor));
