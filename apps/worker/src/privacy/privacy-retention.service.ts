import type { DatabaseClient } from '@kurvenfunk/database';
import { createLogger } from '@kurvenfunk/logger';
import { Injectable } from '@nestjs/common';

import { DatabaseService } from '../database/database.service';
import { cutoff, PURGED_IP_HASH, RETENTION } from './retention-policy';

const logger = createLogger({ service: 'worker' });
const BATCH = 500;
/** Bounded work per run; the next daily run continues. */
const MAX_BATCHES = 200;

export interface RetentionResult {
  ipHashesPurged: number;
  ipBlocksDeleted: number;
  cardsDeleted: number;
  sanctionsDeleted: number;
  appealsDeleted: number;
  auditLogsDeleted: number;
}

/** Ended = not ACTIVE and its end (revocation or expiry) lies before `before`. */
function endedBefore(before: Date) {
  return {
    status: { not: 'ACTIVE' as const },
    OR: [{ revokedAt: { lt: before } }, { revokedAt: null, expiresAt: { lt: before } }],
  };
}

/**
 * Phase 26 (248, 249): deletes or anonymises data once its retention period
 * has passed. Active blocks, cards and sanctions are never touched, however
 * old they are. Runs daily in the cleanup queue.
 */
@Injectable()
export class PrivacyRetentionService {
  private readonly db: DatabaseClient;

  constructor(database: DatabaseService) {
    this.db = database.client;
  }

  async run(now = new Date()): Promise<RetentionResult> {
    const result: RetentionResult = {
      ipHashesPurged: await this.purgeIpHashes(now),
      ...(await this.deleteEndedModeration(now)),
      auditLogsDeleted: await this.deleteOldAuditLogs(now),
    };
    logger.info('Privacy retention completed', {
      event: 'privacy-retention.completed',
      metadata: { ...result },
    });
    return result;
  }

  /** 248: IP hashes of ended blocks are overwritten 30 days after the end. */
  private async purgeIpHashes(now: Date): Promise<number> {
    const before = cutoff(now, RETENTION.ipHashDays);
    const { count } = await this.db.iPBlock.updateMany({
      where: {
        ipHash: { not: PURGED_IP_HASH },
        OR: [{ active: false, deactivatedAt: { lt: before } }, { expiresAt: { lt: before } }],
      },
      data: { ipHash: PURGED_IP_HASH, hashKeyVersion: PURGED_IP_HASH, internalNote: null },
    });
    return count;
  }

  /** 249: ended cards and sanctions (with their appeals) after two years. */
  private async deleteEndedModeration(now: Date) {
    const before = cutoff(now, RETENTION.moderationDays);
    let cardsDeleted = 0;
    let sanctionsDeleted = 0;
    let appealsDeleted = 0;
    let ipBlocksDeleted = 0;

    for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
      const sanctions = await this.db.sanction.findMany({
        where: endedBefore(before),
        select: { id: true },
        take: BATCH,
      });
      if (sanctions.length === 0) break;
      const ids = sanctions.map((row) => row.id);
      const [appeals, deleted] = await this.db.$transaction([
        this.db.appeal.deleteMany({ where: { sanctionId: { in: ids } } }),
        this.db.sanction.deleteMany({ where: { id: { in: ids } } }),
      ]);
      appealsDeleted += appeals.count;
      sanctionsDeleted += deleted.count;
      if (sanctions.length < BATCH) break;
    }

    for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
      const cards = await this.db.moderationCard.findMany({
        where: endedBefore(before),
        select: { id: true },
        take: BATCH,
      });
      if (cards.length === 0) break;
      const ids = cards.map((row) => row.id);
      const [appeals, deleted] = await this.db.$transaction([
        this.db.appeal.deleteMany({ where: { moderationCardId: { in: ids } } }),
        // Sanctions keep their own lifecycle; only the link is cleared (SetNull).
        this.db.moderationCard.deleteMany({ where: { id: { in: ids } } }),
      ]);
      appealsDeleted += appeals.count;
      cardsDeleted += deleted.count;
      if (cards.length < BATCH) break;
    }

    // Ended IP block stubs (hash already purged) after the same period.
    const { count } = await this.db.iPBlock.deleteMany({
      where: {
        ipHash: PURGED_IP_HASH,
        OR: [{ active: false, deactivatedAt: { lt: before } }, { expiresAt: { lt: before } }],
      },
    });
    ipBlocksDeleted = count;

    return { cardsDeleted, sanctionsDeleted, appealsDeleted, ipBlocksDeleted };
  }

  /** 249: audit entries after three years. */
  private async deleteOldAuditLogs(now: Date): Promise<number> {
    const before = cutoff(now, RETENTION.auditDays);
    let deleted = 0;
    for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
      const rows = await this.db.auditLog.findMany({
        where: { occurredAt: { lt: before } },
        select: { id: true },
        take: BATCH,
      });
      if (rows.length === 0) break;
      const { count } = await this.db.auditLog.deleteMany({
        where: { id: { in: rows.map((row) => row.id) } },
      });
      deleted += count;
      if (rows.length < BATCH) break;
    }
    return deleted;
  }
}
