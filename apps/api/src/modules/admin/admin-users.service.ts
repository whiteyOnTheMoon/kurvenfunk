import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';

import { apiDatabase } from '../../infrastructure/database/api-database';
import { DirectoryUnavailableError, KeycloakDirectory } from './keycloak-directory';

export const USER_SEARCH_LIMIT = 20;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

const userSummarySelect = {
  id: true,
  keycloakSubject: true,
  nickname: true,
  status: true,
  fanPreference: true,
  onboardingCompleted: true,
  createdAt: true,
  favoriteClub: { select: { id: true, name: true, slug: true } },
  roleAssignments: {
    select: { role: true, expiresAt: true },
    orderBy: { role: 'asc' as const },
  },
} as const;

type UserRow = {
  id: string;
  keycloakSubject: string;
  nickname: string | null;
  status: string;
  fanPreference: string;
  onboardingCompleted: boolean;
  createdAt: Date;
  favoriteClub: { id: string; name: string; slug: string } | null;
  roleAssignments: { role: string; expiresAt: Date | null }[];
};

function summary(row: UserRow, now: Date) {
  return {
    id: row.id,
    nickname: row.nickname,
    status: row.status,
    fanPreference: row.fanPreference,
    onboardingCompleted: row.onboardingCompleted,
    createdAt: row.createdAt,
    favoriteClub: row.favoriteClub,
    // Expired assignments grant nothing; show only effective roles.
    roles: row.roleAssignments
      .filter((assignment) => !assignment.expiresAt || assignment.expiresAt > now)
      .map((assignment) => assignment.role),
  };
}

function directoryUnavailable(): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: 'USER_DIRECTORY_UNAVAILABLE',
    message: 'Die E-Mail-Suche ist vorübergehend nicht verfügbar.',
  });
}

/** Phase 25.238/239: administrator-only user search and detail. */
@Injectable()
export class AdminUsersService {
  private readonly database = apiDatabase();

  constructor(private readonly directory: KeycloakDirectory) {}

  /**
   * One input field: a UUID is an exact user id, an input containing "@" is
   * an e-mail fragment (looked up live in Keycloak), anything else matches the
   * nickname case-insensitively.
   */
  async search(rawQuery: unknown, now = new Date()) {
    const query = typeof rawQuery === 'string' ? rawQuery.trim() : '';
    if (query.length < 2 || query.length > 100) {
      throw new BadRequestException({
        code: 'USER_SEARCH_QUERY_INVALID',
        message: 'Bitte 2 bis 100 Zeichen eingeben.',
      });
    }

    if (UUID.test(query)) {
      const rows = await this.database.user.findMany({
        where: { OR: [{ id: query.toLowerCase() }, { keycloakSubject: query }] },
        select: userSummarySelect,
        take: 2,
      });
      return { mode: 'id' as const, items: rows.map((row) => summary(row, now)) };
    }

    if (query.includes('@')) {
      if (!this.directory.configured) throw directoryUnavailable();
      let matches;
      try {
        matches = await this.directory.searchByEmail(query, USER_SEARCH_LIMIT);
      } catch (error) {
        if (error instanceof DirectoryUnavailableError) throw directoryUnavailable();
        throw error;
      }
      const emailBySubject = new Map(matches.map((match) => [match.subject, match.email]));
      const rows = await this.database.user.findMany({
        where: { keycloakSubject: { in: [...emailBySubject.keys()] } },
        select: userSummarySelect,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: USER_SEARCH_LIMIT,
      });
      return {
        mode: 'email' as const,
        items: rows.map((row) => ({
          ...summary(row, now),
          email: emailBySubject.get(row.keycloakSubject) ?? null,
        })),
      };
    }

    const rows = await this.database.user.findMany({
      where: { nickname: { contains: query, mode: 'insensitive' } },
      select: userSummarySelect,
      orderBy: [{ nickname: 'asc' }, { id: 'asc' }],
      take: USER_SEARCH_LIMIT,
    });
    return { mode: 'nickname' as const, items: rows.map((row) => summary(row, now)) };
  }

  /**
   * Profile, status, roles and counters. Cards, sanctions, reports and audit
   * history come from the existing moderation history endpoint (same staff).
   */
  async detail(userId: string, now = new Date()) {
    const row = await this.database.user.findUnique({
      where: { id: userId },
      select: {
        ...userSummarySelect,
        updatedAt: true,
        profile: { select: { displayName: true, bio: true } },
        _count: {
          select: {
            comments: true,
            forumThreads: true,
            forumPosts: true,
            reportsCreated: true,
            reportsReceived: true,
          },
        },
      },
    });
    if (!row) {
      throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'Benutzer nicht gefunden.' });
    }

    let account: { email: string | null; emailVerified: boolean } | { unavailable: true };
    try {
      const directoryUser = this.directory.configured
        ? await this.directory.user(row.keycloakSubject)
        : undefined;
      account =
        directoryUser === undefined
          ? { unavailable: true }
          : {
              email: directoryUser?.email ?? null,
              emailVerified: directoryUser?.emailVerified ?? false,
            };
    } catch (error) {
      if (!(error instanceof DirectoryUnavailableError)) throw error;
      account = { unavailable: true };
    }

    return {
      ...summary(row, now),
      updatedAt: row.updatedAt,
      profile: row.profile,
      account,
      counts: {
        comments: row._count.comments,
        threads: row._count.forumThreads,
        posts: row._count.forumPosts,
        reportsCreated: row._count.reportsCreated,
        reportsReceived: row._count.reportsReceived,
      },
    };
  }
}
