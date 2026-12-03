import { BadRequestException } from '@nestjs/common';
import { NOTIFICATION_TYPES } from '@kurvenfunk/types';

import { NotificationsService } from './notifications.service';
import {
  channelOf,
  deliveryFor,
  NotificationPreferencesService,
} from './notification-preferences.service';
import { updatePreferencesSchema } from './notification-preferences.controller';

const database = {
  notificationPreference: { findMany: jest.fn(), findUnique: jest.fn(), upsert: jest.fn() },
  notification: { create: jest.fn(), findUnique: jest.fn() },
  notificationOutbox: { create: jest.fn() },
  $transaction: jest.fn(),
};
jest.mock('@kurvenfunk/database', () => ({ createPrismaClient: () => database }));
jest.mock('../auth/auth.guard', () => ({ AuthGuard: jest.fn() }));
jest.mock('../auth/keycloak-jwt.service', () => ({ KeycloakJwtService: jest.fn() }));

const USER = '11111111-1111-4111-8111-111111111111';
const ACTOR = '22222222-2222-4222-8222-222222222222';
const SOURCE = '33333333-3333-4333-8333-333333333333';

describe('23.229 notification preferences', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    database.$transaction.mockImplementation((input: unknown) =>
      Array.isArray(input) ? Promise.all(input) : (input as (db: unknown) => unknown)(database),
    );
  });

  it('maps the stored pair onto exactly three channels, defaulting to in-app', () => {
    expect(channelOf(null)).toBe('IN_APP');
    expect(channelOf({ inAppEnabled: true, emailEnabled: false })).toBe('IN_APP');
    expect(channelOf({ inAppEnabled: true, emailEnabled: true })).toBe('IN_APP_EMAIL');
    expect(channelOf({ inAppEnabled: false, emailEnabled: true })).toBe('OFF');
    expect(deliveryFor('COMMENT_REPLY', 'OFF')).toEqual({ inApp: false, email: false });
    expect(deliveryFor('YELLOW_CARD', 'OFF')).toEqual({ inApp: true, email: true });
  });

  it('lists every type in a stable order and locks moderation/sanction types', async () => {
    database.notificationPreference.findMany.mockResolvedValue([
      { type: 'COMMENT_REPLY', inAppEnabled: false, emailEnabled: false },
      { type: 'THREAD_REPLY', inAppEnabled: true, emailEnabled: true },
      // A stray row for a locked type never weakens it.
      { type: 'BAN', inAppEnabled: false, emailEnabled: false },
    ]);
    const { items } = await new NotificationPreferencesService().listForUser(USER);
    expect(items.map((item) => item.type)).toEqual([...NOTIFICATION_TYPES]);
    const byType = Object.fromEntries(items.map((item) => [item.type, item]));
    expect(byType.COMMENT_REPLY).toEqual({ type: 'COMMENT_REPLY', channel: 'OFF', locked: false });
    expect(byType.THREAD_REPLY.channel).toBe('IN_APP_EMAIL');
    expect(byType.APPEAL).toEqual({ type: 'APPEAL', channel: 'IN_APP', locked: false });
    for (const type of ['YELLOW_CARD', 'BLUE_CARD', 'RED_CARD', 'LIMITED', 'BAN']) {
      expect(byType[type]).toEqual({ type, channel: 'IN_APP_EMAIL', locked: true });
    }
    expect(database.notificationPreference.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: USER } }),
    );
  });

  it('refuses to switch off a locked type and writes nothing', async () => {
    await expect(
      new NotificationPreferencesService().update(USER, [
        { type: 'COMMENT_REPLY', channel: 'OFF' },
        { type: 'RED_CARD', channel: 'OFF' },
      ]),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(database.notificationPreference.upsert).not.toHaveBeenCalled();
  });

  it('upserts only own editable rows in one transaction', async () => {
    database.notificationPreference.findMany.mockResolvedValue([]);
    database.notificationPreference.upsert.mockResolvedValue({});
    await new NotificationPreferencesService().update(USER, [
      { type: 'COMMENT_REPLY', channel: 'IN_APP_EMAIL' },
      { type: 'SYSTEM', channel: 'OFF' },
      { type: 'BAN', channel: 'IN_APP_EMAIL' },
    ]);
    expect(database.$transaction).toHaveBeenCalledTimes(1);
    expect(database.notificationPreference.upsert).toHaveBeenCalledTimes(2);
    expect(database.notificationPreference.upsert).toHaveBeenCalledWith({
      where: { userId_type: { userId: USER, type: 'COMMENT_REPLY' } },
      create: { userId: USER, type: 'COMMENT_REPLY', inAppEnabled: true, emailEnabled: true },
      update: { inAppEnabled: true, emailEnabled: true },
    });
    expect(database.notificationPreference.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { inAppEnabled: false, emailEnabled: false } }),
    );
  });

  it('validates the request body strictly', () => {
    const ok = { items: [{ type: 'COMMENT_REPLY', channel: 'OFF' }] };
    expect(updatePreferencesSchema.safeParse(ok).success).toBe(true);
    for (const bad of [
      { items: [] },
      { items: [{ type: 'COMMENT_REPLY', channel: 'EMAIL_ONLY' }] },
      { items: [{ type: 'UNKNOWN', channel: 'OFF' }] },
      { items: [{ type: 'COMMENT_REPLY', channel: 'OFF', userId: USER }] },
      { items: [ok.items[0], ok.items[0]] },
      { ...ok, userId: USER },
    ]) {
      expect(updatePreferencesSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('suppresses an optional notification that the recipient switched off', async () => {
    database.notificationPreference.findUnique.mockResolvedValue({
      inAppEnabled: false,
      emailEnabled: false,
    });
    await expect(
      new NotificationsService().persist({
        userId: USER,
        type: 'COMMENT_REPLY',
        eventKey: 'comment-reply:' + SOURCE,
        sourceType: 'COMMENT',
        sourceId: SOURCE,
        actorUserId: ACTOR,
        url: '/artikel/x',
      }),
    ).resolves.toEqual({ status: 'SKIPPED_PREFERENCE', id: null });
    expect(database.notification.create).not.toHaveBeenCalled();
  });

  it('never consults preferences for mandatory moderation messages', async () => {
    database.notification.create.mockResolvedValue({ id: SOURCE });
    database.notificationOutbox.create.mockResolvedValue({});
    await expect(
      new NotificationsService().persist({
        userId: USER,
        type: 'RED_CARD',
        eventKey: 'red-card:' + SOURCE,
        sourceType: 'MODERATION_CARD',
        sourceId: SOURCE,
      }),
    ).resolves.toEqual({ status: 'CREATED', id: SOURCE });
    expect(database.notificationPreference.findUnique).not.toHaveBeenCalled();
  });
});
