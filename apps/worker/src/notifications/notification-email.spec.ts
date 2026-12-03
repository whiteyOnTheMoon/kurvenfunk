import { createServer, type Server, type Socket } from 'node:net';

import { KeycloakUserDirectory } from './keycloak-user-directory';
import { MAX_EMAIL_ATTEMPTS, NotificationEmailDelivery } from './notification-email-delivery';
import { buildNotificationEmail } from './notification-email-template';
import {
  loadNotificationMailConfig,
  type NotificationMailConfig,
} from './notification-mail.config';
import { NotificationMailer } from './notification-mailer';

jest.mock('@kurvenfunk/database', () => ({ createPrismaClient: jest.fn() }));

const SUBJECT = 'kc-subject-1';
const ID = '11111111-1111-4111-8111-111111111111';
const TENANT = '22222222-2222-4222-8222-222222222222';

describe('23.228 mail configuration', () => {
  it('disables e-mail without MAIL_TRANSPORT and keeps the in-app path working', () => {
    expect(loadNotificationMailConfig({}).transport).toEqual({ kind: 'disabled' });
  });

  it('parses mailpit, smtp and microsoft365 transports', () => {
    expect(
      loadNotificationMailConfig({ MAIL_TRANSPORT: 'mailpit', WEB_URL: 'http://localhost:3000' })
        .transport,
    ).toEqual({ kind: 'mailpit', host: 'mailpit', port: 1025 });
    expect(
      loadNotificationMailConfig({
        MAIL_TRANSPORT: 'smtp',
        MAIL_SMTP_HOST: 'smtp.example.net',
        MAIL_SMTP_PORT: '587',
        MAIL_SMTP_ENCRYPTION: 'starttls',
        MAIL_SMTP_USERNAME: 'user',
        MAIL_SMTP_PASSWORD: 'secret',
        WEB_URL: 'https://kurvenfunk.at',
      }).transport,
    ).toMatchObject({ kind: 'smtp', port: 587, secure: false, requireTls: true, user: 'user' });
    const m365 = loadNotificationMailConfig({
      MAIL_TRANSPORT: 'microsoft365',
      MAIL_FROM: 'noreply@kurvenfunk.at',
      MAIL_M365_TENANT_ID: TENANT,
      MAIL_M365_CLIENT_ID: TENANT,
      MAIL_M365_CLIENT_SECRET: 'x'.repeat(20),
      WEB_URL: 'https://kurvenfunk.at',
      KEYCLOAK_MAILER_CLIENT_ID: 'kurvenfunk-notification-mailer',
      KEYCLOAK_MAILER_CLIENT_SECRET: 's',
    });
    expect(m365.transport.kind).toBe('microsoft365');
    expect(m365.directory).toEqual({
      baseUrl: 'http://keycloak:8080',
      realm: 'kurvenfunk',
      clientId: 'kurvenfunk-notification-mailer',
      clientSecret: 's',
    });
  });

  it.each([
    [{ MAIL_TRANSPORT: 'sendmail' }, 'MAIL_TRANSPORT_INVALID'],
    [
      { MAIL_TRANSPORT: 'smtp', MAIL_SMTP_HOST: 'h', MAIL_SMTP_PORT: '0' },
      'MAIL_SMTP_CONFIG_INVALID',
    ],
    [
      {
        MAIL_TRANSPORT: 'microsoft365',
        MAIL_FROM: 'no-reply@kurvenfunk.at',
        MAIL_M365_TENANT_ID: TENANT,
        MAIL_M365_CLIENT_ID: TENANT,
        MAIL_M365_CLIENT_SECRET: 'x'.repeat(20),
        WEB_URL: 'https://kurvenfunk.at',
      },
      'MAIL_M365_SENDER_INVALID',
    ],
    [{ MAIL_TRANSPORT: 'mailpit', MAIL_FROM: 'a@b.at\r\nBcc: x@y.at' }, 'MAIL_FROM_INVALID'],
    [{ MAIL_TRANSPORT: 'mailpit', WEB_URL: 'javascript:alert(1)' }, 'MAIL_WEB_URL_INVALID'],
  ])('rejects invalid configuration %#', (env, code) => {
    expect(() => loadNotificationMailConfig(env)).toThrow(code);
  });
});

