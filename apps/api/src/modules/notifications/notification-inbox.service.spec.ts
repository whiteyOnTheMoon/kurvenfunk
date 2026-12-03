import { NotFoundException } from '@nestjs/common';

import { NotificationInboxService } from './notification-inbox.service';

const updateMany = jest.fn();
const findFirst = jest.fn();

jest.mock('@kurvenfunk/database', () => ({
  createPrismaClient: jest.fn(() => ({
    notification: { updateMany, findFirst },
  })),
}));

const USER = '11111111-1111-4111-8111-111111111111';
const ID = '22222222-2222-4222-8222-222222222222';
const NOW = new Date('2026-12-03T18:00:00.000Z');

describe('NotificationInboxService read state (23.227)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    updateMany.mockResolvedValue({ count: 1 });
  });

  it('marks only the own, unexpired, still unread notification as read', async () => {
    findFirst.mockResolvedValue({ id: ID, readAt: NOW });
    const service = new NotificationInboxService();

    await expect(service.setReadState(USER, ID, true, NOW)).resolves.toEqual({
      id: ID,
      readAt: NOW,
    });

    const visible = { id: ID, userId: USER, OR: [{ expiresAt: null }, { expiresAt: { gt: NOW } }] };
    expect(updateMany).toHaveBeenCalledWith({
      where: { ...visible, readAt: null },
      data: { readAt: NOW },
    });
    expect(findFirst).toHaveBeenCalledWith({
      where: visible,
      select: { id: true, readAt: true },
    });
  });

  it('marks unread only when currently read and never touches other fields', async () => {
    findFirst.mockResolvedValue({ id: ID, readAt: null });
    const service = new NotificationInboxService();

    await service.setReadState(USER, ID, false, NOW);

    expect(updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: ID, userId: USER, readAt: { not: null } }) as object,
      data: { readAt: null },
    });
  });

  it('answers 404 for foreign, expired or unknown notifications', async () => {
    updateMany.mockResolvedValue({ count: 0 });
    findFirst.mockResolvedValue(null);
    const service = new NotificationInboxService();

    await expect(service.setReadState(USER, ID, true, NOW)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('marks all only up to the client cutoff, never in the future', async () => {
    updateMany.mockResolvedValue({ count: 3 });
    const service = new NotificationInboxService();
    const before = new Date('2026-12-03T17:59:00.000Z');

    await expect(service.markAllRead(USER, before, NOW)).resolves.toEqual({ updated: 3 });
    expect(updateMany).toHaveBeenLastCalledWith({
      where: {
        userId: USER,
        readAt: null,
        createdAt: { lte: before },
        OR: [{ expiresAt: null }, { expiresAt: { gt: NOW } }],
      },
      data: { readAt: NOW },
    });

    const future = new Date('2027-01-01T00:00:00.000Z');
    await service.markAllRead(USER, future, NOW);
    expect(updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ createdAt: { lte: NOW } }) as object,
      }),
    );
  });
});
