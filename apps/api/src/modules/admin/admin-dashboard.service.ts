import { Injectable } from '@nestjs/common';

import { apiDatabase } from '../../infrastructure/database/api-database';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Phase 25.237: aggregate counters only, no personal data. */
@Injectable()
export class AdminDashboardService {
  private readonly database = apiDatabase();

  async overview(now = new Date()) {
    const activeCard = {
      status: 'ACTIVE' as const,
      revokedAt: null,
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    };
    const since = new Date(now.getTime() - DAY_MS);
    const [users, articles, openReports, yellowCards, redCards, importJobs] = await Promise.all([
      this.database.user.groupBy({ by: ['status'], _count: { _all: true } }),
      this.database.article.groupBy({
        by: ['status'],
        where: { deletedAt: null },
        _count: { _all: true },
      }),
      this.database.moderationReport.count({ where: { status: { in: ['OPEN', 'IN_REVIEW'] } } }),
      this.database.moderationCard.count({ where: { type: 'YELLOW', ...activeCard } }),
      this.database.moderationCard.count({ where: { type: 'RED', ...activeCard } }),
      this.database.importJob.groupBy({
        by: ['status'],
        where: { createdAt: { gte: since } },
        _count: { _all: true },
      }),
    ]);

    const byStatus = (rows: { status: string; _count: { _all: number } }[]) =>
      Object.fromEntries(rows.map((row) => [row.status, row._count._all])) as Record<
        string,
        number
      >;
    const userCounts = byStatus(users);
    const articleCounts = byStatus(articles);
    const importCounts = byStatus(importJobs);
    const sum = (counts: Record<string, number>) =>
      Object.values(counts).reduce((total, value) => total + value, 0);

    return {
      asOf: now,
      users: {
        total: sum(userCounts),
        active: userCounts.ACTIVE ?? 0,
        limited: userCounts.LIMITED ?? 0,
        banned: userCounts.BANNED ?? 0,
      },
      articles: {
        published: articleCounts.PUBLISHED ?? 0,
        scheduled: articleCounts.SCHEDULED ?? 0,
        inReview: articleCounts.REVIEW ?? 0,
        drafts: articleCounts.DRAFT ?? 0,
      },
      moderation: { openReports, activeYellowCards: yellowCards, activeRedCards: redCards },
      imports: {
        last24h: sum(importCounts),
        failed: (importCounts.FAILED ?? 0) + (importCounts.DEAD_LETTER ?? 0),
        running: (importCounts.QUEUED ?? 0) + (importCounts.RUNNING ?? 0),
      },
    };
  }
}