describe('23.228 e-mail template', () => {
  it('contains only static per-type text and a same-site link', () => {
    const email = buildNotificationEmail(
      'COMMENT_REPLY',
      '/artikel/derby#diskussion',
      'https://kurvenfunk.at',
    );
    expect(email.subject).toBe('KURVENFUNK: Neue Antwort');
    expect(email.text).toContain('https://kurvenfunk.at/artikel/derby#diskussion');
    expect(email.text).toContain('https://kurvenfunk.at/einstellungen');
    expect(email.html).toContain('href="https://kurvenfunk.at/artikel/derby#diskussion"');
  });

  it.each(['//evil.example/x', 'https://evil.example/x', '/\\evil', null])(
    'never links to foreign targets (%s)',
    (path) => {
      const email = buildNotificationEmail('SYSTEM', path, 'https://kurvenfunk.at');
      expect(email.text + email.html).not.toContain('evil');
      expect(email.text).toContain('https://kurvenfunk.at/benachrichtigungen');
    },
  );

  it('marks moderation mails as mandatory', () => {
    expect(buildNotificationEmail('RED_CARD', null, 'https://kurvenfunk.at').text).toContain(
      'kann nicht abbestellt werden',
    );
  });
});

describe('23.228 Keycloak e-mail lookup', () => {
  const config = { baseUrl: 'http://kc', realm: 'kurvenfunk', clientId: 'c', clientSecret: 's' };

  function fetchWith(user: unknown, status = 200) {
    return jest.fn((url: string | URL) =>
      Promise.resolve(
        String(url).includes('/token')
          ? new Response(JSON.stringify({ access_token: 'tok', expires_in: 300 }))
          : new Response(JSON.stringify(user), { status }),
      ),
    );
  }

  it('returns only verified addresses and caches the service token', async () => {
    const fetchMock = fetchWith({ email: 'fan@example.at', emailVerified: true });
    const directory = new KeycloakUserDirectory(config, fetchMock);
    await expect(directory.verifiedEmail(SUBJECT)).resolves.toBe('fan@example.at');
    await directory.verifiedEmail(SUBJECT);
    const tokenCalls = fetchMock.mock.calls.filter(([url]) => String(url).includes('/token'));
    expect(tokenCalls).toHaveLength(1);
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe(
      'http://kc/admin/realms/kurvenfunk/users/' + SUBJECT,
    );
  });

  it('treats unverified or missing users as having no address', async () => {
    for (const fetchMock of [
      fetchWith({ email: 'fan@example.at', emailVerified: false }),
      fetchWith({}, 404),
    ]) {
      const directory = new KeycloakUserDirectory(config, fetchMock);
      await expect(directory.verifiedEmail(SUBJECT)).resolves.toBeNull();
    }
  });

  it('reports outages instead of guessing', async () => {
    const directory = new KeycloakUserDirectory(config, fetchWith({}, 503));
    await expect(directory.verifiedEmail(SUBJECT)).rejects.toThrow(
      'KEYCLOAK_DIRECTORY_UNAVAILABLE',
    );
    await expect(directory.verifiedEmail('../admin')).resolves.toBeNull();
  });
});

