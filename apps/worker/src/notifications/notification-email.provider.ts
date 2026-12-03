import { Logger, type Provider } from '@nestjs/common';

import { DatabaseService } from '../database/database.service';
import { KeycloakUserDirectory } from './keycloak-user-directory';
import { NotificationEmailDelivery } from './notification-email-delivery';
import { loadNotificationMailConfig } from './notification-mail.config';
import { NotificationMailer } from './notification-mailer';

export const NOTIFICATION_EMAIL_DELIVERY = Symbol('NOTIFICATION_EMAIL_DELIVERY');

/**
 * Invalid mail configuration never stops the worker (imports, publishing and
 * sanction expiry keep running): e-mail is then reported as disabled and
 * in-app notifications are unaffected. The reason is logged by code only.
 */
export const notificationEmailDeliveryProvider: Provider = {
  provide: NOTIFICATION_EMAIL_DELIVERY,
  inject: [DatabaseService],
  useFactory: (database: DatabaseService) => {
    const logger = new Logger('NotificationEmail');
    try {
      const config = loadNotificationMailConfig(process.env);
      const mailer = new NotificationMailer(config);
      const directory = config.directory ? new KeycloakUserDirectory(config.directory) : null;
      if (mailer.enabled && !directory) {
        logger.warn('E-mail transport configured but no Keycloak mailer client; e-mail disabled');
      }
      return new NotificationEmailDelivery(database.client, mailer, directory, config.webUrl);
    } catch (error) {
      logger.error(
        'Notification e-mail disabled: ' + (error instanceof Error ? error.message : 'INVALID'),
      );
      return new NotificationEmailDelivery(
        database.client,
        new NotificationMailer({
          transport: { kind: 'disabled' },
          from: 'noreply@kurvenfunk.at',
          fromName: 'KURVENFUNK',
          replyTo: 'noreply@kurvenfunk.at',
          webUrl: '',
          directory: null,
        }),
        null,
        '',
      );
    }
  },
};
