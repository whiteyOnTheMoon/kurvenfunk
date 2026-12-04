import type { AdminResource } from './use-admin-resource';
import styles from './admin-pages.module.css';

/** Shared loading / forbidden / error rendering for admin resources. */
export function ResourceState({
  resource,
  unavailableText,
}: {
  resource: AdminResource<unknown>;
  unavailableText?: string;
}) {
  if (resource.kind === 'loading') {
    return (
      <p role="status" className={styles.muted}>
        Wird geladen …
      </p>
    );
  }
  if (resource.kind === 'forbidden') {
    return (
      <p role="alert" className={styles.alert}>
        Für diesen Bereich fehlt die Berechtigung.
      </p>
    );
  }
  if (resource.kind === 'error') {
    return (
      <p role="alert" className={styles.alert}>
        {resource.status === 503 && unavailableText
          ? unavailableText
          : 'Die Daten konnten nicht geladen werden. Bitte später erneut versuchen.'}
      </p>
    );
  }
  return null;
}
