const upsert = jest.fn();
const findUnique = jest.fn();
const disconnect = jest.fn();

jest.mock('@kurvenfunk/database', () => ({
  createPrismaClient: () => ({
    user: {
      upsert,
      findUnique,
    },
    $disconnect: disconnect,
  }),
}));

import { UnauthorizedException } from '@nestjs/common';

import { deletedSubjectMarker, UsersService } from './users.service';

describe('UsersService', () => {
  let service: UsersService;

  beforeEach(() => {
    upsert.mockReset();
    findUnique.mockReset();
    findUnique.mockResolvedValue(null);
    disconnect.mockReset();
    service = new UsersService();
  });

  it('syncs a Keycloak subject using an atomic upsert', async () => {
    upsert.mockResolvedValue({
      id: 'kurvenfunk-user-123',
      keycloakSubject: 'keycloak-subject-123',
      status: 'ACTIVE',
      onboardingCompleted: false,
      roleAssignments: [],
    });

    await expect(service.syncKeycloakUser('keycloak-subject-123')).resolves.toEqual({
      id: 'kurvenfunk-user-123',
      keycloakSubject: 'keycloak-subject-123',
      status: 'ACTIVE',
      onboardingCompleted: false,
      roles: [],
    });

    expect(upsert).toHaveBeenCalledWith({
      where: {
        keycloakSubject: 'keycloak-subject-123',
      },
      update: {},
      create: {
        keycloakSubject: 'keycloak-subject-123',
      },
      select: {
        id: true,
        keycloakSubject: true,
        status: true,
        fanPreference: true,
        favoriteClubId: true,
        onboardingCompleted: true,
        roleAssignments: {
          where: {
            OR: [
              {
                expiresAt: null,
              },
              {
                expiresAt: {
                  gt: expect.any(Date) as Date,
                },
              },
            ],
          },
          select: {
            role: true,
          },
        },
      },
    });
  });

  it('returns an existing user without writing', async () => {
    findUnique.mockResolvedValueOnce({
      id: 'u1',
      keycloakSubject: 'sub-1',
      status: 'LIMITED',
      fanPreference: 'UNSET',
      favoriteClubId: null,
      onboardingCompleted: true,
      roleAssignments: [{ role: 'USER' }],
    });

    await expect(service.syncKeycloakUser('sub-1')).resolves.toMatchObject({
      id: 'u1',
      status: 'LIMITED',
      roles: ['USER'],
    });
    expect(upsert).not.toHaveBeenCalled();
  });

  it('251: never re-provisions a deleted account from a still valid token', async () => {
    findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'tombstone' });

    await expect(service.syncKeycloakUser('sub-gone')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(findUnique).toHaveBeenLastCalledWith({
      where: { keycloakSubject: deletedSubjectMarker('sub-gone') },
      select: { id: true },
    });
    expect(deletedSubjectMarker('sub-gone')).toMatch(/^deleted:[0-9a-f]{64}$/);
    expect(upsert).not.toHaveBeenCalled();
  });
});
