import { createLogger } from '@kurvenfunk/logger';
import { QUEUE_NAMES } from '@kurvenfunk/types';
import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';

import { PrivacyRetentionService } from './privacy-retention.service';

const logger = createLogger({ service: 'worker' });
export const PRIVACY_RETENTION_JOB = 'privacy-retention';

@Processor(QUEUE_NAMES.CLEANUP)
export class PrivacyRetentionProcessor extends WorkerHost {
  constructor(private readonly retention: PrivacyRetentionService) {
    super();
  }

  async process(job: Job): Promise<void> {
    if (job.name !== PRIVACY_RETENTION_JOB) return;
    try {
      await this.retention.run();
    } catch (error: unknown) {
      logger.error('Privacy retention failed', {
        event: 'queue.job.failed',
        metadata: { queue: QUEUE_NAMES.CLEANUP, jobId: job.id, jobName: job.name },
      });
      throw error;
    }
  }
}

/** Daily at 03:20 Europe/Vienna (outside the search rebuild at 03:40). */
@Injectable()
export class PrivacyRetentionScheduler implements OnApplicationBootstrap {
  constructor(@InjectQueue(QUEUE_NAMES.CLEANUP) private readonly queue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.queue.upsertJobScheduler(
      'privacy-retention-daily',
      { pattern: '20 3 * * *', tz: 'Europe/Vienna' },
      { name: PRIVACY_RETENTION_JOB, data: {} },
    );
    logger.info('Privacy retention scheduler registered', {
      event: 'privacy-retention.scheduler.registered',
    });
  }
}
