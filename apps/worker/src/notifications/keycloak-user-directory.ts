import type { NotificationMailConfig } from './notification-mail.config';

const TIMEOUT_MS = 5_000;
const SUBJECT = /^[A-Za-z0-9-]{1,64}$/u;

export class DirectoryUnavailableError extends Error {
  constructor() {
    super('KEYCLOAK_DIRECTORY_UNAVAILABLE');
  }
}

/**
 * Read-only lookup of a recipient's verified e-mail in Keycloak at send time.
 * Kurvenfunk itself stores no e-mail addresses. Uses a dedicated
 * client-credentials service account with realm-management/view-users only.
 */
export class KeycloakUserDirectory {
  private token: { value: string; expiresAt: number } | null = null;

  constructor(
    private readonly config: NonNullable<NotificationMailConfig['directory']>,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now() + 30_000) return this.token.value;
    const response = await this.fetchImpl(
      this.config.baseUrl +
        '/realms/' +
        encodeURIComponent(this.config.realm) +
        '/protocol/openid-connect/token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: this.config.clientId,
          client_secret: this.config.clientSecret,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    ).catch(() => {
      throw new DirectoryUnavailableError();
    });
    if (!response.ok) throw new DirectoryUnavailableError();
    const body = (await response.json().catch(() => null)) as {
      access_token?: unknown;
      expires_in?: unknown;
    } | null;
    if (typeof body?.access_token !== 'string' || !body.access_token) {
      throw new DirectoryUnavailableError();
    }
    const lifetime = typeof body.expires_in === 'number' ? body.expires_in : 60;
    this.token = { value: body.access_token, expiresAt: Date.now() + lifetime * 1000 };
    return this.token.value;
  }

  /** Verified address, or null when the account has none (or no longer exists). */
  async verifiedEmail(keycloakSubject: string): Promise<string | null> {
    if (!SUBJECT.test(keycloakSubject)) return null;
    const token = await this.accessToken();
    const response = await this.fetchImpl(
      this.config.baseUrl +
        '/admin/realms/' +
        encodeURIComponent(this.config.realm) +
        '/users/' +
        encodeURIComponent(keycloakSubject),
      {
        headers: { Authorization: 'Bearer ' + token },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    ).catch(() => {
      throw new DirectoryUnavailableError();
    });
    if (response.status === 404) return null;
    if (response.status === 401) this.token = null;
    if (!response.ok) throw new DirectoryUnavailableError();
    const user = (await response.json().catch(() => null)) as {
      email?: unknown;
      emailVerified?: unknown;
      enabled?: unknown;
    } | null;
    if (
      user?.emailVerified !== true ||
      typeof user.email !== 'string' ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(user.email)
    ) {
      return null;
    }
    return user.email;
  }
}
