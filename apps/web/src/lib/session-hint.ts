/**
 * 27.262: marks a browser that signed in before. It holds no token or
 * identity, just "1". The auth provider only runs Keycloak's check-sso when
 * it is present, and the server renders the neutral startpage for browsers
 * without it. A cookie (not localStorage) so the server can read it.
 */
export const SESSION_HINT_COOKIE = 'kf_session_hint';

const MAX_AGE_SECONDS = 60 * 60 * 24 * 400;

export function readSessionHint(): boolean {
  if (typeof document === 'undefined') return false;
  return document.cookie.split('; ').includes(`${SESSION_HINT_COOKIE}=1`);
}

export function writeSessionHint(present: boolean): void {
  if (typeof document === 'undefined') return;
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = present
    ? `${SESSION_HINT_COOKIE}=1; Path=/; Max-Age=${MAX_AGE_SECONDS}; SameSite=Lax${secure}`
    : `${SESSION_HINT_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
}
