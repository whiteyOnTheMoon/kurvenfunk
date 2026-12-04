'use client';

import { useEffect, useState } from 'react';

import { useAuth } from '../../auth/auth-provider';

export type AdminResource<T> =
  | { kind: 'loading' }
  | { kind: 'forbidden' }
  | { kind: 'error'; status: number | null; code: string | null }
  | { kind: 'ready'; data: T };

/**
 * Phase 25: authenticated GET of an admin endpoint. `path` null means "nothing
 * to load yet". Stale responses (path or token changed) are ignored.
 */
export function useAdminResource<T>(
  apiUrl: string,
  path: string | null,
  reload = 0,
): AdminResource<T> {
  const { token, initialized, authenticated } = useAuth();
  const [result, setResult] = useState<{ key: string; value: AdminResource<T> } | null>(null);
  const key = path && token ? `${reload}:${token}:${path}` : null;

  useEffect(() => {
    if (!initialized || !authenticated || !token || !path || !key) return;
    const controller = new AbortController();
    fetch(`${apiUrl}/api/v1/${path}`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        if (response.status === 401 || response.status === 403) {
          setResult({ key, value: { kind: 'forbidden' } });
          return;
        }
        const body = (await response.json().catch(() => null)) as {
          data?: T;
          error?: { code?: string };
          code?: string;
        } | null;
        if (!response.ok || !body || body.data === undefined) {
          setResult({
            key,
            value: {
              kind: 'error',
              status: response.status,
              code: body?.error?.code ?? body?.code ?? null,
            },
          });
          return;
        }
        setResult({ key, value: { kind: 'ready', data: body.data } });
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setResult({ key, value: { kind: 'error', status: null, code: null } });
        }
      });
    return () => controller.abort();
  }, [apiUrl, authenticated, initialized, key, path, token]);

  return result && result.key === key ? result.value : { kind: 'loading' };
}

const dateTime = new Intl.DateTimeFormat('de-AT', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Europe/Vienna',
});

export function formatDateTime(value: string | null | undefined) {
  return value ? dateTime.format(new Date(value)) : '–';
}

export const STATUS_LABELS: Record<string, string> = {
  ACTIVE: 'Aktiv',
  LIMITED: 'Eingeschränkt',
  BANNED: 'Gesperrt',
};

export const ROLE_LABELS: Record<string, string> = {
  USER: 'User',
  TRUSTED_USER: 'Vertrauenswürdig',
  MODERATOR: 'Moderation',
  EDITOR: 'Redaktion',
  ADMIN: 'Admin',
  SUPERADMIN: 'Superadmin',
};
