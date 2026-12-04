import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const TIMEOUT_MS = 5_000;
const SUBJECT = /^[A-Za-z0-9-]{1,64}$/u;

export class DirectoryUnavailableError extends Error {
  constructor() {
    super('KEYCLOAK_DIRECTORY_UNAVAILABLE');
  }
}

export interface DirectoryUser {
  subject: string;
  email: string | null;
  emailVerified: boolean;
}

interface KeycloakUser {
  id?: unknown;
  email?: unknown;
  emailVerified?: unknown;
}

function toDirectoryUser(user: KeycloakUser): DirectoryUser | null {
  if (typeof user.id !== 'string' || !SUBJECT.test(user.id)) return null;
  return {
    subject: user.id,
    email: typeof user.email === 'string' && user.email ? user.email : null,
    emailVerified: user.emailVerified === true,
  };
}

/**
 * Phase 25.238/239: read-only Keycloak lookups for administrators. Kurvenfunk
 * stores no e-mail addresses; they are read live from Keycloak with the
 * dedicated view-users-only service account (Phase 23.228). Never logged.
 */
@Injectable()
export class KeycloakDirectory {
  private token: { value: string; expiresAt: number } | null = null;
  private readonly config: {
    baseUrl: string;
    realm: string;
    clientId: string;
    clientSecret: string;
  } | null;

  constructor(
    config: ConfigService,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    const clientId = config.get<string>('KEYCLOAK_MAILER_CLIENT_ID');
    const clientSecret = config.get<string>('KEYCLOAK_MAILER_CLIENT_SECRET');
    this.config =
      clientId && clientSecret
        ? {
            baseUrl: config
              .get<string>('KEYCLOAK_ADMIN_INTERNAL_URL', 'http://keycloak:8080')
              .replace(/\/$/u, ''),
            realm: config.get<string>('KEYCLOAK_MAILER_REALM', 'kurvenfunk'),
            clientId,
            clientSecret,
          }
        : null;
  }

  get configured(): boolean {
    return this.config !== null;
  }

  private async request(path: string): Promise<Response> {
    if (!this.config) throw new DirectoryUnavailableError();
    const token = await this.accessToken();
    const response = await this.fetchImpl(
      this.config.baseUrl + '/admin/realms/' + encodeURIComponent(this.config.realm) + path,
      { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(TIMEOUT_MS) },
    ).catch(() => {
      throw new DirectoryUnavailableError();
    });
    if (response.status === 401) this.token = null;
    return response;
  }

  private async accessToken(): Promise<string> {
    const config = this.config!;
    if (this.token && this.token.expiresAt > Date.now() + 30_000) return this.token.value;
    const response = await this.fetchImpl(
      config.baseUrl +
        '/realms/' +
        encodeURIComponent(config.realm) +
        '/protocol/openid-connect/token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: config.clientId,
          client_secret: config.clientSecret,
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

  async user(subject: string): Promise<DirectoryUser | null> {
    if (!SUBJECT.test(subject)) return null;
    const response = await this.request('/users/' + encodeURIComponent(subject));
    if (response.status === 404) return null;
    if (!response.ok) throw new DirectoryUnavailableError();
    const user = (await response.json().catch(() => null)) as KeycloakUser | null;
    return user ? toDirectoryUser(user) : null;
  }

  /** Substring match on the e-mail address, bounded. */
  async searchByEmail(fragment: string, max: number): Promise<DirectoryUser[]> {
    const params = new URLSearchParams({
      email: fragment,
      exact: 'false',
      briefRepresentation: 'true',
      max: String(max),
    });
    const response = await this.request('/users?' + params.toString());
    if (!response.ok) throw new DirectoryUnavailableError();
    const users = (await response.json().catch(() => null)) as KeycloakUser[] | null;
    if (!Array.isArray(users)) throw new DirectoryUnavailableError();
    return users.map(toDirectoryUser).filter((user): user is DirectoryUser => user !== null);
  }
}
