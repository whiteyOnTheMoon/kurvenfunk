import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { describe, it } from 'node:test';

const root = new URL('../../../', import.meta.url);
function source(path) {
  return readFileSync(new URL(path, root), 'utf8');
}

describe('Phase 21 DEV sport data provenance', () => {
  it('removes the Prisma seed entry and the old bulk fake data script', () => {
    assert.equal(existsSync(new URL('packages/database/prisma/seed.ts', root)), false);
    assert.doesNotMatch(source('packages/database/prisma.config.ts'), /seed:.*seed\.ts/);
    assert.doesNotMatch(source('packages/database/package.json'), /"seed":/);
  });

  it('never enables synthetic sports producers in DEV Compose even if .env.dev opted in', () => {
    const dev = source('compose.dev.yml');
    const switches = [
      'SPORTS_FAKE_PROVIDER_ENABLED',
      'SPORTS_IMPORT_SCHEDULER_ENABLED',
      'SPORTS_IMPORT_LIVE_ENABLED',
    ];
    for (const key of switches) {
      assert.match(dev, new RegExp(key + ": 'false'"));
      assert.doesNotMatch(dev, new RegExp(key + ': \\$\\{'));
    }
  });

  it('runs the read-only audit only as a manual develop operation', () => {
    // Formerly gated by a [phase21-dev-seed-audit] commit marker in ci.yml.
    const ci = source('.github/workflows/ci.yml');
    // ci.yml may still syntax-check the script (bash -n) but never runs it on DEV.
    assert.doesNotMatch(ci, /EXPECTED_COMMIT=[^\n]*dev-phase21-seed-audit\.sh/);
    assert.doesNotMatch(ci, /contains\(github\.event\.head_commit\.message/);
    const ops = source('.github/workflows/dev-operations.yml');
    const job = ops.slice(ops.indexOf('\n  phase21-dev-seed-audit:\n'));
    assert.match(
      job,
      /if: github\.ref == 'refs\/heads\/develop' && inputs\.operation == 'phase21-dev-seed-audit'\n/,
    );
    assert.match(job, /dev-phase21-seed-audit\.sh/);
    const script = source('infrastructure/scripts/verify/dev-phase21-seed-audit.mjs');
    assert.doesNotMatch(
      script,
      /\.(delete|deleteMany|update|updateMany|create|createMany|upsert)\(/,
    );
  });
});
