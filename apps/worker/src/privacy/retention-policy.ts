/**
 * Phase 26 (248, 249): retention periods agreed with the operator on
 * 2026-12-03. Legal review by the operator is pending; change only together
 * with docs/security/data-protection.md.
 */
const DAY_MS = 24 * 60 * 60 * 1000;

export const RETENTION = {
  /** IP hashes of ended IP blocks: 30 days after last use (end of block). */
  ipHashDays: 30,
  /** Ended cards, sanctions, their appeals and ended IP block stubs. */
  moderationDays: 2 * 365,
  /** Audit log entries. */
  auditDays: 3 * 365,
} as const;

export const PURGED_IP_HASH = 'PURGED';

export function cutoff(now: Date, days: number): Date {
  return new Date(now.getTime() - days * DAY_MS);
}