describe('23.228 delivery decisions', () => {
  const outbox = { findUnique: jest.fn(), updateMany: jest.fn() };
  const preference = { findUnique: jest.fn() };
  const db = { notificationOutbox: outbox, notificationPreference: preference };
  const send = jest.fn();
  const mailer = { enabled: true, send } as unknown as NotificationMailer;
  const verifiedEmail = jest.fn();
  const directory = { verifiedEmail } as unknown as KeycloakUserDirectory;
  const delivery = () =>
    new NotificationEmailDelivery(db as never, mailer, directory, 'https://kurvenfunk.at');

  function row(type: string, extra: Record<string, unknown> = {}) {
    return {
      emailStatus: null,
      emailAttemptCount: 0,
      notification: {
        type,
        url: '/forum',
        userId: ID,
        expiresAt: null,
        user: { keycloakSubject: SUBJECT },
      },
      ...extra,
    };
  }
  const finalStatus = () =>
    outbox.updateMany.mock.calls
      .map(([arg]) => (arg as { data: { emailStatus?: string } }).data.emailStatus)
      .filter(Boolean);

  beforeEach(() => {
    jest.resetAllMocks();
    outbox.updateMany.mockResolvedValue({ count: 1 });
    verifiedEmail.mockResolvedValue('fan@example.at');
    send.mockResolvedValue(undefined);
  });

  it('always mails mandatory moderation notices, once', async () => {
    outbox.findUnique.mockResolvedValue(row('RED_CARD'));
    await expect(delivery().deliver(ID)).resolves.toBe('DONE');
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith('fan@example.at', expect.anything());
    expect(preference.findUnique).not.toHaveBeenCalled();
    expect(finalStatus()).toEqual(['SENT']);
  });

  it('mails optional types only for "In der App + E-Mail"', async () => {
    outbox.findUnique.mockResolvedValue(row('COMMENT_REPLY'));
    preference.findUnique.mockResolvedValue(null);
    await delivery().deliver(ID);
    preference.findUnique.mockResolvedValue({ inAppEnabled: true, emailEnabled: true });
    await delivery().deliver(ID);
    expect(send).toHaveBeenCalledTimes(1);
    expect(finalStatus()).toEqual(['NOT_REQUESTED', 'SENT']);
  });

  it('never mails twice once a final status exists', async () => {
    outbox.findUnique.mockResolvedValue(row('BAN', { emailStatus: 'SENT' }));
    await expect(delivery().deliver(ID)).resolves.toBe('DONE');
    expect(send).not.toHaveBeenCalled();
    expect(outbox.updateMany).not.toHaveBeenCalled();
  });

  it('records missing verified addresses and disabled transports as final', async () => {
    outbox.findUnique.mockResolvedValue(row('BAN'));
    verifiedEmail.mockResolvedValue(null);
    await delivery().deliver(ID);
    const disabled = new NotificationEmailDelivery(
      db as never,
      { enabled: false, send } as unknown as NotificationMailer,
      directory,
      'https://kurvenfunk.at',
    );
    await disabled.deliver(ID);
    expect(send).not.toHaveBeenCalled();
    expect(finalStatus()).toEqual(['NO_VERIFIED_EMAIL', 'TRANSPORT_DISABLED']);
  });

  it('retries transient failures and stops after the bounded attempts', async () => {
    send.mockRejectedValue(new Error('smtp down'));
    outbox.findUnique.mockResolvedValue(row('BAN'));
    await expect(delivery().deliver(ID)).resolves.toBe('RETRY');
    outbox.findUnique.mockResolvedValue(row('BAN', { emailAttemptCount: MAX_EMAIL_ATTEMPTS - 1 }));
    await expect(delivery().deliver(ID)).resolves.toBe('DONE');
    expect(finalStatus()).toEqual(['FAILED']);
  });

  it('lets a concurrent worker win the attempt claim', async () => {
    outbox.findUnique.mockResolvedValue(row('BAN'));
    outbox.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(delivery().deliver(ID)).resolves.toBe('RETRY');
    expect(send).not.toHaveBeenCalled();
  });
});

describe('23.228 real SMTP delivery through nodemailer', () => {
  let server: Server;
  let port = 0;
  const received: string[] = [];

  beforeAll(async () => {
    // Minimal SMTP responder: enough to prove the real transport sends.
    server = createServer((socket: Socket) => {
      let data = false;
      let message = '';
      socket.write('220 test ESMTP\r\n');
      socket.on('data', (chunk) => {
        for (const line of chunk.toString('utf8').split('\r\n')) {
          if (data) {
            if (line === '.') {
              data = false;
              received.push(message);
              socket.write('250 queued\r\n');
            } else message += line + '\n';
            continue;
          }
          if (!line) continue;
          const command = line.slice(0, 4).toUpperCase();
          if (command === 'EHLO' || command === 'HELO') socket.write('250 test\r\n');
          else if (command === 'DATA') {
            data = true;
            socket.write('354 go\r\n');
          } else if (command === 'QUIT') socket.end('221 bye\r\n');
          else socket.write('250 ok\r\n');
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as { port: number }).port;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('sends a multipart mail with the configured sender', async () => {
    const config: NotificationMailConfig = {
      transport: { kind: 'mailpit', host: '127.0.0.1', port },
      from: 'noreply@kurvenfunk.at',
      fromName: 'KURVENFUNK',
      replyTo: 'noreply@kurvenfunk.at',
      webUrl: 'https://kurvenfunk.at',
      directory: null,
    };
    await new NotificationMailer(config).send(
      'fan@example.at',
      buildNotificationEmail('THREAD_REPLY', '/forum', 'https://kurvenfunk.at'),
    );
    expect(received).toHaveLength(1);
    expect(received[0]).toContain('From: KURVENFUNK <noreply@kurvenfunk.at>');
    expect(received[0]).toContain('To: fan@example.at');
    expect(received[0]).toMatch(/Subject: .*KURVENFUNK/u);
    expect(received[0]).toContain('multipart/alternative');
  });
});
