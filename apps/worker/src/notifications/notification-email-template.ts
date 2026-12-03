import { NOTIFICATION_TYPE_POLICIES, type NotificationKind } from '@kurvenfunk/types';

export interface NotificationEmail {
  subject: string;
  text: string;
  html: string;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** Only relative, same-site paths become links (same rule as the inbox). */
function safeLink(webUrl: string, path: string | null): string | null {
  if (!path || !path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return null;
  try {
    const url = new URL(path, webUrl);
    return url.origin === new URL(webUrl).origin ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Static, recipient-safe content only: the per-type template from
 * @kurvenfunk/types plus a link. No user-generated text, moderator notes,
 * actor identity or tokens are ever included.
 */
export function buildNotificationEmail(
  type: NotificationKind,
  path: string | null,
  webUrl: string,
): NotificationEmail {
  const policy = NOTIFICATION_TYPE_POLICIES[type];
  const link = safeLink(webUrl, path) ?? safeLink(webUrl, '/benachrichtigungen');
  const settings = safeLink(webUrl, '/einstellungen');
  const footer = policy.mandatoryInApp
    ? 'Diese Nachricht betrifft deinen Account und kann nicht abbestellt werden.'
    : 'Du erhältst diese E-Mail, weil du sie in deinen Benachrichtigungseinstellungen aktiviert hast.';

  const text = [
    policy.body,
    '',
    link ? 'Öffnen: ' + link : '',
    '',
    '—',
    footer,
    settings ? 'Einstellungen: ' + settings : '',
    'KURVENFUNK',
  ]
    .filter((line, index, lines) => line !== '' || lines[index - 1] !== '')
    .join('\n');

  const html = [
    '<!doctype html><html lang="de"><body style="font-family:Arial,sans-serif;color:#222">',
    '<p>' + escapeHtml(policy.body) + '</p>',
    link ? '<p><a href="' + escapeHtml(link) + '">Bei KURVENFUNK öffnen</a></p>' : '',
    '<hr><p style="font-size:12px;color:#555">' + escapeHtml(footer),
    settings ? ' <a href="' + escapeHtml(settings) + '">Einstellungen</a>' : '',
    '</p></body></html>',
  ].join('');

  return { subject: 'KURVENFUNK: ' + policy.title, text, html };
}
