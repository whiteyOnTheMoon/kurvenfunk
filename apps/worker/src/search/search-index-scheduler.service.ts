import { createLogger } from '@kurvenfunk/logger';
import { QUEUE_NAMES, SEARCH_INDEX_JOB_NAMES } from '@kurvenfunk/types';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Queue } from 'bullmq';
import { SearchIndexService } from './search-index.service';

const logger = createLogger({ service: 'worker' });

/** Incremental sync every minute, full rebuild nightly (03:40 Vienna). */
@Injectable()
export class SearchIndexSchedulerService implements OnApplicationBootstrap {
  constructor(
    @InjectQueue(QUEUE_NAMES.SEARCH_INDEX) private readonly queue: Queue,
    private readonly search: SearchIndexService,
    private readonly config: ConfigService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.search.enabled) {
      logger.warn('Search indexing disabled (MEILI_MASTER_KEY missing)', {
        event: 'search-index.disabled',
      });
      return;
    }
    await this.queue.upsertJobScheduler(
      'search-index-sync',
      { every: this.config.get<number>('SEARCH_SYNC_INTERVAL_MS', 60_000) },
      { name: SEARCH_INDEX_JOB_NAMES.SYNC, data: {} },
    );
    await this.queue.upsertJobScheduler(
      'search-index-nightly-reindex',
      { pattern: '40 3 * * *', tz: 'Europe/Vienna' },
      { name: SEARCH_INDEX_JOB_NAMES.REINDEX, data: {} },
    );
    // Self-healing after a lost Meili volume; must not block worker start.
    try {
      await this.search.ensureSearchKey();
      if ((await this.search.missingIndexes()).length > 0) {
        await this.queue.add(
          SEARCH_INDEX_JOB_NAMES.REINDEX,
          {},
          { jobId: 'search-reindex-startup' },
        );
      }
    } catch (error: unknown) {
      logger.warn('Search index check failed; sync will retry', {
        event: 'search-index.startup-check.failed',
        metadata: { code: error instanceof Error ? error.message : 'UNKNOWN' },
      });
    }
    logger.info('Search index schedulers registered', {
      event: 'search-index.scheduler.registered',
    });
  }
}
