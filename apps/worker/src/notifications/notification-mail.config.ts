/**
 * 23.228 e-mail configuration, read from the same MAIL_* variables that
 * configure Keycloak (infrastructure/scripts/keycloak/smtp-config.mjs).
 * No value is ever logged. An empty MAIL_TRANSPORT disables e-mail delivery;
 * in-app notifications are unaffected.
 */
export type MailTransportConfig =
  | { kind: 'disabled' }
  | { kind: 'mailpit'; host: string; port: number }
  | {
      kind: 'smtp';
      host: string;
      port: number;
      secure: boolean;
      requireTls: boolean;
      user?: string;
      pass?: string;
    }
  | { kind: 'microsoft365'; tenantId: string; clientId: string; clientSecret: string };

export interface NotificationMailConfig {
  transport: MailTransportConfig;
  from: string;
  fromName: string;
  replyTo: string;
  webUrl: string;
  directory: {
    baseUrl: string;
    realm: string;
    clientId: string;
    clientSecret: string;
  } | null;
}

const MAILBOX = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function value(env: Record<string, string | undefined>, name: string): string {
  return (env[name] ?? '').trim();
}

function mailbox(raw: string, code: string): string {
  if (!MAILBOX.test(raw) || /[\r\n]/u.test(raw)) throw new Error(code);
  return raw;
}

function httpUrl(raw: string, code: string): string {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error(code);
    return url.origin;
  } catch {
    throw new Error(code);
  }
}

function transportFrom(env: Record<string, string | undefined>): MailTransportConfig {
  const kind = value(env, 'MAIL_TRANSPORT');
  if (kind === '' || kind === 'disabled') return { kind: 'disabled' };
  if (kind === 'mailpit') {
    return {
      kind: 'mailpit',
      host: value(env, 'MAIL_MAILPIT_HOST') || 'mailpit',
      port: Number(value(env, 'MAIL_MAILPIT_PORT') || 1025),
    };
  }
  if (kind === 'smtp') {
    const host = value(env, 'MAIL_SMTP_HOST');
    const port = Number(value(env, 'MAIL_SMTP_PORT'));
    const encryption = value(env, 'MAIL_SMTP_ENCRYPTION').toLowerCase();
    if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('MAIL_SMTP_CONFIG_INVALID');
    }
    if (!['ssl', 'tls', 'starttls', ''].includes(encryption)) {
      throw new Error('MAIL_SMTP_ENCRYPTION_INVALID');
    }
    const user = value(env, 'MAIL_SMTP_USERNAME');
    const pass = env.MAIL_SMTP_PASSWORD ?? '';
    return {
      kind: 'smtp',
      host,
      port,
      secure: encryption === 'ssl' || encryption === 'tls',
      requireTls: encryption === 'starttls',
      ...(user ? { user, pass } : {}),
    };
  }
  if (kind === 'microsoft365') {
    const tenantId = value(env, 'MAIL_M365_TENANT_ID');
    const clientId = value(env, 'MAIL_M365_CLIENT_ID');
    const clientSecret = env.MAIL_M365_CLIENT_SECRET ?? '';
    if (!UUID.test(tenantId) || !UUID.test(clientId) || clientSecret.length < 16) {
      throw new Error('MAIL_M365_CONFIG_INVALID');
    }
    return { kind: 'microsoft365', tenantId, clientId, clientSecret };
  }
  throw new Error('MAIL_TRANSPORT_INVALID');
}

export function loadNotificationMailConfig(
  env: Record<string, string | undefined> = process.env,
): NotificationMailConfig {
  const transport = transportFrom(env);
  const from = mailbox(value(env, 'MAIL_FROM') || 'noreply@kurvenfunk.at', 'MAIL_FROM_INVALID');
  if (transport.kind === 'microsoft365' && from.toLowerCase() !== 'noreply@kurvenfunk.at') {
    throw new Error('MAIL_M365_SENDER_INVALID');
  }
  const replyTo = mailbox(value(env, 'MAIL_REPLY_TO') || from, 'MAIL_REPLY_TO_INVALID');
  const fromName = value(env, 'MAIL_FROM_NAME') || 'KURVENFUNK';
  if (fromName.length > 70 || /[\r\n"]/u.test(fromName)) throw new Error('MAIL_NAME_INVALID');

  const clientId = value(env, 'KEYCLOAK_MAILER_CLIENT_ID');
  const clientSecret = env.KEYCLOAK_MAILER_CLIENT_SECRET ?? '';
  const directory =
    clientId && clientSecret
      ? {
          baseUrl: httpUrl(
            value(env, 'KEYCLOAK_ADMIN_INTERNAL_URL') || 'http://keycloak:8080',
            'KEYCLOAK_ADMIN_URL_INVALID',
          ),
          realm: value(env, 'KEYCLOAK_MAILER_REALM') || 'kurvenfunk',
          clientId,
          clientSecret,
        }
      : null;

  const webUrl =
    transport.kind === 'disabled'
      ? value(env, 'WEB_URL')
      : httpUrl(value(env, 'WEB_URL'), 'MAIL_WEB_URL_INVALID');

  return { transport, from, fromName, replyTo, webUrl, directory };
}
