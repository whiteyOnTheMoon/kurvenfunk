import { createLogger } from '@kurvenfunk/logger';
import {
  QUEUE_NAMES,
  SEARCH_API_KEY_UID,
  SEARCH_INDEXES,
  type SearchIndexName,
} from '@kurvenfunk/types';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Queue } from 'bullmq';
import { DatabaseService } from '../database/database.service';
import { MeiliClient } from './meili-client';
import { INDEX_SETTINGS, sourcesFor, type SourceRows } from './search-documents';

const logger = createLogger({ service: 'worker' });

export const ALL_SEARCH_INDEXES = Object.values(SEARCH_INDEXES) as SearchIndexName[];
const BATCH = 500;
/** Re-read a little before the watermark to cover in-flight transactions. */
export const WATERMARK_OVERLAP_MS = 120_000;
const WATERMARK_KEY = 'kurvenfunk:search-index:watermark';

export interface WatermarkStore {
  get(): Promise<Date | null>;
  set(value: Date): Promise<void>;
}

/**
 * Phase 24 (230–232, 235, 236): keeps Meilisearch in sync with PostgreSQL.
 * PostgreSQL stays the source of truth; every index can be rebuilt from it
 * without downtime (build into `<uid>_rebuild`, then swap).
 */
@Injectable()
export class SearchIndexService {
  private readonly meili: MeiliClient | null;
  private readonly sources: Record<SearchIndexName, SourceRows>;
  private readonly watermark: WatermarkStore;

  constructor(
    database: DatabaseService,
    config: ConfigService,
    @InjectQueue(QUEUE_NAMES.SEARCH_INDEX) queue: Queue,
  ) {
    const key = config.get<string>('MEILI_MASTER_KEY');
    this.meili = key
      ? new MeiliClient(config.get<string>('MEILI_URL', 'http://meilisearch:7700'), key)
      : null;
    this.sources = sourcesFor(database.client);
    this.watermark = {
      get: async () => {
        const value = await (await queue.getBackend().client).get(WATERMARK_KEY);
        return value ? new Date(value) : null;
      },
      set: async (value) => {
        await (await queue.getBackend().client).set(WATERMARK_KEY, value.toISOString());
      },
    };
  }

  get enabled(): boolean {
    return this.meili !== null;
  }

  /** For tests: swap collaborators without Nest. */
  static forTesting(
    meili: MeiliClient,
    sources: Record<SearchIndexName, SourceRows>,
    watermark: WatermarkStore,
  ): SearchIndexService {
    const service = Object.create(SearchIndexService.prototype) as SearchIndexService;
    Object.assign(service, { meili, sources, watermark });
    return service;
  }

  private client(): MeiliClient {
    if (!this.meili) throw new Error('SEARCH_INDEX_DISABLED');
    return this.meili;
  }

  /** 233: the API's key may only search the public indexes. */
  async ensureSearchKey(): Promise<void> {
    await this.client().ensureKey(
      SEARCH_API_KEY_UID,
      'kurvenfunk-public-search',
      ['search'],
      ALL_SEARCH_INDEXES,
    );
  }

  /** Indexes that do not exist yet (fresh install or lost Meili volume). */
  async missingIndexes(): Promise<SearchIndexName[]> {
    const meili = this.client();
    const missing: SearchIndexName[] = [];
    for (const uid of ALL_SEARCH_INDEXES) {
      if (!(await meili.indexExists(uid))) missing.push(uid);
    }
    return missing;
  }

  /** 236: complete rebuild from PostgreSQL, atomically swapped in. */
  async reindex(uids: SearchIndexName[] = ALL_SEARCH_INDEXES, now = new Date()): Promise<number> {
    const meili = this.client();
    await this.ensureSearchKey();
    let total = 0;
    for (const uid of uids) {
      const rebuild = uid + '_rebuild';
      if (await meili.indexExists(rebuild)) await meili.deleteIndex(rebuild);
      await meili.createIndex(rebuild);
      await meili.updateSettings(rebuild, INDEX_SETTINGS[uid]);
      let afterId: string | null = null;
      for (;;) {
        const { documents, lastId } = await this.sources[uid].visible(null, afterId, BATCH, now);
        if (documents.length > 0) await meili.upsertDocuments(rebuild, documents);
        total += documents.length;
        if (documents.length < BATCH || !lastId) break;
        afterId = lastId;
      }
      if (!(await meili.indexExists(uid))) await meili.createIndex(uid);
      await meili.swapIndexes(uid, rebuild);
      await meili.deleteIndex(rebuild);
    }
    // Changes during the rebuild are picked up thanks to the overlap.
    await this.watermark.set(now);
    logger.info('Search reindex completed', {
      event: 'search-index.reindex.completed',
      metadata: { indexes: uids, documents: total },
    });
    return total;
  }

  /** 235: incremental sync of everything changed since the last run. */
  async sync(now = new Date()): Promise<{ upserted: number; deleted: number }> {
    const meili = this.client();
    const last = await this.watermark.get();
    if (!last) {
      await this.reindex(ALL_SEARCH_INDEXES, now);
      return { upserted: 0, deleted: 0 };
    }
    // A lost Meili volume must not be refilled without settings.
    const missing = await this.missingIndexes();
    if (missing.length > 0) await this.reindex(missing, now);
    const since = new Date(last.getTime() - WATERMARK_OVERLAP_MS);
    let upserted = 0;
    let deleted = 0;
    for (const uid of ALL_SEARCH_INDEXES.filter((index) => !missing.includes(index))) {
      const source = this.sources[uid];
      const changed = await source.changedSince(since);
      for (let offset = 0; offset < changed.length; offset += BATCH) {
        const ids = changed.slice(offset, offset + BATCH);
        const { documents } = await source.visible(ids, null, BATCH, now);
        const visible = new Set(documents.map((document) => (document as { id: string }).id));
        const gone = ids.filter((id) => !visible.has(id));
        if (documents.length > 0) await meili.upsertDocuments(uid, documents);
        // Unpublished, deleted, hidden or deactivated: remove from search.
        if (gone.length > 0) await meili.deleteDocuments(uid, gone);
        upserted += documents.length;
        deleted += gone.length;
      }
    }
    await this.watermark.set(now);
    if (upserted + deleted > 0) {
      logger.info('Search sync completed', {
        event: 'search-index.sync.completed',
        metadata: { upserted, deleted },
      });
    }
    return { upserted, deleted };
  }
}
