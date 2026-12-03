export const PREFERENCE_CHANNELS = ['IN_APP', 'IN_APP_EMAIL', 'OFF'] as const;
export type PreferenceChannel = (typeof PREFERENCE_CHANNELS)[number];

export interface NotificationPreference {
  type: string;
  channel: PreferenceChannel;
  locked: boolean;
}

/** User-facing labels; unknown future types are hidden rather than guessed. */
export const PREFERENCE_LABELS: Record<string, string> = {
  COMMENT_REPLY: 'Antworten auf meine Kommentare',
  THREAD_REPLY: 'Neue Beiträge in abonnierten Diskussionen',
  APPEAL: 'Status meiner Einsprüche',
  SYSTEM: 'Mitteilungen von Kurvenfunk',
  YELLOW_CARD: 'Gelbe Karte',
  BLUE_CARD: 'Blaue Karte',
  RED_CARD: 'Rote Karte',
  LIMITED: 'Account-Einschränkung',
  BAN: 'Account-Sperre',
};

export const CHANNEL_LABELS: Record<PreferenceChannel, string> = {
  IN_APP: 'In der App',
  IN_APP_EMAIL: 'In der App + E-Mail',
  OFF: 'Aus',
};

export function parsePreferences(payload: unknown): NotificationPreference[] {
  const items = (payload as { data?: { items?: unknown } } | null)?.data?.items;
  if (!Array.isArray(items)) throw new Error('NOTIFICATION_PREFERENCES_INVALID');
  return items
    .map((item: unknown) => {
      const row = item as Partial<NotificationPreference> | null;
      if (
        !row ||
        typeof row.type !== 'string' ||
        typeof row.locked !== 'boolean' ||
        !PREFERENCE_CHANNELS.includes(row.channel as PreferenceChannel)
      ) {
        throw new Error('NOTIFICATION_PREFERENCES_INVALID');
      }
      return { type: row.type, channel: row.channel as PreferenceChannel, locked: row.locked };
    })
    .filter((row) => row.type in PREFERENCE_LABELS);
}

function endpoint(apiUrl: string) {
  return apiUrl.replace(/\/$/, '') + '/api/v1/notifications/preferences';
}

export async function fetchPreferences(
  apiUrl: string,
  token: string,
  signal?: AbortSignal,
): Promise<NotificationPreference[]> {
  if (!token) throw new Error('NOTIFICATION_AUTH_REQUIRED');
  const response = await fetch(endpoint(apiUrl), {
    headers: { Authorization: 'Bearer ' + token },
    cache: 'no-store',
    signal,
  });
  if (!response.ok) throw new Error('NOTIFICATION_PREFERENCES_FAILED');
  return parsePreferences(await response.json());
}

/** Sends only editable types; locked moderation types are never submitted. */
export async function savePreferences(
  apiUrl: string,
  token: string,
  preferences: NotificationPreference[],
): Promise<NotificationPreference[]> {
  if (!token) throw new Error('NOTIFICATION_AUTH_REQUIRED');
  const items = preferences
    .filter((item) => !item.locked)
    .map(({ type, channel }) => ({ type, channel }));
  const response = await fetch(endpoint(apiUrl), {
    method: 'PUT',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    cache: 'no-store',
    body: JSON.stringify({ items }),
  });
  if (!response.ok) throw new Error('NOTIFICATION_PREFERENCES_SAVE_FAILED');
  return parsePreferences(await response.json());
}
