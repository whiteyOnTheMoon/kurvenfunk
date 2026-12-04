import { Injectable, Logger } from '@nestjs/common';

interface AccessTokenPayload {
  access_token?: unknown;
}

/**
 * Dedicated Keycloak service account: realm-management/manage-users only.
 * No administrator username/password is exposed to the API container.
 */
@Injectable()
export class KeycloakSessionRevoker {
  private readonly logger = new Logger(KeycloakSessionRevoker.name);

  get isConfigured(): boolean {
    return Boolean(
      process.env.KEYCLOAK_REVOKER_CLIENT_ID && process.env.KEYCLOAK_REVOKER_CLIENT_SECRET,
    );
  }

  async revokeSessions(keycloakSubject: string): Promise<boolean> {
    if (!this.isConfigured) {
      this.logger.warn('Keycloak session revocation is not configured');
      return false;
    }

    try {
      const admin = await this.adminToken();
      if (!admin) return false;

      const logoutResponse = await fetch(this.userUrl(keycloakSubject, '/logout'), {
        method: 'POST',
        headers: { authorization: `Bearer ${admin}` },
        signal: AbortSignal.timeout(5000),
      });

      if (logoutResponse.status !== 204) {
        this.logger.error(`Keycloak session revocation failed (HTTP ${logoutResponse.status})`);
        return false;
      }

      return true;
    } catch {
      this.logger.error('Keycloak session revocation could not reach the identity provider');
      return false;
    }
  }

  /**
   * Phase 26.251: deletes the identity, which also ends all its sessions.
   * An identity that no longer exists counts as deleted.
   */
  async deleteUser(keycloakSubject: string): Promise<boolean> {
    if (!this.isConfigured) {
      this.logger.warn('Keycloak user deletion is not configured');
      return false;
    }

    try {
      const admin = await this.adminToken();
      if (!admin) return false;

      const response = await fetch(this.userUrl(keycloakSubject, ''), {
        method: 'DELETE',
        headers: { authorization: `Bearer ${admin}` },
        signal: AbortSignal.timeout(5000),
      });

      if (response.status !== 204 && response.status !== 404) {
        this.logger.error(`Keycloak user deletion failed (HTTP ${response.status})`);
        return false;
      }

      return true;
    } catch {
      this.logger.error('Keycloak user deletion could not reach the identity provider');
      return false;
    }
  }

  private get baseUrl(): string {
    return process.env.KEYCLOAK_ADMIN_INTERNAL_URL ?? 'http://keycloak:8080';
  }

  private get realm(): string {
    return encodeURIComponent(process.env.KEYCLOAK_REVOKER_REALM ?? 'kurvenfunk');
  }

  private userUrl(keycloakSubject: string, suffix: string): URL {
    return new URL(
      `/admin/realms/${this.realm}/users/${encodeURIComponent(keycloakSubject)}${suffix}`,
      this.baseUrl,
    );
  }

  private async adminToken(): Promise<string | null> {
    const tokenResponse = await fetch(
      new URL(`/realms/${this.realm}/protocol/openid-connect/token`, this.baseUrl),
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: process.env.KEYCLOAK_REVOKER_CLIENT_ID!,
          client_secret: process.env.KEYCLOAK_REVOKER_CLIENT_SECRET!,
        }),
        signal: AbortSignal.timeout(5000),
      },
    );

    if (!tokenResponse.ok) {
      this.logger.error(`Keycloak token request failed (HTTP ${tokenResponse.status})`);
      return null;
    }

    const token: AccessTokenPayload = (await tokenResponse.json()) as AccessTokenPayload;

    if (typeof token.access_token !== 'string' || !token.access_token) {
      this.logger.error('Keycloak token response did not contain an access token');
      return null;
    }

    return token.access_token;
  }
}
