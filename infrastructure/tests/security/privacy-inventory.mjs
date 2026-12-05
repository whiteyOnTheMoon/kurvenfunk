// Phase 31.296: privacy inventory check (no database needed).
//
// Every relation from a table to "User" must have a documented decision:
//  - who the person is for that row (data subject or acting team member),
//  - whether the data export (Art. 15/20 DSGVO) contains it, and
//  - what account deletion does with it.
// The check reads packages/database/prisma/schema.prisma and the export and
// deletion code, so a new user-related table fails CI until it is decided
// here, and a decision cannot silently drift away from the code.
// It also fails on columns that look like raw IP or e-mail addresses.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('../../..', import.meta.url).pathname.replace(/\/$/, '');
const read = (path) => readFileSync(join(root, path), 'utf8');
const schema = read('packages/database/prisma/schema.prisma');
const exportCode = read('apps/api/src/modules/privacy/data-export.ts');
const deletionCode = read('apps/api/src/modules/privacy/account-deletion.service.ts');

/**
 * subject: rows ABOUT or BY the person (their data).
 * team: the person acted as moderator/editor/admin; the row belongs to
 *       someone else or to the platform. Kept; the link becomes "Gelöschter
 *       Benutzer" through the tombstone (onDelete SetNull covers hard deletes).
 * export: Prisma delegate read in data-export.ts ('user' = part of the user
 *         select), or false with a reason.
 * deletion: 'delete' (deleteMany in account-deletion.service.ts) or 'keep'
 *           with a reason; kept rows point to the anonymous tombstone.
 */
export const INVENTORY = {
  'Profile.user': { role: 'subject', export: 'user', deletion: 'delete' },
  'UserRoleAssignment.user': { role: 'subject', export: 'user', deletion: 'delete' },
  'UserRoleAssignment.grantedBy': { role: 'team' },
  'Reaction.user': { role: 'subject', export: 'reaction', deletion: 'delete' },
  'ThreadSubscription.user': { role: 'subject', export: 'threadSubscription', deletion: 'delete' },
  'ThreadReadState.user': { role: 'subject', export: 'threadReadState', deletion: 'delete' },
  'Notification.user': { role: 'subject', export: 'notification', deletion: 'delete' },
  'Notification.actorUser': {
    role: 'subject',
    export: false,
    why: 'belongs to the recipient; contains no content of the actor',
    deletion: 'keep',
    keep: 'recipient’s notification; actor shown as deleted user',
  },
  'NotificationPreference.user': {
    role: 'subject',
    export: 'notificationPreference',
    deletion: 'delete',
  },
  'Comment.author': {
    role: 'subject',
    export: 'comment',
    deletion: 'keep',
    keep: 'public discussion stays readable, shown as „Gelöschter Benutzer“',
  },
  'Thread.author': {
    role: 'subject',
    export: 'thread',
    deletion: 'keep',
    keep: 'public discussion',
  },
  'Post.author': { role: 'subject', export: 'post', deletion: 'keep', keep: 'public discussion' },
  'Article.author': {
    role: 'subject',
    export: 'article',
    deletion: 'keep',
    keep: 'editorial content',
  },
  'ModerationReport.reporter': {
    role: 'subject',
    export: 'moderationReport',
    deletion: 'keep',
    keep: 'moderation case of another person; retention 2 years',
  },
  'ModerationReport.reportedUser': {
    role: 'subject',
    export: false,
    why: 'reporter identity protects third parties; resulting cards/sanctions are exported',
    deletion: 'keep',
    keep: 'moderation evidence; retention 2 years',
  },
  'ModerationCard.user': {
    role: 'subject',
    export: 'moderationCard',
    deletion: 'keep',
    keep: 'retention 2 years after end',
  },
  'Sanction.user': {
    role: 'subject',
    export: 'sanction',
    deletion: 'keep',
    keep: 'retention 2 years after end',
  },
  'Appeal.user': {
    role: 'subject',
    export: 'appeal',
    deletion: 'keep',
    keep: 'deleted with the card/sanction',
  },
  'AuditLog.targetUser': {
    role: 'subject',
    export: false,
    why: 'security log; content is the moderation that is already exported',
    deletion: 'keep',
    keep: 'audit retention 3 years',
  },
  'AuditLog.actorUser': {
    role: 'subject',
    export: false,
    why: 'security log',
    deletion: 'keep',
    keep: 'audit retention 3 years; ACCOUNT_DELETED itself is logged without details',
  },
  'Thread.lockedBy': { role: 'team' },
  'Thread.pinnedBy': { role: 'team' },
  'Post.deletedBy': { role: 'team' },
  'ModerationReport.assignedModerator': { role: 'team' },
  'ModerationCard.moderator': { role: 'team' },
  'ModerationCard.revokedBy': { role: 'team' },
  'Sanction.createdBy': { role: 'team' },
  'Sanction.revokedBy': { role: 'team' },
  'Appeal.reviewedBy': { role: 'team' },
  'Appeal.proposedBy': { role: 'team' },
  'IPBlock.createdBy': { role: 'team' },
  'IPBlock.deactivatedBy': { role: 'team' },
  'ImportRecord.reviewedBy': { role: 'team' },
  'EntityMatch.reviewedBy': { role: 'team' },
  'Club.favoriteUsers': {
    role: 'subject',
    export: 'user',
    deletion: 'delete',
    via: 'favoriteClubId cleared on the tombstone',
  },
};

