'use client';

import { Alert, Button } from '@kurvenfunk/ui';
import { useState } from 'react';

import { useAuth } from '../auth/auth-provider';
import styles from './user-settings-page.module.css';

interface DataExportPanelProps {
  apiUrl: string;
}

const FAILED = 'Dein Datenexport konnte nicht erstellt werden. Bitte versuche es später erneut.';

function downloadJson(data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const date = new Date().toISOString().slice(0, 10);
  link.href = url;
  link.download = `kurvenfunk-datenexport-${date}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function DataExportPanel({ apiUrl }: DataExportPanelProps) {
  const { token } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState(false);

  async function exportData() {
    if (!token || busy) return;
    setBusy(true);
    setError(undefined);
    setDone(false);

    try {
      const response = await fetch(`${apiUrl}/api/v1/privacy/me/export`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      const body = (await response.json().catch(() => undefined)) as
        { data?: unknown; message?: string } | undefined;

      if (response.status === 429) {
        setError(body?.message ?? 'Bitte warte einige Minuten bis zum nächsten Export.');
        return;
      }
      if (!response.ok || !body?.data) {
        setError(FAILED);
        return;
      }

      downloadJson(body.data);
      setDone(true);
    } catch {
      setError(FAILED);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.form}>
      <div>
        <h3>Datenexport</h3>
        <p>
          Lade alle Daten, die Kurvenfunk zu deinem Account speichert, als JSON-Datei herunter:
          Profil, Beiträge, Reaktionen, Abos, Benachrichtigungen und Moderationsvorgänge.
        </p>
      </div>

      {error ? <Alert variant="danger">{error}</Alert> : null}
      {done ? <Alert variant="success">Dein Datenexport wurde heruntergeladen.</Alert> : null}

      <div className={styles.actions}>
        <Button disabled={busy} onClick={() => void exportData()}>
          {busy ? 'Export wird erstellt …' : 'Meine Daten exportieren'}
        </Button>
      </div>
    </div>
  );
}
