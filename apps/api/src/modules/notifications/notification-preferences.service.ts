import { type DatabaseClient } from '@kurvenfunk/database';
import {
  NOTIFICATION_TYPE_POLICIES,
  NOTIFICATION_TYPES,
  type NotificationKind,
} from '@kurvenfunk/types';
import { BadRequestException, Injectable } from '@nestjs/common';

import { apiDatabase } from '../../infrastructure/database/api-database';

/**
 * Masterplan 229: per type "In App | E-Mail | Aus". E-mail is only offered on
 * top of the in-app message, so the stored pair (inAppEnabled, emailEnabled)
 * is always one of three channels. Mandatory moderation/sanction types are
 * locked to in-app + e-mail and cannot be switched off.
 */
export const NOTIFICATION_CHANNELS = ['IN_APP', 'IN_APP_EMAIL', 'OFF'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export interface NotificationPreferenceItem {
  type: NotificationKind;
  channel: NotificationChannel;
  locked: boolean;
}

export interface DeliveryChannels {
  inApp: boolean;
  email: boolean;
}

export const DEFAULT_CHANNEL: NotificationChannel = 'IN_APP';

export function channelOf(row: { inAppEnabled: boolean; emailEnabled: boolean } | null) {
  if (!row) return DEFAULT_CHANNEL;
  if (!row.inAppEnabled) return 'OFF';
  return row.emailEnabled ? 'IN_APP_EMAIL' : 'IN_APP';
}

export function deliveryFor(
  type: NotificationKind,
  channel: NotificationChannel,
): DeliveryChannels {
  if (NOTIFICATION_TYPE_POLICIES[type].mandatoryInApp) return { inApp: true, email: true };
  return { inApp: channel !== 'OFF', email: channel === 'IN_APP_EMAIL' };
}

@Injectable()
export class NotificationPreferencesService {
  private readonly database: DatabaseClient = apiDatabase();

  async listForUser(userId: string): Promise<{ items: NotificationPreferenceItem[] }> {
    const rows = await this.database.notificationPreference.findMany({
      where: { userId },
      select: { type: true, inAppEnabled: true, emailEnabled: true },
    });
    const byType = new Map(rows.map((row) => [row.type, row]));
    return {
      items: NOTIFICATION_TYPES.map((type) =>
        NOTIFICATION_TYPE_POLICIES[type].mandatoryInApp
          ? { type, channel: 'IN_APP_EMAIL', locked: true }
          : { type, channel: channelOf(byType.get(type) ?? null), locked: false },
      ),
    };
  }

  async update(
    userId: string,
    items: readonly { type: NotificationKind; channel: NotificationChannel }[],
  ): Promise<{ items: NotificationPreferenceItem[] }> {
    for (const item of items) {
      if (NOTIFICATION_TYPE_POLICIES[item.type].mandatoryInApp && item.channel !== 'IN_APP_EMAIL') {
        throw new BadRequestException({
          code: 'NOTIFICATION_PREFERENCE_LOCKED',
          message: 'Moderations- und Sicherheitsnachrichten können nicht deaktiviert werden.',
        });
      }
    }
    const editable = items.filter((item) => !NOTIFICATION_TYPE_POLICIES[item.type].mandatoryInApp);
    await this.database.$transaction(
      editable.map((item) =>
        this.database.notificationPreference.upsert({
          where: { userId_type: { userId, type: item.type } },
          create: {
            userId,
            type: item.type,
            inAppEnabled: item.channel !== 'OFF',
            emailEnabled: item.channel === 'IN_APP_EMAIL',
          },
          update: {
            inAppEnabled: item.channel !== 'OFF',
            emailEnabled: item.channel === 'IN_APP_EMAIL',
          },
        }),
      ),
    );
    return this.listForUser(userId);
  }

  /** Effective channels for one recipient and type (used by producers and e-mail). */
  async deliveryChannels(userId: string, type: NotificationKind): Promise<DeliveryChannels> {
    if (NOTIFICATION_TYPE_POLICIES[type].mandatoryInApp) return { inApp: true, email: true };
    const row = await this.database.notificationPreference.findUnique({
      where: { userId_type: { userId, type } },
      select: { inAppEnabled: true, emailEnabled: true },
    });
    return deliveryFor(type, channelOf(row));
  }
}
