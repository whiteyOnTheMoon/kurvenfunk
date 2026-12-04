import type { DatabaseClient } from '@kurvenfunk/database';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';

import { apiDatabase } from '../../infrastructure/database/api-database';
import { KeycloakSessionRevoker } from '../moderation/keycloak-session-revoker';
import { deletedSubjectMarker } from '../users/users.service';

/** Confirmation word for accounts that never chose a nickname. */
export const ACCOUNT_DELETION_FALLBACK_CONFIRMATION = 'LÖSCHEN';

/** Staff must lose their roles first, so no team access disappears by accident. */
const STAFF_ROLES = new Set(['MODERATOR', 'EDITOR', 'ADMIN', 'SUPERADMIN']);

function keycloakUnavailable(): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: 'ACCOUNT_DELETION_UNAVAILABLE',
    message: 'Die Accountlöschung ist vorübergehend nicht verfügbar.',
  });
}

/**
 * Phase 26.251: self-service account deletion.
 *
 * The user row stays as an anonymous tombstone: forum threads/posts and
 * moderation history keep a valid reference and show "Gelöschter Benutzer".
 * Profile, roles, reactions, subscriptions, read states, notifications and
 * preferences are deleted. The Keycloak identity is deleted inside the
 * transaction: if Keycloak refuses, nothing in the database changes.
 */
@Injectable()
export class AccountDeletionService {
  private readonly logger = new Logger(AccountDeletionService.name);

  constructor(
    private readonly keycloak: KeycloakSessionRevoker,
    private readonly database: DatabaseClient = apiDatabase(),
  ) {}

  async deleteOwnAccount(
    userId: string,
    keycloakSubject: string,
    confirmation: string,
    requestId?: string,
  ): Promise<{ deleted: true }> {
    if (!this.keycloak.isConfigured) throw keycloakUnavailable();

    const user = await this.database.user.findUnique({
      where: { id: userId },
      select: {
        nickname: true,
        deletedAt: true,
        roleAssignments: { select: { role: true } },
      },
    });
    if (!user || user.deletedAt) {
      throw new ConflictException({
        code: 'ACCOUNT_ALREADY_DELETED',
        message: 'Dieser Account wurde bereits gelöscht.',
      });
    }

    const expected = user.nickname ?? ACCOUNT_DELETION_FALLBACK_CONFIRMATION;
    if (confirmation.trim().toLowerCase() !== expected.toLowerCase()) {
      throw new ForbiddenException({
        code: 'ACCOUNT_DELETION_CONFIRMATION_MISMATCH',
        message: 'Die Bestätigung stimmt nicht mit deinem Nickname überein.',
      });
    }

    if (user.roleAssignments.some((assignment) => STAFF_ROLES.has(assignment.role))) {
      throw new ConflictException({
        code: 'ACCOUNT_DELETION_STAFF_ROLE',
        message:
          'Accounts mit Team-Rolle können nicht selbst gelöscht werden. Bitte wende dich an die Administration.',
      });
    }

    await this.database.$transaction(
      async (tx) => {
        const tombstoned = await tx.user.updateMany({
          where: { id: userId, deletedAt: null, keycloakSubject },
          data: {
            keycloakSubject: deletedSubjectMarker(keycloakSubject),
            nickname: null,
            fanPreference: 'UNSET',
            favoriteClubId: null,
            deletedAt: new Date(),
          },
        });
        if (tombstoned.count !== 1) {
          throw new ConflictException({
            code: 'ACCOUNT_ALREADY_DELETED',
            message: 'Dieser Account wurde bereits gelöscht.',
          });
        }

        await tx.profile.deleteMany({ where: { userId } });
        await tx.userRoleAssignment.deleteMany({ where: { userId } });
        await tx.reaction.deleteMany({ where: { userId } });
        await tx.threadSubscription.deleteMany({ where: { userId } });
        await tx.threadReadState.deleteMany({ where: { userId } });
        await tx.notification.deleteMany({ where: { userId } });
        await tx.notificationPreference.deleteMany({ where: { userId } });

        await tx.auditLog.create({
          data: {
            actorType: 'USER',
            actorUserId: userId,
            action: 'ACCOUNT_DELETED',
            category: 'ACCOUNT',
            targetType: 'USER',
            targetId: userId,
            targetUserId: userId,
            requestId: requestId ?? null,
          },
        });

        // Last step: once Keycloak confirms, the identity is gone for good.
        if (!(await this.keycloak.deleteUser(keycloakSubject))) {
          throw keycloakUnavailable();
        }
      },
      { timeout: 20_000 },
    );

    this.logger.log(`ACCOUNT_DELETED userId=${userId}`);
    return { deleted: true };
  }
}
