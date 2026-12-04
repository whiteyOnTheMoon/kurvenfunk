import { createHash } from 'node:crypto';

import { type DatabaseClient, type Prisma } from '@kurvenfunk/database';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { apiDatabase } from '../../infrastructure/database/api-database';

export interface SyncedUser {
  id: string;
  keycloakSubject: string;
  status: 'ACTIVE' | 'LIMITED' | 'BANNED';
  fanPreference: 'CLUB' | 'NEUTRAL' | 'UNSET';
  favoriteClubId: string | null;
  onboardingCompleted: boolean;
  roles: ('USER' | 'TRUSTED_USER' | 'MODERATOR' | 'EDITOR' | 'ADMIN' | 'SUPERADMIN')[];
}

/**
 * Phase 26.251: the tombstone of a deleted account keeps only a one-way
 * marker of its former Keycloak subject. It blocks re-provisioning from a
 * still valid access token, without keeping the subject itself.
 */
export function deletedSubjectMarker(keycloakSubject: string): string {
  return 'deleted:' + createHash('sha256').update(keycloakSubject).digest('hex');
}

function syncedUserSelect() {
  return {
    id: true,
    keycloakSubject: true,
    status: true,
    fanPreference: true,
    favoriteClubId: true,
    onboardingCompleted: true,
    roleAssignments: {
      where: {
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      select: {
        role: true,
      },
    },
  } satisfies Prisma.UserSelect;
}

@Injectable()
export class UsersService {
  private readonly database: DatabaseClient = apiDatabase();

  async syncKeycloakUser(keycloakSubject: string): Promise<SyncedUser> {
    let user = await this.database.user.findUnique({
      where: { keycloakSubject },
      select: syncedUserSelect(),
    });

    if (!user) {
      const tombstone = await this.database.user.findUnique({
        where: { keycloakSubject: deletedSubjectMarker(keycloakSubject) },
        select: { id: true },
      });
      if (tombstone) {
        throw new UnauthorizedException({
          code: 'ACCOUNT_DELETED',
          message: 'This account has been deleted',
        });
      }

      user = await this.database.user.upsert({
        where: { keycloakSubject },
        update: {},
        create: { keycloakSubject },
        select: syncedUserSelect(),
      });
    }

    return {
      id: user.id,
      keycloakSubject: user.keycloakSubject,
      status: user.status,
      fanPreference: user.fanPreference,
      favoriteClubId: user.favoriteClubId,
      onboardingCompleted: user.onboardingCompleted,
      roles: user.roleAssignments.map((assignment) => assignment.role),
    };
  }
}
