import type { DatabaseClient } from '@kurvenfunk/database';
import { isNotificationKind, NOTIFICATION_TYPE_POLICIES } from '@kurvenfunk/types';

import { buildNotificationEmail } from './notification-email-template';
import type { KeycloakUserDirectory } from './keycloak-user-directory';
import type { NotificationMailer } from './notification-mailer';

/** Total delivery attempts per notification (BullMQ retries + outbox redelivery). */
export const MAX_EMAIL_ATTEMPTS = 5;

export type EmailFinalStatus =
  'SENT' | 'NOT_REQUESTED' | 'NO_VERIFIED_EMAIL' | 'TRANSPORT_DISABLED' | 'FAILED';

/**
 * Decides and performs the optional e-mail for one notification.
 *
 * - Mandatory moderation/sanction types are always mailed (also to BANNED
 *   accounts, who can no longer sign in); optional types only when the
 *   recipient chose "In der App + E-Mail" (23.229).
 * - emailStatus is final: a notification never produces a second e-mail
 *   once SENT. A crash between SMTP acceptance and the status update can
 *   still cause one duplicate (at-least-once), never more.
 * - Attempts are claimed with compare-and-swap and bounded by
 *   MAX_EMAIL_ATTEMPTS; afterwards the status becomes FAILED.
 *
 * Returns DONE when the outbox row may be acknowledged, RETRY otherwise.
 */
export class NotificationEmailDelivery {
  constructor(
    private readonly database: DatabaseClient,
    private readonly mailer: NotificationMailer,
    private readonly directory: KeycloakUserDirectory | null,
    private readonly webUrl: string,
  ) {}

  private async finish(notificationId: string, status: EmailFinalStatus, now: Date) {
    await this.database.notificationOutbox.updateMany({
      where: { notificationId, emailStatus: null },
      data: {
        emailStatus: status,
        ...(status === 'SENT' ? { emailSentAt: now } : {}),
        lastErrorCode: status === 'FAILED' ? 'NOTIFICATION_EMAIL_FAILED' : null,
      },
    });
  }

  async deliver(notificationId: string, now: Date = new Date()): Promise<'DONE' | 'RETRY'> {
    const row = await this.database.notificationOutbox.findUnique({
      where: { notificationId },
      select: {
        emailStatus: true,
        emailAttemptCount: true,
        notification: {
          select: {
            type: true,
            url: true,
            userId: true,
            expiresAt: true,
            user: { select: { keycloakSubject: true } },
          },
        },
      },
    });
    if (!row) return 'DONE';
    if (row.emailStatus !== null) return 'DONE';

    const { notification } = row;
    if (!isNotificationKind(notification.type)) {
      await this.finish(notificationId, 'NOT_REQUESTED', now);
      return 'DONE';
    }
    const policy = NOTIFICATION_TYPE_POLICIES[notification.type];
    let wanted: boolean = policy.mandatoryInApp;
    if (!wanted) {
      const preference = await this.database.notificationPreference.findUnique({
        where: { userId_type: { userId: notification.userId, type: notification.type } },
        select: { inAppEnabled: true, emailEnabled: true },
      });
      wanted = preference?.inAppEnabled === true && preference.emailEnabled === true;
    }
    if (!wanted || (notification.expiresAt !== null && notification.expiresAt <= now)) {
      await this.finish(notificationId, 'NOT_REQUESTED', now);
      return 'DONE';
    }
    if (!this.mailer.enabled || !this.directory) {
      await this.finish(notificationId, 'TRANSPORT_DISABLED', now);
      return 'DONE';
    }
    if (row.emailAttemptCount >= MAX_EMAIL_ATTEMPTS) {
      await this.finish(notificationId, 'FAILED', now);
      return 'DONE';
    }

    // Claim exactly one attempt; a concurrent worker loses and retries later.
    const claimed = await this.database.notificationOutbox.updateMany({
      where: { notificationId, emailStatus: null, emailAttemptCount: row.emailAttemptCount },
      data: { emailAttemptCount: { increment: 1 } },
    });
    if (claimed.count !== 1) return 'RETRY';

    try {
      const address = await this.directory.verifiedEmail(notification.user.keycloakSubject);
      if (!address) {
        await this.finish(notificationId, 'NO_VERIFIED_EMAIL', now);
        return 'DONE';
      }
      await this.mailer.send(
        address,
        buildNotificationEmail(notification.type, notification.url, this.webUrl),
      );
      await this.finish(notificationId, 'SENT', now);
      return 'DONE';
    } catch {
      if (row.emailAttemptCount + 1 >= MAX_EMAIL_ATTEMPTS) {
        await this.finish(notificationId, 'FAILED', now);
        return 'DONE';
      }
      await this.database.notificationOutbox.updateMany({
        where: { notificationId, emailStatus: null },
        data: { lastErrorCode: 'NOTIFICATION_EMAIL_RETRY' },
      });
      return 'RETRY';
    }
  }
}
