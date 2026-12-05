import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { checkEnvironment, fillSecrets, isPlaceholder, parseEnv } from './prod-env.mjs';

const SCRIPT = new URL('./prod-env.mjs', import.meta.url).pathname;
const pw = (c) => c.repeat(32);

function goodEnv(overrides = {}) {
  const env = {
    NODE_ENV: 'production',
    WEB_URL: 'https://kurvenfunk.at',
    API_URL: 'https://api.kurvenfunk.at',
    AUTH_URL: 'https://auth.kurvenfunk.at',
    POSTGRES_DB: 'kurvenfunk',
    POSTGRES_USER: 'kurvenfunk',
    POSTGRES_PASSWORD: pw('a'),
    DATABASE_URL: `postgresql://kurvenfunk:${pw('a')}@postgres:5432/kurvenfunk`,
    KEYCLOAK_DB_NAME: 'keycloak',
    KEYCLOAK_DB_USER: 'keycloak',
    KEYCLOAK_DB_PASSWORD: pw('b'),
    REDIS_PASSWORD: pw('c'),
    KEYCLOAK_ADMIN: 'kf-bootstrap',
    KEYCLOAK_ADMIN_PASSWORD: pw('d'),
    KEYCLOAK_CONFIG_ADMIN_USERNAME: 'kf-config',
    KEYCLOAK_CONFIG_ADMIN_PASSWORD: pw('e'),
    KEYCLOAK_ISSUER: 'https://auth.kurvenfunk.at/realms/kurvenfunk',
    KEYCLOAK_JWKS_URL: 'https://auth.kurvenfunk.at/realms/kurvenfunk/protocol/openid-connect/certs',
    KEYCLOAK_AUDIENCE: 'kurvenfunk-api',
    KEYCLOAK_REVOKER_CLIENT_ID: 'kurvenfunk-session-revoker',
    KEYCLOAK_REVOKER_CLIENT_SECRET: pw('f'),
    KEYCLOAK_MAILER_CLIENT_ID: 'kurvenfunk-notification-mailer',
    KEYCLOAK_MAILER_CLIENT_SECRET: pw('g'),
    MEILI_MASTER_KEY: pw('h'),
    MEILI_SEARCH_KEY: pw('i'),
    LEGAL_OPERATOR_NAME: 'Kurvenfunk Medien OG',
    LEGAL_ADDRESS: 'Musterstraße 1, 1010 Wien',
    LEGAL_EMAIL: 'kontakt@kurvenfunk.at',
    LEGAL_HOSTING_PROVIDER: 'Beispiel Hosting GmbH',
    STORAGE_ENDPOINT: 'https://abc123.r2.cloudflarestorage.com',
    STORAGE_REGION: 'auto',
    STORAGE_BUCKET: 'kurvenfunk-media',
    STORAGE_ACCESS_KEY: 'r2accesskeyid0123456789',
    STORAGE_SECRET_KEY: pw('j'),
    CLOUDFLARE_TUNNEL_TOKEN: pw('k'),
    IP_HASH_HMAC_SECRET: 'A'.repeat(43),
    IP_RATE_LIMIT_ENABLED: 'true',
    READ_CACHE_ENABLED: 'true',
    MAIL_TRANSPORT: 'microsoft365',
    MAIL_FROM: 'noreply@kurvenfunk.at',
    MAIL_M365_TENANT_ID: '11111111-1111-1111-1111-111111111111',
    MAIL_M365_CLIENT_ID: '22222222-2222-2222-2222-222222222222',
    MAIL_M365_CLIENT_SECRET: pw('l'),
    NEWS_IMPORT_PROVIDER: 'ots',
    NEWS_OTS_API_KEY: pw('m'),
    MONITORING_TOKEN: pw('n'),
    MONITOR_MAIL_TO: 'ops@kurvenfunk.at',
    MONITOR_MAIL_TRANSPORT: 'microsoft365',
    MONITOR_TELEGRAM_BOT_TOKEN: '123456789:AAAbbbCCCdddEEEfffGGGhhhIIIjjjKKK',
    MONITOR_TELEGRAM_CHAT_ID: '-1001234567',
    SWAGGER_ENABLED: 'false',
    ...overrides,
  };
  return new Map(Object.entries(env).filter(([, value]) => value !== undefined));
}

test('a complete production file passes', () => {
  assert.deepEqual(checkEnvironment(goodEnv()), { errors: [], warnings: [] });
});

