/**
 * Browser security headers for every web response.
 *
 * The Content-Security-Policy is enforced. It allows inline scripts and
 * styles because the App Router emits inline bootstrap scripts and React
 * renders style attributes; moving to nonces needs per-request rendering and
 * is a separate step. Even so the policy blocks the main XSS impacts:
 * - scripts only from this origin (no attacker-hosted script files),
 * - fetch/XHR/WebSocket only to this origin, the API and Keycloak, so a
 *   stolen access token cannot be sent to a foreign host,
 * - no plugins, no <base> hijacking, no framing by other sites.
 * Images may come from any HTTPS host (article images, club logos, avatars).
 */

type Header = { key: string; value: string };

export interface SecurityHeaderOptions {
  webUrl: string;
  apiUrl: string;
  authUrl: string;
  development?: boolean;
}

export const baselineSecurityHeaders: readonly Header[] = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

function origin(url: string): string {
  return new URL(url).origin;
}

export function contentSecurityPolicy(options: SecurityHeaderOptions): string {
  const api = origin(options.apiUrl);
  const auth = origin(options.authUrl);
  const dev = options.development === true;

  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    // Next.js dev mode (React Refresh) needs eval; production never does.
    'script-src': ["'self'", "'unsafe-inline'", ...(dev ? ["'unsafe-eval'"] : [])],
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:', 'https:'],
    'font-src': ["'self'", 'data:'],
    'connect-src': ["'self'", api, auth, ...(dev ? ['ws:', 'wss:'] : [])],
    // keycloak-js may use hidden Keycloak iframes (3rd-party cookie check).
    'frame-src': [auth],
    'frame-ancestors': ["'none'"],
    'base-uri': ["'self'"],
    'object-src': ["'none'"],
    'form-action': ["'self'", auth],
  };

  return Object.entries(directives)
    .map(([name, values]) => `${name} ${[...new Set(values)].join(' ')}`)
    .join('; ');
}

export function buildSecurityHeaders(options: SecurityHeaderOptions): Header[] {
  const headers: Header[] = [
    ...baselineSecurityHeaders,
    { key: 'Content-Security-Policy', value: contentSecurityPolicy(options) },
  ];

  // Only over HTTPS; no includeSubDomains/preload so other subdomains are
  // never forced onto HTTPS by this app.
  if (!options.development && new URL(options.webUrl).protocol === 'https:') {
    headers.push({ key: 'Strict-Transport-Security', value: 'max-age=31536000' });
  }

  return headers;
}
