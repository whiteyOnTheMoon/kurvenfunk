import { NOTIFICATION_DISPATCH_JOB_NAME, QUEUE_NAMES } from '@kurvenfunk/types';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { BadRequestException, Inject, Optional } from '@nestjs/common';
import type { Job } from 'bullmq';

import { DatabaseService } from '../database/database.service';
import type { NotificationEmailDelivery } from '../notifications/notification-email-delivery';
import { NOTIFICATION_EMAIL_DELIVERY } from '../notifications/notification-email.provider';

const UUID_PATTERN = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

@Processor(QUEUE_NAMES.NOTIFICATIONS, { concurrency: 4 })
export class NotificationsProcessor extends WorkerHost {
  constructor(
    private readonly database: DatabaseService,
    @Optional()
    @Inject(NOTIFICATION_EMAIL_DELIVERY)
    private readonly email?: NotificationEmailDelivery,
  ) {
    super();
  }

  async process(job: Job<unknown>): Promise<void> {
    const data = job.data;
    if (
      job.name !== NOTIFICATION_DISPATCH_JOB_NAME ||
      !data ||
      typeof data !== 'object' ||
      Array.isArray(data) ||
      !('notificationId' in data) ||
      typeof data.notificationId !== 'string' ||
      !UUID_PATTERN.test(data.notificationId) ||
      Object.keys(data).length !== 1 ||
      job.id !== 'notification_' + data.notificationId.replaceAll('-', '')
    ) {
      throw new BadRequestException('NOTIFICATION_QUEUE_INVALID_JOB');
    }

    // 23.228: optional e-mail first. RETRY leaves the outbox unacknowledged,
    // so BullMQ retries and the outbox dispatcher re-queues it later; the
    // attempt counter bounds this. Never touches the notification read state.
    if (this.email && (await this.email.deliver(data.notificationId)) === 'RETRY') {
      throw new Error('NOTIFICATION_EMAIL_RETRY');
    }
    await this.database.client.notificationOutbox.updateMany({
      where: { notificationId: data.notificationId, processedAt: null },
      data: { processedAt: new Date(), lastErrorCode: null },
    });
    // Deleted recipients cascade their outbox entry; duplicate/missing jobs
    // are harmless and cannot resurrect another user's notification.
  }
}
