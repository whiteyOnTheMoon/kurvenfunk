import type { NotificationMailer } from '../notifications/notification-mailer';

/** Phase 29: delivery of monitor messages. Both channels are best effort. */
export interface AlertChannel {
  readonly name: string;
  send(subject: string, text: string): Promise<void>;
}

const TELEGRAM_LIMIT = 4000;

export class TelegramChannel implements AlertChannel {
  readonly name = 'telegram';

  constructor(
    private readonly token: string,
    private readonly chatId: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async send(_subject: string, text: string): Promise<void> {
    const response = await this.fetchImpl(`https://api.telegram.org/bot${this.token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        chat_id: this.chatId,
        text: text.length > TELEGRAM_LIMIT ? `${text.slice(0, TELEGRAM_LIMIT)}\n…` : text,
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    // The URL contains the bot token: never include it in errors or logs.
    if (!response.ok) throw new Error(`TELEGRAM_SEND_FAILED_${response.status}`);
  }
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export class MailChannel implements AlertChannel {
  readonly name = 'mail';

  constructor(
    private readonly mailer: Pick<NotificationMailer, 'send'>,
    private readonly recipients: string[],
  ) {}

  async send(subject: string, text: string): Promise<void> {
    const html = `<pre style="font-family:ui-monospace,monospace;white-space:pre-wrap">${escapeHtml(text)}</pre>`;
    for (const to of this.recipients) {
      await this.mailer.send(to, { subject, text, html });
    }
  }
}

/** Sends to every channel; one failing channel does not stop the others. */
export async function broadcast(
  channels: AlertChannel[],
  subject: string,
  text: string,
  onError: (channel: string, error: unknown) => void,
): Promise<number> {
  let delivered = 0;
  await Promise.all(
    channels.map(async (channel) => {
      try {
        await channel.send(subject, text);
        delivered++;
      } catch (error) {
        onError(channel.name, error);
      }
    }),
  );
  return delivered;
}