test('placeholders, weak and short secrets fail', () => {
  const { errors } = checkEnvironment(
    goodEnv({
      REDIS_PASSWORD: 'change-me',
      KEYCLOAK_ADMIN_PASSWORD: 'admin',
      MEILI_MASTER_KEY: 'x'.repeat(20),
    }),
  );
  assert.ok(errors.includes('REDIS_PASSWORD: placeholder or weak value'));
  assert.ok(errors.includes('KEYCLOAK_ADMIN_PASSWORD: placeholder or weak value'));
  assert.ok(errors.includes('MEILI_MASTER_KEY: shorter than 32 characters'));
});

test('messages never contain secret values', () => {
  const secret = 'S3cr3t-value-that-must-not-leak-0000';
  const { errors, warnings } = checkEnvironment(
    goodEnv({ POSTGRES_PASSWORD: secret, MEILI_SEARCH_KEY: pw('h') }),
    { others: [{ name: '.env.staging', env: goodEnv({ POSTGRES_PASSWORD: secret }) }] },
  );
  assert.ok(errors.length > 0);
  for (const message of [...errors, ...warnings]) assert.ok(!message.includes(secret));
});

test('DATABASE_URL must match the postgres credentials', () => {
  const { errors } = checkEnvironment(
    goodEnv({ DATABASE_URL: `postgresql://other:${pw('z')}@postgres:5432/x` }),
  );
  assert.ok(errors.includes('DATABASE_URL: user differs from POSTGRES_USER'));
  assert.ok(errors.includes('DATABASE_URL: password differs from POSTGRES_PASSWORD'));
  assert.ok(errors.includes('DATABASE_URL: database differs from POSTGRES_DB'));
});

test('public URLs must be https and consistent', () => {
  const { errors } = checkEnvironment(
    goodEnv({
      WEB_URL: 'http://kurvenfunk.at',
      KEYCLOAK_ISSUER: 'https://other.example.org/realms/kurvenfunk',
    }),
  );
  assert.ok(errors.includes('WEB_URL: must be a public https URL'));
  assert.ok(errors.includes('KEYCLOAK_ISSUER: must be AUTH_URL/realms/<realm>'));
});

test('dangerous switches and synthetic providers fail in production', () => {
  const { errors } = checkEnvironment(
    goodEnv({
      NODE_ENV: 'development',
      SWAGGER_ENABLED: 'true',
      SPORTS_FAKE_PROVIDER_ENABLED: 'true',
      NEWS_IMPORT_PROVIDER: 'fake',
    }),
  );
  assert.ok(errors.includes('NODE_ENV: must be production'));
  assert.ok(errors.includes('SWAGGER_ENABLED: must be false'));
  assert.ok(errors.includes('SPORTS_FAKE_PROVIDER_ENABLED: must be false'));
  assert.ok(errors.includes('NEWS_IMPORT_PROVIDER: synthetic provider "fake"'));
  const staging = checkEnvironment(goodEnv({ NEWS_IMPORT_PROVIDER: 'fake' }), {
    profile: 'staging',
  });
  assert.ok(staging.warnings.includes('NEWS_IMPORT_PROVIDER: synthetic provider "fake"'));
});

test('secrets shared with another environment fail', () => {
  const { errors } = checkEnvironment(goodEnv(), {
    others: [{ name: '.env.staging', env: goodEnv({ REDIS_PASSWORD: pw('q') }) }],
  });
  assert.ok(errors.includes('POSTGRES_PASSWORD: same value as in .env.staging'));
  assert.ok(!errors.some((e) => e.startsWith('REDIS_PASSWORD')));
});

test('storage, mail and monitoring are validated', () => {
  const { errors, warnings } = checkEnvironment(
    goodEnv({
      STORAGE_ENDPOINT: 'http://minio:9000',
      STORAGE_REGION: 'us-east-1',
      MAIL_TRANSPORT: 'smtp',
      MONITOR_TELEGRAM_BOT_TOKEN: 'nope',
      MONITOR_TELEGRAM_CHAT_ID: 'abc',
      MONITOR_MAIL_TO: 'not-an-address',
      MEILI_SEARCH_KEY: pw('h'),
      IP_RATE_LIMIT_ENABLED: 'false',
    }),
  );
  assert.ok(errors.includes('STORAGE_ENDPOINT: must be https (R2)'));
  assert.ok(errors.includes('MAIL_SMTP_HOST: missing for smtp'));
  assert.ok(errors.includes('MONITOR_TELEGRAM_BOT_TOKEN: not a BotFather token'));
  assert.ok(errors.includes('MONITOR_TELEGRAM_CHAT_ID: must be numeric'));
  assert.ok(errors.includes('MONITOR_MAIL_TO: invalid address'));
  assert.ok(errors.includes('MEILI_SEARCH_KEY: must be a search-only key, not the master key'));
  assert.ok(warnings.includes('IP_RATE_LIMIT_ENABLED: not enabled'));
  const r2 = checkEnvironment(goodEnv({ STORAGE_REGION: 'eu' }));
  assert.ok(r2.warnings.includes('STORAGE_REGION: R2 expects "auto"'));
});

