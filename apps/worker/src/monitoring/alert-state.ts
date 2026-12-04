import type { CheckResult, Severity } from './checks';

/**
 * Phase 29: decides which results become messages. One alert when a check
 * gets worse, a reminder while it stays bad, one recovery message when it
 * is ok again. Ok results never send anything on their own.
 */
export interface StoredState {
  severity: Severity;
  since: number;
  lastNotifiedAt: number;
}

export type AlertKind = 'alert' | 'reminder' | 'recovery';

export interface AlertDecision {
  kind: AlertKind;
  result: CheckResult;
  /** How long the check has been bad, for reminders and recoveries. */
  sinceMs: number;
}

const rank: Record<Severity, number> = { ok: 0, warn: 1, crit: 2 };

export function decide(
  result: CheckResult,
  previous: StoredState | null,
  now: number,
  reminderMs: number,
): { decision: AlertDecision | null; next: StoredState } {
  if (!previous) {
    const next = { severity: result.severity, since: now, lastNotifiedAt: now };
    return {
      decision: result.severity === 'ok' ? null : { kind: 'alert', result, sinceMs: 0 },
      next,
    };
  }
  if (result.severity === 'ok') {
    if (previous.severity === 'ok') return { decision: null, next: previous };
    return {
      decision: { kind: 'recovery', result, sinceMs: now - previous.since },
      next: { severity: 'ok', since: now, lastNotifiedAt: now },
    };
  }
  if (rank[result.severity] > rank[previous.severity]) {
    return {
      decision: { kind: 'alert', result, sinceMs: 0 },
      next: {
        severity: result.severity,
        since: previous.severity === 'ok' ? now : previous.since,
        lastNotifiedAt: now,
      },
    };
  }
  if (now - previous.lastNotifiedAt >= reminderMs) {
    return {
      decision: { kind: 'reminder', result, sinceMs: now - previous.since },
      next: { severity: result.severity, since: previous.since, lastNotifiedAt: now },
    };
  }
  // Same or lower (but still bad) severity: stay quiet, keep the start time.
  return {
    decision: null,
    next: {
      severity: result.severity,
      since: previous.since,
      lastNotifiedAt: previous.lastNotifiedAt,
    },
  };
}

function duration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${minutes % 60} min`;
}

const icon: Record<AlertKind | Severity, string> = {
  alert: '',
  reminder: '',
  recovery: '✅',
  ok: '✅',
  warn: '⚠️',
  crit: '🔴',
};

export function formatDecision(environment: string, decision: AlertDecision): string {
  const { kind, result, sinceMs } = decision;
  if (kind === 'recovery') {
    return `${icon.recovery} [${environment}] Wieder ok nach ${duration(sinceMs)}: ${result.summary}`;
  }
  const label = result.severity === 'crit' ? 'KRITISCH' : 'Warnung';
  const suffix = kind === 'reminder' ? ` (besteht seit ${duration(sinceMs)})` : '';
  return `${icon[result.severity]} [${environment}] ${label}: ${result.summary}${suffix}`;
}
