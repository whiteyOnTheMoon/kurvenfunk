import { SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';

/** Per-minute quotas per verified client network (Task 182, 257). */
export const IP_RATE_LIMITS = {
  comments: 30,
  forum: 30,
  reports: 10,
  search: 60,
} as const;

export type IpLimitCategory = keyof typeof IP_RATE_LIMITS;

/**
 * Phase 26.257: categories whose safe reads (GET/HEAD) are rate limited too.
 * Every other category only limits writes. Temporary IP blocks always apply
 * to writes only, a blocked network can keep reading and searching.
 */
export const IP_READ_LIMITED_CATEGORIES: ReadonlySet<IpLimitCategory> = new Set(['search']);

export const IP_LIMIT_CATEGORY_METADATA_KEY = 'kurvenfunk:ip-limit-category';

const IP_LIMITED_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const IP_READ_METHODS = new Set(['GET', 'HEAD']);

/**
 * Marks community write routes for IP rate limits and temporary IP blocks.
 *
 * The category is bound to the resolved route handler, never derived from the
 * request URL. URL matching diverged from Express routing (case-insensitive
 * by default), which let e.g. `POST /API/V1/Threads/...` skip both guards.
 *
 * May be applied to a controller class. Read-only methods are only limited
 * for categories in IP_READ_LIMITED_CATEGORIES and only when the caller asks
 * for reads. A method-level decorator overrides the class-level category.
 */
export const IpLimited = (category: IpLimitCategory) =>
  SetMetadata(IP_LIMIT_CATEGORY_METADATA_KEY, category);

export function ipLimitCategoryFor(
  reflector: Reflector,
  context: ExecutionContext,
  method: string,
  options: { includeReads?: boolean } = {},
): IpLimitCategory | null {
  const upper = method.toUpperCase();
  const write = IP_LIMITED_METHODS.has(upper);
  if (!write && !(options.includeReads && IP_READ_METHODS.has(upper))) return null;

  const category = reflector.getAllAndOverride<IpLimitCategory | undefined>(
    IP_LIMIT_CATEGORY_METADATA_KEY,
    [context.getHandler(), context.getClass()],
  );

  if (category === undefined || !Object.hasOwn(IP_RATE_LIMITS, category)) return null;
  return write || IP_READ_LIMITED_CATEGORIES.has(category) ? category : null;
}
