/* Phase 26 (248, 249) acceptance: privacy retention against real PostgreSQL.
 * ONLY execute against throwaway CI containers. No DEV/PROD connection.
 */
'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

const DAY = 24 * 60 * 60 * 1000;

async function main() {
  assert.match(process.env.DATABASE_URL || '', /127\.0\.0\.1:55432\/sports_ci$/);
  const { createPrismaClient } = await import('@kurvenfunk/database');
  const { PrivacyRetentionService } = require('../dist/privacy/privacy-retention.service.js');
  const db = createPrismaClient();
  const now = new Date();
  const ago = (days) => new Date(now.getTime() - days * DAY);
  const ids = {};

  try {
    const user = await db.user.create({
      data: { keycloakSubject: 'p26-' + randomUUID(), status: 'ACTIVE' },
      select: { id: true },
    });
    const userId = user.id;

    const block = (name, data) =>
      db.iPBlock
        .create({
          data: {
            ipHash: 'hash-' + name,
            hashKeyVersion: 'v1',
            reasonCode: 'TEST',
            internalNote: 'note-' + name,
            source: 'MANUAL',
            ...data,
          },
          select: { id: true },
        })
        .then((row) => (ids[name] = row.id));
    await block('ipEnded40d', { active: false, startsAt: ago(50), deactivatedAt: ago(40) });
    await block('ipEnded10d', { active: false, startsAt: ago(20), deactivatedAt: ago(10) });
    await block('ipActivePermanent', { active: true, startsAt: ago(1500) });
    await block('ipExpired3y', { active: false, startsAt: ago(1200), expiresAt: ago(1100) });

    const card = (name, data) =>
      db.moderationCard
        .create({ data: { userId, reasonCode: 'TEST', ...data }, select: { id: true } })
        .then((row) => (ids[name] = row.id));
    await card('cardExpired3y', {
      type: 'YELLOW',
      status: 'EXPIRED',
      issuedAt: ago(1200),
      expiresAt: ago(1100),
    });
    await card('cardExpired1y', {
      type: 'YELLOW',
      status: 'EXPIRED',
      issuedAt: ago(500),
      expiresAt: ago(365),
    });
    await card('cardActiveOld', { type: 'RED', status: 'ACTIVE', issuedAt: ago(1800) });
    await card('cardRevoked3y', {
      type: 'YELLOW',
      status: 'REVOKED',
      issuedAt: ago(1200),
      revokedAt: ago(1000),
      revocationReason: 'test',
    });

    const sanction = (name, data) =>
      db.sanction
        .create({ data: { userId, reasonCode: 'TEST', ...data }, select: { id: true } })
        .then((row) => (ids[name] = row.id));
    await sanction('sanctionExpired3y', {
      type: 'LIMITED',
      status: 'EXPIRED',
      startsAt: ago(1200),
      expiresAt: ago(1100),
      sourceCardId: ids.cardExpired1y,
    });
    await sanction('sanctionActiveBan', {
      type: 'ACCOUNT_BAN',
      status: 'ACTIVE',
      startsAt: ago(1500),
    });

    ids.appealOld = (
      await db.appeal.create({
        data: { userId, reason: 'test', moderationCardId: ids.cardExpired3y, status: 'REJECTED' },
        select: { id: true },
      })
    ).id;
    const audit = (name, occurredAt, data = {}) =>
      db.auditLog
        .create({
          data: {
            actorType: 'SYSTEM',
            action: 'USER_STATUS_CHANGED',
            category: 'ACCOUNT',
            targetType: 'USER',
            targetUserId: userId,
            occurredAt,
            ...data,
          },
          select: { id: true },
        })
        .then((row) => (ids[name] = row.id));
    await audit('audit4y', ago(4 * 365));
    await audit('audit2y', ago(2 * 365), { moderationCardId: ids.cardExpired3y });

    const service = new PrivacyRetentionService({ client: db });
    const result = await service.run(now);
    console.log('retention result', result);

    const ip = async (name) => db.iPBlock.findUnique({ where: { id: ids[name] } });
    assert.equal((await ip('ipEnded40d')).ipHash, 'PURGED');
    assert.equal((await ip('ipEnded40d')).internalNote, null);
    assert.equal((await ip('ipEnded10d')).ipHash, 'hash-ipEnded10d', '10 days: kept');
    assert.equal((await ip('ipActivePermanent')).ipHash, 'hash-ipActivePermanent', 'active: kept');
    assert.equal(await ip('ipExpired3y'), null, 'ended 3 years ago: purged and deleted');

    const cardRow = (name) => db.moderationCard.findUnique({ where: { id: ids[name] } });
    assert.equal(await cardRow('cardExpired3y'), null);
    assert.equal(await cardRow('cardRevoked3y'), null);
    assert.ok(await cardRow('cardExpired1y'), 'ended 1 year ago: kept');
    assert.ok(await cardRow('cardActiveOld'), 'active red card: kept regardless of age');
    assert.equal(await db.appeal.findUnique({ where: { id: ids.appealOld } }), null);

    assert.equal(await db.sanction.findUnique({ where: { id: ids.sanctionExpired3y } }), null);
    assert.ok(await db.sanction.findUnique({ where: { id: ids.sanctionActiveBan } }));

    assert.equal(await db.auditLog.findUnique({ where: { id: ids.audit4y } }), null);
    const kept = await db.auditLog.findUnique({ where: { id: ids.audit2y } });
    assert.ok(kept, 'audit 2 years: kept');
    assert.equal(kept.moderationCardId, null, 'link to deleted card cleared');

    // Idempotent: a second run changes nothing.
    const again = await service.run(now);
    assert.deepEqual(Object.values(again), [0, 0, 0, 0, 0, 0]);
    console.log('PHASE26_RETENTION_ACCEPTANCE: PASS');
  } finally {
    await db.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