test('parseEnv handles quotes, export, comments and duplicates', () => {
  const { values, duplicates } = parseEnv(
    '# c\nexport A="x y"\nB=\'z\'\nC=plain # comment\nA=again\n\nbroken line\n',
  );
  assert.equal(values.get('A'), 'again');
  assert.equal(values.get('B'), 'z');
  assert.equal(values.get('C'), 'plain');
  assert.deepEqual(duplicates, ['A']);
  assert.equal(isPlaceholder(''), true);
  assert.equal(isPlaceholder('CHANGE_ME'), true);
  assert.equal(isPlaceholder(pw('a')), false);
});

test('fillSecrets fills only placeholders and keeps real values', () => {
  let n = 0;
  const { text, generated } = fillSecrets(
    [
      'POSTGRES_USER=kurvenfunk',
      'POSTGRES_DB=kurvenfunk',
      'POSTGRES_PASSWORD=change-me',
      'DATABASE_URL=postgresql://kurvenfunk:CHANGE_ME@postgres:5432/kurvenfunk',
      `REDIS_PASSWORD=${pw('r')}`,
      'MEILI_MASTER_KEY=',
      '# trailing comment',
      '',
    ].join('\n'),
    (kind) => `gen-${kind}-${++n}`.padEnd(40, 'q'),
  );
  const { values } = parseEnv(text);
  assert.equal(values.get('REDIS_PASSWORD'), pw('r'));
  assert.match(values.get('POSTGRES_PASSWORD'), /^gen-password-/);
  assert.match(values.get('MEILI_MASTER_KEY'), /^gen-key-/);
  assert.equal(
    values.get('DATABASE_URL'),
    `postgresql://kurvenfunk:${values.get('POSTGRES_PASSWORD')}@postgres:5432/kurvenfunk`,
  );
  // Missing keys are appended once.
  assert.ok(generated.includes('IP_HASH_HMAC_SECRET'));
  assert.ok(text.includes('# Generated by prod-env.mjs'));
  assert.ok(text.includes('# trailing comment'));
  assert.ok(!generated.includes('REDIS_PASSWORD'));
});

test('CLI generate writes 0600, keeps a backup and prints no values', () => {
  const dir = mkdtempSync(join(tmpdir(), 'prod-env-'));
  const file = join(dir, '.env.prod');
  writeFileSync(
    file,
    'POSTGRES_USER=kurvenfunk\nPOSTGRES_DB=kurvenfunk\nPOSTGRES_PASSWORD=change-me\n',
    { mode: 0o600 },
  );
  const output = execFileSync('node', [SCRIPT, 'generate', file], { encoding: 'utf8' });
  const { values } = parseEnv(readFileSync(file, 'utf8'));
  assert.equal(statSync(file).mode & 0o777, 0o600);
  for (const value of values.values()) {
    if (value.length > 20) assert.ok(!output.includes(value));
  }
  assert.match(output, /Generated: .*POSTGRES_PASSWORD/);
  assert.ok(values.get('IP_HASH_HMAC_SECRET').length >= 43);

  const check = (() => {
    try {
      return execFileSync('node', [SCRIPT, 'check', file], { encoding: 'utf8' });
    } catch (error) {
      return error.stdout;
    }
  })();
  assert.match(check, /ENV_CHECK: FAIL/);
  for (const value of values.values()) {
    if (value.length > 20) assert.ok(!check.includes(value));
  }
});

test('legal operator details are required in production, warned in staging', () => {
  const env = goodEnv({ LEGAL_ADDRESS: '', LEGAL_EMAIL: 'kein-mail' });
  const prod = checkEnvironment(env);
  assert.ok(prod.errors.includes('LEGAL_ADDRESS: missing (legal pages)'));
  assert.ok(prod.errors.includes('LEGAL_EMAIL: not an e-mail address'));
  const staging = checkEnvironment(goodEnv({ LEGAL_ADDRESS: '' }), { profile: 'staging' });
  assert.ok(staging.warnings.includes('LEGAL_ADDRESS: missing (legal pages)'));
  assert.ok(!staging.errors.some((e) => e.startsWith('LEGAL_')));
});
