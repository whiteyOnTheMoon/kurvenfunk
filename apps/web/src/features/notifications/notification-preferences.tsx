'use client';

import { useEffect, useState } from 'react';

import { useAuth } from '../auth/auth-provider';
import {
  CHANNEL_LABELS,
  fetchPreferences,
  PREFERENCE_CHANNELS,
  PREFERENCE_LABELS,
  savePreferences,
  type NotificationPreference,
  type PreferenceChannel,
} from './notification-preferences-feed';
import styles from './notification-preferences.module.css';

/** Per-type channel choice; moderation and sanction messages stay mandatory. */
export function NotificationPreferences({ apiUrl }: { apiUrl: string }) {
  const { token } = useAuth();
  const [loaded, setLoaded] = useState<{ token: string; items: NotificationPreference[] } | null>(
    null,
  );
  const [draft, setDraft] = useState<NotificationPreference[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    if (!token) return () => abort.abort();
    fetchPreferences(apiUrl, token, abort.signal)
      .then((items) => {
        if (abort.signal.aborted) return;
        setLoaded({ token, items });
        setDraft(items);
        setFailed(false);
      })
      .catch(() => {
        if (!abort.signal.aborted) setFailed(true);
      });
    return () => abort.abort();
  }, [apiUrl, token]);

  // Never show another account's choices after a token change.
  const items = loaded?.token === token ? draft : null;

  if (failed) {
    return (
      <p className={styles.error} role="alert">
        Deine Benachrichtigungseinstellungen konnten nicht geladen werden.
      </p>
    );
  }
  if (!items) {
    return (
      <p className={styles.status} role="status">
        Einstellungen werden geladen …
      </p>
    );
  }

  const editable = items.filter((item) => !item.locked);
  const locked = items.filter((item) => item.locked);
  const dirty =
    !!loaded &&
    editable.some(
      (item) =>
        loaded.items.find((original) => original.type === item.type)?.channel !== item.channel,
    );

  function choose(type: string, channel: PreferenceChannel) {
    setMessage(null);
    setDraft((current) =>
      current ? current.map((item) => (item.type === type ? { ...item, channel } : item)) : current,
    );
  }

  async function save() {
    if (!token || !items || saving) return;
    const ownerToken = token;
    setSaving(true);
    setMessage(null);
    try {
      const saved = await savePreferences(apiUrl, ownerToken, items);
      setLoaded({ token: ownerToken, items: saved });
      setDraft(saved);
      setMessage({ ok: true, text: 'Deine Einstellungen wurden gespeichert.' });
    } catch {
      setMessage({ ok: false, text: 'Die Einstellungen konnten nicht gespeichert werden.' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={styles.wrapper}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <ul className={styles.list}>
          {editable.map((item) => (
            <li key={item.type} className={styles.row}>
              <label htmlFor={'notification-pref-' + item.type}>
                {PREFERENCE_LABELS[item.type]}
              </label>
              <select
                id={'notification-pref-' + item.type}
                value={item.channel}
                onChange={(event) => choose(item.type, event.target.value as PreferenceChannel)}
              >
                {PREFERENCE_CHANNELS.map((channel) => (
                  <option key={channel} value={channel}>
                    {CHANNEL_LABELS[channel]}
                  </option>
                ))}
              </select>
            </li>
          ))}
        </ul>
        <div className={styles.actions}>
          <button type="submit" className={styles.save} disabled={!dirty || saving}>
            {saving ? 'Wird gespeichert …' : 'Einstellungen speichern'}
          </button>
          {message ? (
            <span
              role={message.ok ? 'status' : 'alert'}
              className={message.ok ? styles.ok : styles.error}
            >
              {message.text}
            </span>
          ) : null}
        </div>
      </form>

      <h3 className={styles.subheading}>Immer aktiv</h3>
      <p className={styles.hint}>
        Moderations- und Sicherheitsnachrichten erhältst du immer in der App und per E-Mail.
      </p>
      <ul className={styles.list}>
        {locked.map((item) => (
          <li key={item.type} className={styles.row}>
            <span>{PREFERENCE_LABELS[item.type]}</span>
            <span className={styles.locked}>{CHANNEL_LABELS.IN_APP_EMAIL} · verpflichtend</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
