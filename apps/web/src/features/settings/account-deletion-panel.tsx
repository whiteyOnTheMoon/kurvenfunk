'use client';

import { Alert, Button, Field, Input } from '@kurvenfunk/ui';
import { useState } from 'react';

import { useAuth } from '../auth/auth-provider';
import styles from './user-settings-page.module.css';

interface AccountDeletionPanelProps {
  apiUrl: string;
  nickname: string | null;
}

const FALLBACK_CONFIRMATION = 'LÖSCHEN';

const MESSAGES: Record<string, string> = {
  ACCOUNT_DELETION_STAFF_ROLE:
    'Accounts mit Team-Rolle können nicht selbst gelöscht werden. Bitte wende dich an die Administration.',
  ACCOUNT_DELETION_CONFIRMATION_MISMATCH:
    'Die Bestätigung stimmt nicht mit deinem Nickname überein.',
};

export function AccountDeletionPanel({ apiUrl, nickname }: AccountDeletionPanelProps) {
  const { token } = useAuth();
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const expected = nickname ?? FALLBACK_CONFIRMATION;
  const confirmed = confirmation.trim().toLowerCase() === expected.toLowerCase();

  async function deleteAccount() {
    if (!token || busy || !confirmed) return;
    setBusy(true);
    setError(undefined);

    try {
      const response = await fetch(`${apiUrl}/api/v1/privacy/me/deletion`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmation }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => undefined)) as
          { code?: string } | undefined;
        setError(
          (body?.code && MESSAGES[body.code]) ??
            'Dein Account konnte nicht gelöscht werden. Bitte versuche es später erneut.',
        );
        return;
      }
      // Identity and sessions are gone; a full navigation drops the in-memory tokens.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- intentional hard reload, router.push would keep the tokens in memory.
      window.location.assign('/');
    } catch {
      setError('Dein Account konnte nicht gelöscht werden. Bitte versuche es später erneut.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.form}>
      <div>
        <h3>Account löschen</h3>
        <p>
          Dein Login, dein Profil, deine Reaktionen, Abos und Benachrichtigungen werden endgültig
          gelöscht. Deine Forenbeiträge und Kommentare bleiben für den Zusammenhang der Diskussionen
          erhalten, erscheinen aber nur noch als „Gelöschter Benutzer“. Lade vorher bei Bedarf
          deinen Datenexport herunter.
        </p>
      </div>

      <Alert variant="danger">Die Löschung kann nicht rückgängig gemacht werden.</Alert>
      {error ? <Alert variant="danger">{error}</Alert> : null}

      <Field
        label="Bestätigung"
        hint={
          nickname
            ? `Gib zur Bestätigung deinen Nickname „${nickname}“ ein.`
            : `Gib zur Bestätigung ${FALLBACK_CONFIRMATION} ein.`
        }
      >
        <Input
          value={confirmation}
          autoComplete="off"
          onChange={(event) => setConfirmation(event.target.value)}
        />
      </Field>

      <div className={styles.actions}>
        <Button variant="danger" disabled={busy || !confirmed} onClick={() => void deleteAccount()}>
          {busy ? 'Account wird gelöscht …' : 'Account endgültig löschen'}
        </Button>
      </div>
    </div>
  );
}
