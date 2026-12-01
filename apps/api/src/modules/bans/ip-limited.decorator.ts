import { SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';

/** Per-minute write quotas per verified client network (Task 182). */
export const IP_RATE_LIMITS = {
  comments: 30,
  forum: 30,
  reports: 10,
} as const;

export type IpLimitCategory = keyof typeof IP_RATE_LIMITS;

export const IP_LIMIT_CATEGORY_METADATA_KEY = 'kurvenfunk:ip-limit-category';

const IP_LIMITED_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Marks community write routes for IP rate limits and temporary IP blocks.
 *
 * The category is bound to the resolved route handler, never derived from the
 * request URL. URL matching diverged from Express routing (case-insensitive
 * by default), which let e.g. `POST /API/V1/Threads/...` skip both guards.
 *
 * May be applied to a controller class; read-only methods are never limited.
 * A method-level decorator overrides the class-level category.
 */
export const IpLimited = (category: IpLimitCategory) =>
  SetMetadata(IP_LIMIT_CATEGORY_METADATA_KEY, category);

export function ipLimitCategoryFor(
  reflector: Reflector,
  context: ExecutionContext,
  method: string,
): IpLimitCategory | null {
  if (!IP_LIMITED_METHODS.has(method.toUpperCase())) return null;

  const category = reflector.getAllAndOverride<IpLimitCategory | undefined>(
    IP_LIMIT_CATEGORY_METADATA_KEY,
    [context.getHandler(), context.getClass()],
  );

  return category !== undefined && Object.hasOwn(IP_RATE_LIMITS, category) ? category : null;
}