/** Columns that may hold network or contact data, each reviewed. */
const SENSITIVE_COLUMN = /(^ip$|ipaddress|remoteaddr|clientip|^email$|emailaddress|phone|birth)/i;
const REVIEWED_COLUMNS = new Set([
  'IPBlock.ipHash', // HMAC with versioned key, purged 30 days after the block ends
]);

const problems = [];
const found = new Set();
let model;
for (const line of schema.split('\n')) {
  const head = line.match(/^model (\w+) \{/);
  if (head) {
    model = head[1];
    continue;
  }
  if (line.startsWith('}')) model = undefined;
  const field = line.match(/^\s+(\w+)\s+(\w+)(\?|\[\])?/);
  if (!model || !field) continue;
  const [, name, type] = field;
  if (type === 'User' && model !== 'User') found.add(`${model}.${name}`);
  if (
    SENSITIVE_COLUMN.test(name) &&
    !REVIEWED_COLUMNS.has(`${model}.${name}`) &&
    /^(String|Bytes)$/.test(type)
  )
    problems.push(`unreviewed contact/network column ${model}.${name}`);
}

for (const key of found) if (!INVENTORY[key]) problems.push(`no privacy decision for ${key}`);
for (const key of Object.keys(INVENTORY))
  if (!found.has(key)) problems.push(`stale inventory entry ${key}`);

for (const [key, entry] of Object.entries(INVENTORY)) {
  if (entry.role === 'team') continue;
  if (entry.role !== 'subject') problems.push(`${key}: unknown role`);
  if (entry.export === false) {
    if (!entry.why) problems.push(`${key}: not exported without a reason`);
  } else if (
    entry.export !== 'user' &&
    !exportCode.includes(`database.${entry.export}.findMany(`)
  ) {
    problems.push(`${key}: export says ${entry.export}, but data-export.ts does not read it`);
  }
  if (entry.deletion === 'delete') {
    if (entry.export !== 'user' && !deletionCode.includes(`tx.${entry.export}.deleteMany(`))
      problems.push(
        `${key}: deletion says delete, but account-deletion.service.ts does not delete it`,
      );
  } else if (entry.deletion !== 'keep' || !entry.keep) {
    problems.push(`${key}: deletion must be 'delete' or 'keep' with a reason`);
  }
}
// The tombstone must clear what lives on the User row itself.
for (const column of [
  'nickname',
  'favoriteClubId',
  'fanPreference',
  'keycloakSubject',
  'deletedAt',
])
  if (!new RegExp(`${column}:`).test(deletionCode))
    problems.push(`account deletion does not set User.${column}`);
for (const delegate of ['profile', 'userRoleAssignment'])
  if (!deletionCode.includes(`tx.${delegate}.deleteMany(`))
    problems.push(`account deletion keeps ${delegate}`);

const subject = Object.values(INVENTORY).filter((e) => e.role === 'subject');
console.log(
  `User relations: ${found.size} (${subject.length} personal, ${found.size - subject.length} team actions); ` +
    `exported: ${subject.filter((e) => e.export).length}, deleted on request: ${subject.filter((e) => e.deletion === 'delete').length}`,
);
if (problems.length) {
  console.error(problems.map((p) => `PRIVACY_INVENTORY: ${p}`).join('\n'));
  process.exit(1);
}
console.log('PRIVACY_INVENTORY: PASS');
