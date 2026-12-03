import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const root = new URL('../../../', import.meta.url);
const shell = readFileSync(
  new URL('infrastructure/scripts/maintenance/dev-phase21-seed-cleanup.sh', root),
  'utf8',
);
const code = readFileSync(
  new URL('infrastructure/scripts/maintenance/dev-phase21-seed-cleanup.mjs', root),
  'utf8',
);
const ci = readFileSync(new URL('.github/workflows/ci.yml', root), 'utf8');
const ops = readFileSync(new URL('.github/workflows/dev-operations.yml', root), 'utf8');

describe('Phase21 DEV seed cleanup safety', () => {
  it('requires develop+expected SHA, DEV-only compose, private full archive, and verified restore read', () => {
    assert.match(shell, /git branch --show-current/);
    assert.match(shell, /origin\/develop/);
    assert.match(shell, /PHASE21_CLEANUP_MODE/);
    assert.match(shell, /pg_dump/);
    assert.match(shell, /pg_restore --list/);
    assert.match(shell, /pg_restore --file \/dev\/null/);
    assert.match(shell, /PHASE21_VERIFIED_BACKUP/);
    assert.match(shell, /flock -n 8/);
  });

  it('never deletes real comments, standings, providers or user identities', () => {
    assert.doesNotMatch(
      code,
      /tx\.(comment|standing|provider|user)\.(delete|deleteMany|updateMany)\(/,
    );
    assert.match(code, /comments: \{ none: \{\} \}/);
    assert.match(code, /isOriginalSeedMatch\(/);
    assert.match(code, /isOriginalSeedArticle\(/);
    assert.match(code, /isOriginalSeedClub\(/);
    assert.match(code, /SEED_MATCH_CONCURRENT_CHANGE/);
    assert.match(code, /editorialMismatchSlug/);
  });

  it('archives edited residual seed material reversibly only after strict provenance checks', () => {
    assert.match(code, /editedSeedArticleSlug = 'seed-cup-blau-weiss-rapid'/);
    assert.match(code, /editedSeedFixtureKey = 'oefb-cup\|ksv-1919\|lask/);
    assert.match(code, /residualFixture\.articles\.length === 1/);
    assert.match(code, /residualArticle\.author\?\.keycloakSubject === 'seed-editor-user'/);
    assert.match(code, /residualArticle\.status === 'PUBLISHED'/);
    assert.match(code, /residualArticle\.importRecordId === null/);
    assert.match(code, /residualArticle\._count\.comments === 0/);
    assert.match(code, /residualArticle\._count\.revisions === 0/);
    assert.match(code, /residualArticle\._count\.entityMatches === 0/);
    assert.match(code, /archivedEditedSeedArticles/);
    assert.match(code, /data: \{ status: 'ARCHIVED', archivedAt: new Date\(\)/);
  });

  it('runs only as a confirmed manual develop operation, never from CI or a commit message', () => {
    // Formerly gated by a [phase21-dev-seed-cleanup] commit marker in ci.yml.
    // ci.yml may still syntax-check the script (bash -n) but never runs it on DEV.
    assert.doesNotMatch(ci, /EXPECTED_COMMIT=[^\n]*dev-phase21-seed-cleanup\.sh/);
    assert.doesNotMatch(ci, /contains\(github\.event\.head_commit\.message/);
    const job = ops.slice(ops.indexOf('\n  phase21-dev-seed-cleanup:\n'));
    assert.match(
      job,
      /if: github\.ref == 'refs\/heads\/develop' && inputs\.operation == 'phase21-dev-seed-cleanup' && inputs\.confirm == 'phase21-dev-seed-cleanup'/,
    );
    assert.match(job, /environment: dev-operations/);
    assert.match(job, /dev-phase21-seed-cleanup\.sh/);
  });
});
