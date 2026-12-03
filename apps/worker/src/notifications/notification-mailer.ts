import { createTransport, type Transporter } from 'nodemailer';

import type { NotificationEmail } from './notification-email-template';
import type { MailTransportConfig, NotificationMailConfig } from './notification-mail.config';

const TIMEOUT_MS = 15_000;

/** Sends one rendered notification e-mail through the configured transport. */
export class NotificationMailer {
  private transporter: Transporter | null = null;
  private m365Token: { value: string; expiresAt: number } | null = null;

  constructor(
    private readonly config: NotificationMailConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  get enabled(): boolean {
    return this.config.transport.kind !== 'disabled';
  }

  private build(transport: Exclude<MailTransportConfig, { kind: 'disabled' }>): Transporter {
    const timeouts = {
      connectionTimeout: TIMEOUT_MS,
      greetingTimeout: TIMEOUT_MS,
      socketTimeout: TIMEOUT_MS,
    };
    if (transport.kind === 'mailpit') {
      return createTransport({
        host: transport.host,
        port: transport.port,
        secure: false,
        ...timeouts,
      });
    }
    if (transport.kind === 'smtp') {
      return createTransport({
        host: transport.host,
        port: transport.port,
        secure: transport.secure,
        requireTLS: transport.requireTls,
        ...(transport.user ? { auth: { user: transport.user, pass: transport.pass ?? '' } } : {}),
        ...timeouts,
      });
    }
    return createTransport({
      host: 'smtp.office365.com',
      port: 587,
      secure: false,
      requireTLS: true,
      ...timeouts,
    });
  }

  /** Exchange Online XOAUTH2: client-credentials token for the shared mailbox. */
  private async microsoftToken(
    transport: Extract<MailTransportConfig, { kind: 'microsoft365' }>,
  ): Promise<string> {
    if (this.m365Token && this.m365Token.expiresAt > Date.now() + 60_000) {
      return this.m365Token.value;
    }
    const response = await this.fetchImpl(
      'https://login.microsoftonline.com/' + transport.tenantId + '/oauth2/v2.0/token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: transport.clientId,
          client_secret: transport.clientSecret,
          scope: 'https://outlook.office365.com/.default',
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    const body = (await response.json().catch(() => null)) as {
      access_token?: unknown;
      expires_in?: unknown;
    } | null;
    if (!response.ok || typeof body?.access_token !== 'string') {
      throw new Error('MAIL_M365_TOKEN_FAILED');
    }
    const lifetime = typeof body.expires_in === 'number' ? body.expires_in : 300;
    this.m365Token = { value: body.access_token, expiresAt: Date.now() + lifetime * 1000 };
    return this.m365Token.value;
  }

  async send(to: string, email: NotificationEmail): Promise<void> {
    const transport = this.config.transport;
    if (transport.kind === 'disabled') throw new Error('MAIL_TRANSPORT_DISABLED');
    this.transporter ??= this.build(transport);
    const auth =
      transport.kind === 'microsoft365'
        ? {
            auth: {
              type: 'OAuth2' as const,
              user: this.config.from,
              accessToken: await this.microsoftToken(transport),
            },
          }
        : {};
    await this.transporter.sendMail({
      from: { name: this.config.fromName, address: this.config.from },
      replyTo: this.config.replyTo,
      to,
      subject: email.subject,
      text: email.text,
      html: email.html,
      ...auth,
    });
  }
}
