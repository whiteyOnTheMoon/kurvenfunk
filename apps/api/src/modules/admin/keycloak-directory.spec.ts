import type { ConfigService } from '@nestjs/config';

import { DirectoryUnavailableError, KeycloakDirectory } from './keycloak-directory';

const config = (values: Record<string, string>) =>
  ({
    get: (key: string, fallback?: string) => values[key] ?? fallback,
  }) as unknown as ConfigService;

const configured = config({
  KEYCLOAK_ADMIN_INTERNAL_URL: 'http://kc:8080/',
  KEYCLOAK_MAILER_CLIENT_ID: 'kurvenfunk-notification-mailer',
  KEYCLOAK_MAILER_CLIENT_SECRET: 's3cret',
});

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

describe('Phase 25.238 – read-only Keycloak directory', () => {
  it('is disabled without the view-users client', () => {
    expect(new KeycloakDirectory(config({}), jest.fn()).configured).toBe(false);
  });

  it('searches by e-mail fragment with a bounded, brief query and reuses the token', async () => {
    const fetchImpl = jest
      .fn<Promise<Response>, [string, RequestInit?]>()
      .mockImplementationOnce(() => json({ access_token: 'tok', expires_in: 300 }))
      .mockImplementationOnce(() =>
        json([
          { id: 'sub-1', email: 'fan@example.org', emailVerified: true },
          { id: 'bad id!', email: 'x@example.org' },
        ]),
      )
      .mockImplementationOnce(() => json({ id: 'sub-1', email: null }));
    const directory = new KeycloakDirectory(configured, fetchImpl);
    await expect(directory.searchByEmail('fan@', 20)).resolves.toEqual([
      { subject: 'sub-1', email: 'fan@example.org', emailVerified: true },
    ]);
    const [tokenUrl, tokenInit] = fetchImpl.mock.calls[0];
    expect(tokenUrl).toBe('http://kc:8080/realms/kurvenfunk/protocol/openid-connect/token');
    expect((tokenInit?.body as URLSearchParams).get('grant_type')).toBe('client_credentials');
    const searchUrl = new URL(fetchImpl.mock.calls[1][0]);
    expect(searchUrl.pathname).toBe('/admin/realms/kurvenfunk/users');
    expect(Object.fromEntries(searchUrl.searchParams)).toEqual({
      email: 'fan@',
      exact: 'false',
      briefRepresentation: 'true',
      max: '20',
    });
    await expect(directory.user('sub-1')).resolves.toEqual({
      subject: 'sub-1',
      email: null,
      emailVerified: false,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('maps outages and rejected credentials to DirectoryUnavailableError', async () => {
    const down = jest.fn().mockRejectedValue(new Error('ECONNREFUSED'));
    await expect(new KeycloakDirectory(configured, down).searchByEmail('a@', 5)).rejects.toThrow(
      DirectoryUnavailableError,
    );
    const rejected = jest.fn().mockImplementation(() => json({ error: 'unauthorized' }, 401));
    await expect(new KeycloakDirectory(configured, rejected).user('sub-1')).rejects.toThrow(
      DirectoryUnavailableError,
    );
  });

  it('never queries Keycloak for malformed subjects', async () => {
    const fetchImpl = jest.fn();
    await expect(new KeycloakDirectory(configured, fetchImpl).user('../admin')).resolves.toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
