import { createLogger } from '@kurvenfunk/logger';
import { QUEUE_NAMES, SEARCH_INDEX_JOB_NAMES } from '@kurvenfunk/types';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { SearchIndexService } from './search-index.service';

const logger = createLogger({ service: 'worker' });

/** Concurrency 1: sync and reindex never overlap. */
@Processor(QUEUE_NAMES.SEARCH_INDEX)
export class SearchIndexProcessor extends WorkerHost {
  constructor(private readonly search: SearchIndexService) {
    super();
  }

  async process(job: Job): Promise<void> {
    if (!this.search.enabled) return;
    try {
      if (job.name === SEARCH_INDEX_JOB_NAMES.REINDEX) {
        await this.search.reindex();
      } else if (job.name === SEARCH_INDEX_JOB_NAMES.SYNC) {
        await this.search.sync();
      }
    } catch (error: unknown) {
      logger.error('Search index job failed', {
        event: 'queue.job.failed',
        metadata: {
          queue: QUEUE_NAMES.SEARCH_INDEX,
          jobId: job.id,
          jobName: job.name,
          code: error instanceof Error ? error.message : 'UNKNOWN',
        },
      });
      throw error;
    }
  }
}
