import { timingSafeEqual } from 'node:crypto';

/**
 * Phase 29.272: process-wide request counters for the monitor. Counted on
 * the response `finish` event, so error responses from the exception filter
 * are included. Monotonic since process start; the monitor computes deltas.
 */
const counters = { requests: 0, serverErrors: 0, startedAt: new Date().toISOString() };

export function recordResponse(statusCode: number): void {
  counters.requests += 1;
  if (statusCode >= 500) counters.serverErrors += 1;
}

export function apiTraffic() {
  return { ...counters };
}

/** Constant-time comparison; an unset token disables the endpoint. */
export function monitoringTokenMatches(configured: string | undefined, given: unknown): boolean {
  if (!configured || typeof given !== 'string') return false;
  const expected = Buffer.from(configured);
  const actual = Buffer.from(given);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
