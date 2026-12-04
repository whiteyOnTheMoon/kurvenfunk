jest.mock('@kurvenfunk/database', () => ({ createPrismaClient: () => ({}) }));

import type { DatabaseClient } from '@kurvenfunk/database';
import { ConflictException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';

import type { KeycloakSessionRevoker } from '../moderation/keycloak-session-revoker';
import { deletedSubjectMarker } from '../users/users.service';
import { AccountDeletionService } from './account-deletion.service';

function fakeDatabase(user: unknown) {
  const calls: string[] = [];
  const deleteMany = (name: string) =>
    jest.fn(() => {
      calls.push(name);
      return Promise.resolve({ count: 1 });
    });
  const tx = {
    user: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    profile: { deleteMany: deleteMany('profile') },
    userRoleAssignment: { deleteMany: deleteMany('roles') },
    reaction: { deleteMany: deleteMany('reactions') },
    threadSubscription: { deleteMany: deleteMany('subscriptions') },
    threadReadState: { deleteMany: deleteMany('readStates') },
    notification: { deleteMany: deleteMany('notifications') },
    notificationPreference: { deleteMany: deleteMany('preferences') },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
  };
  let committed = false;
  const database = {
    user: { findUnique: jest.fn().mockResolvedValue(user) },
    $transaction: jest.fn(async (work: (client: typeof tx) => Promise<void>) => {
      await work(tx);
      committed = true;
    }),
  };
  return {
    database: database as unknown as DatabaseClient,
    tx,
    calls,
    committed: () => committed,
  };
}

const deleteUser = jest.fn<Promise<boolean>, [string]>();

function keycloak(configured = true, deletes = true) {
  deleteUser.mockReset().mockResolvedValue(deletes);
  return { isConfigured: configured, deleteUser } as unknown as KeycloakSessionRevoker;
}

const fan = { nickname: 'Kurvenfan', deletedAt: null, roleAssignments: [{ role: 'USER' }] };

describe('AccountDeletionService', () => {
  it('tombstones the user, removes personal data and deletes the identity last', async () => {
    const db = fakeDatabase(fan);
    const idp = keycloak();
    const service = new AccountDeletionService(idp, db.database);

    await expect(service.deleteOwnAccount('u1', 'sub-1', ' kurvenFAN ', 'req-1')).resolves.toEqual({
      deleted: true,
    });

    expect(db.tx.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'u1', deletedAt: null, keycloakSubject: 'sub-1' },
      data: {
        keycloakSubject: deletedSubjectMarker('sub-1'),
        nickname: null,
        fanPreference: 'UNSET',
        favoriteClubId: null,
        deletedAt: expect.any(Date) as Date,
      },
    });
    expect(db.calls).toEqual([
      'profile',
      'roles',
      'reactions',
      'subscriptions',
      'readStates',
      'notifications',
      'preferences',
    ]);
    expect(db.tx.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'ACCOUNT_DELETED',
        targetUserId: 'u1',
      }) as unknown,
    });
    expect(deleteUser).toHaveBeenCalledWith('sub-1');
    expect(db.committed()).toBe(true);
  });

  it('rolls back when Keycloak refuses the deletion', async () => {
    const db = fakeDatabase(fan);
    const service = new AccountDeletionService(keycloak(true, false), db.database);

    await expect(service.deleteOwnAccount('u1', 'sub-1', 'Kurvenfan')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(db.committed()).toBe(false);
  });

  it('requires the nickname as confirmation, or LÖSCHEN without nickname', async () => {
    const service = new AccountDeletionService(keycloak(), fakeDatabase(fan).database);
    await expect(service.deleteOwnAccount('u1', 'sub-1', 'falsch')).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    const anonymous = fakeDatabase({ ...fan, nickname: null });
    await expect(
      new AccountDeletionService(keycloak(), anonymous.database).deleteOwnAccount(
        'u1',
        'sub-1',
        'löschen',
      ),
    ).resolves.toEqual({ deleted: true });
  });

  it('refuses staff accounts, deleted accounts and a missing Keycloak client', async () => {
    const staff = fakeDatabase({ ...fan, roleAssignments: [{ role: 'MODERATOR' }] });
    await expect(
      new AccountDeletionService(keycloak(), staff.database).deleteOwnAccount(
        'u1',
        'sub-1',
        'Kurvenfan',
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    const gone = fakeDatabase({ ...fan, deletedAt: new Date() });
    await expect(
      new AccountDeletionService(keycloak(), gone.database).deleteOwnAccount(
        'u1',
        'sub-1',
        'Kurvenfan',
      ),
    ).rejects.toMatchObject({ status: 409 });

    const unconfigured = fakeDatabase(fan);
    await expect(
      new AccountDeletionService(keycloak(false), unconfigured.database).deleteOwnAccount(
        'u1',
        'sub-1',
        'Kurvenfan',
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(unconfigured.committed()).toBe(false);
    expect(unconfigured.tx.user.updateMany).not.toHaveBeenCalled();
  });
});
