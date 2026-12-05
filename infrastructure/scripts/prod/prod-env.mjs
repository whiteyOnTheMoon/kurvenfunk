#!/usr/bin/env node
// Phase 31.288: checks and completes the private environment file of
// STAGING/PROD. Never prints a secret value: only key names and reasons.
//
//   node infrastructure/scripts/prod/prod-env.mjs check .env.prod [--profile production|staging] [--compare .env.staging .env.dev]
//   node infrastructure/scripts/prod/prod-env.mjs generate .env.prod
//
// `generate` fills ONLY keys that are missing, empty or placeholders and that
// can be random (passwords, keys, tokens). It never replaces a real value:
// changing e.g. POSTGRES_PASSWORD of an initialised database locks the app out
// (see docs/operations/production-readiness.md for rotation).
import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { pathToFileURL } from 'node:url';

/** Secrets that `generate` may create, with their format. */
export const GENERATABLE = {
  POSTGRES_PASSWORD: 'password',
  KEYCLOAK_DB_PASSWORD: 'password',
  REDIS_PASSWORD: 'password',
  KEYCLOAK_ADMIN_PASSWORD: 'password',
  KEYCLOAK_CONFIG_ADMIN_PASSWORD: 'password',
  MEILI_MASTER_KEY: 'key',
  IP_HASH_HMAC_SECRET: 'hmac',
  MONITORING_TOKEN: 'key',
};

/** Secrets that must differ between environments. */
export const SECRET_KEYS = [
  ...Object.keys(GENERATABLE),
  'MEILI_SEARCH_KEY',
  'STORAGE_SECRET_KEY',
  'CLOUDFLARE_TUNNEL_TOKEN',
  'KEYCLOAK_REVOKER_CLIENT_SECRET',
  'KEYCLOAK_MAILER_CLIENT_SECRET',
];

const REQUIRED = [
  'NODE_ENV',
  'WEB_URL',
  'API_URL',
  'AUTH_URL',
  'POSTGRES_DB',
  'POSTGRES_USER',
  'POSTGRES_PASSWORD',
  'DATABASE_URL',
  'KEYCLOAK_DB_NAME',
  'KEYCLOAK_DB_USER',
  'KEYCLOAK_DB_PASSWORD',
  'REDIS_PASSWORD',
  'KEYCLOAK_ADMIN',
  'KEYCLOAK_ADMIN_PASSWORD',
  'KEYCLOAK_CONFIG_ADMIN_USERNAME',
  'KEYCLOAK_CONFIG_ADMIN_PASSWORD',
  'KEYCLOAK_ISSUER',
  'KEYCLOAK_JWKS_URL',
  'KEYCLOAK_AUDIENCE',
  'KEYCLOAK_REVOKER_CLIENT_ID',
  'KEYCLOAK_REVOKER_CLIENT_SECRET',
  'KEYCLOAK_MAILER_CLIENT_ID',
  'KEYCLOAK_MAILER_CLIENT_SECRET',
  'MEILI_MASTER_KEY',
  'MEILI_SEARCH_KEY',
  'STORAGE_ENDPOINT',
  'STORAGE_BUCKET',
  'STORAGE_ACCESS_KEY',
  'STORAGE_SECRET_KEY',
  'CLOUDFLARE_TUNNEL_TOKEN',
  'IP_HASH_HMAC_SECRET',
  'MAIL_TRANSPORT',
  'MAIL_FROM',
  'MONITORING_TOKEN',
  'MONITOR_MAIL_TO',
  'MONITOR_MAIL_TRANSPORT',
  'MONITOR_TELEGRAM_BOT_TOKEN',
  'MONITOR_TELEGRAM_CHAT_ID',
];

const MIN_LENGTH = {
  POSTGRES_PASSWORD: 24,
  KEYCLOAK_DB_PASSWORD: 24,
  REDIS_PASSWORD: 24,
  KEYCLOAK_ADMIN_PASSWORD: 24,
  KEYCLOAK_CONFIG_ADMIN_PASSWORD: 24,
  // Meilisearch refuses production mode below 16 bytes; we want 32.
  MEILI_MASTER_KEY: 32,
  MONITORING_TOKEN: 32,
  STORAGE_SECRET_KEY: 32,
};

const PLACEHOLDER = /change[-_ ]?me|changeme|example|placeholder|todo|xxx|<[^>]*>|local-fake/i;
const WEAK = new Set([
  'admin',
  'password',
  'passwort',
  'kurvenfunk',
  'secret',
  'test',
  'minioadmin',
]);

/** Parses a dotenv file: KEY=value, optional quotes, `export`, comments. */
export function parseEnv(text) {
  const values = new Map();
  const duplicates = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2];
    if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
    else value = value.replace(/\s+#.*$/, '').trim();
    if (values.has(match[1])) duplicates.push(match[1]);
    values.set(match[1], value);
  }
  return { values, duplicates };
}

/** Empty or template value; for secrets also a well-known weak word. */
export function isPlaceholder(value, { secret = true } = {}) {
  if (value === undefined || value === '' || PLACEHOLDER.test(value)) return true;
  return secret && WEAK.has(value.toLowerCase());
}

function httpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !/^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(url.hostname);
  } catch {
    return false;
  }
}

/**
 * @param {Map<string,string>} env
 * @param {{ profile?: 'production'|'staging', others?: Array<{ name: string, env: Map<string,string> }> }} options
 * @returns {{ errors: string[], warnings: string[] }} messages with key names only
 */
export function checkEnvironment(env, { profile = 'production', others = [] } = {}) {
  const errors = [];
  const warnings = [];
  const get = (key) => env.get(key) ?? '';

  for (const key of REQUIRED) {
    if (!get(key)) errors.push(`${key}: missing or empty`);
    else if (
      !['NODE_ENV', 'MAIL_TRANSPORT'].includes(key) &&
      isPlaceholder(get(key), { secret: SECRET_KEYS.includes(key) })
    ) {
      errors.push(`${key}: placeholder or weak value`);
    }
  }
  for (const [key, min] of Object.entries(MIN_LENGTH)) {
    if (get(key) && get(key).length < min) errors.push(`${key}: shorter than ${min} characters`);
  }

  if (get('NODE_ENV') !== 'production') errors.push('NODE_ENV: must be production');
  for (const key of ['WEB_URL', 'API_URL', 'AUTH_URL', 'KEYCLOAK_ISSUER', 'KEYCLOAK_JWKS_URL']) {
    if (get(key) && !httpsUrl(get(key))) errors.push(`${key}: must be a public https URL`);
  }
  if (
    get('AUTH_URL') &&
    get('KEYCLOAK_ISSUER') &&
    !get('KEYCLOAK_ISSUER').startsWith(`${get('AUTH_URL').replace(/\/$/, '')}/realms/`)
  ) {
    errors.push('KEYCLOAK_ISSUER: must be AUTH_URL/realms/<realm>');
  }
  if (
    get('KEYCLOAK_ISSUER') &&
    get('KEYCLOAK_JWKS_URL') &&
    !get('KEYCLOAK_JWKS_URL').startsWith(get('KEYCLOAK_ISSUER'))
  ) {
    errors.push('KEYCLOAK_JWKS_URL: must belong to KEYCLOAK_ISSUER');
  }

  // DATABASE_URL must use the same role, password and database as postgres.
  if (get('DATABASE_URL')) {
    try {
      const url = new URL(get('DATABASE_URL'));
      if (!/^postgres(ql)?:$/.test(url.protocol)) errors.push('DATABASE_URL: not a postgresql URL');
      if (decodeURIComponent(url.username) !== get('POSTGRES_USER')) {
        errors.push('DATABASE_URL: user differs from POSTGRES_USER');
      }
      if (decodeURIComponent(url.password) !== get('POSTGRES_PASSWORD')) {
        errors.push('DATABASE_URL: password differs from POSTGRES_PASSWORD');
      }
      if (url.pathname.replace(/^\//, '') !== get('POSTGRES_DB')) {
        errors.push('DATABASE_URL: database differs from POSTGRES_DB');
      }
      if (url.hostname !== 'postgres')
        warnings.push('DATABASE_URL: host is not the compose service "postgres"');
    } catch {
      errors.push('DATABASE_URL: not a valid URL');
    }
  }
  if (get('POSTGRES_PASSWORD') && get('POSTGRES_PASSWORD') === get('KEYCLOAK_DB_PASSWORD')) {
    errors.push('KEYCLOAK_DB_PASSWORD: must differ from POSTGRES_PASSWORD');
  }
  if (get('IP_HASH_HMAC_SECRET') && !/^[A-Za-z0-9_-]{43,128}$/.test(get('IP_HASH_HMAC_SECRET'))) {
    errors.push('IP_HASH_HMAC_SECRET: must be 43–128 base64url characters');
  }
  if (get('MEILI_SEARCH_KEY') && get('MEILI_SEARCH_KEY') === get('MEILI_MASTER_KEY')) {
    errors.push('MEILI_SEARCH_KEY: must be a search-only key, not the master key');
  }

  // Feature switches that must never be on (or off) in a public environment.
  const mustBe = {
    SWAGGER_ENABLED: 'false',
    SPORTS_FAKE_PROVIDER_ENABLED: 'false',
    SPORTS_IMPORT_SCHEDULER_ENABLED: 'false',
  };
  for (const [key, expected] of Object.entries(mustBe)) {
    if (get(key) && get(key) !== expected) errors.push(`${key}: must be ${expected}`);
  }
  if ((get('NEWS_IMPORT_PROVIDER') || 'fake') === 'fake') {
    (profile === 'production' ? errors : warnings).push(
      'NEWS_IMPORT_PROVIDER: synthetic provider "fake"',
    );
  }
  if (get('NEWS_IMPORT_PROVIDER') === 'ots' && isPlaceholder(get('NEWS_OTS_API_KEY'))) {
    errors.push('NEWS_OTS_API_KEY: missing for provider ots');
  }
  for (const key of ['IP_RATE_LIMIT_ENABLED', 'READ_CACHE_ENABLED']) {
    if (get(key) !== 'true') warnings.push(`${key}: not enabled`);
  }
  if (get('KEYCLOAK_ADMIN') === 'admin' || get('KEYCLOAK_CONFIG_ADMIN_USERNAME') === 'admin') {
    warnings.push('KEYCLOAK_ADMIN: the user name "admin" is the first one attackers try');
  }
  if (get('MINIO_ROOT_PASSWORD') && isPlaceholder(get('MINIO_ROOT_PASSWORD'))) {
    warnings.push('MINIO_ROOT_PASSWORD: placeholder (unused with R2, remove it)');
  }

  // 298/299: Impressum and privacy policy need the operator details.
  for (const key of [
    'LEGAL_OPERATOR_NAME',
    'LEGAL_ADDRESS',
    'LEGAL_EMAIL',
    'LEGAL_HOSTING_PROVIDER',
  ]) {
    if (!get(key).trim()) {
      (profile === 'production' ? errors : warnings).push(`${key}: missing (legal pages)`);
    }
  }
  for (const key of ['LEGAL_EMAIL', 'LEGAL_PRIVACY_EMAIL']) {
    if (get(key) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(get(key)))
      errors.push(`${key}: not an e-mail address`);
  }

  // 293: object storage. PROD uses Cloudflare R2 over https.
  if (get('STORAGE_ENDPOINT')) {
    if (!httpsUrl(get('STORAGE_ENDPOINT'))) {
      (profile === 'production' ? errors : warnings).push('STORAGE_ENDPOINT: must be https (R2)');
    } else if (/r2\.cloudflarestorage\.com$/.test(new URL(get('STORAGE_ENDPOINT')).hostname)) {
      if ((get('STORAGE_REGION') || 'us-east-1') !== 'auto')
        warnings.push('STORAGE_REGION: R2 expects "auto"');
    }
  }

  // Mail.
  const transport = get('MAIL_TRANSPORT');
  if (transport === 'microsoft365') {
    for (const key of ['MAIL_M365_TENANT_ID', 'MAIL_M365_CLIENT_ID', 'MAIL_M365_CLIENT_SECRET']) {
      if (isPlaceholder(get(key))) errors.push(`${key}: missing for microsoft365`);
    }
  } else if (transport === 'smtp') {
    for (const key of [
      'MAIL_SMTP_HOST',
      'MAIL_SMTP_PORT',
      'MAIL_SMTP_USERNAME',
      'MAIL_SMTP_PASSWORD',
    ]) {
      if (isPlaceholder(get(key))) errors.push(`${key}: missing for smtp`);
    }
  } else if (transport) {
    errors.push('MAIL_TRANSPORT: must be smtp or microsoft365');
  }
  if (
    get('MONITOR_MAIL_TRANSPORT') &&
    !['smtp', 'microsoft365'].includes(get('MONITOR_MAIL_TRANSPORT'))
  ) {
    errors.push('MONITOR_MAIL_TRANSPORT: must be smtp or microsoft365');
  }
  if (
    get('MONITOR_TELEGRAM_BOT_TOKEN') &&
    !/^\d{5,}:[A-Za-z0-9_-]{30,}$/.test(get('MONITOR_TELEGRAM_BOT_TOKEN'))
  ) {
    errors.push('MONITOR_TELEGRAM_BOT_TOKEN: not a BotFather token');
  }
  if (get('MONITOR_TELEGRAM_CHAT_ID') && !/^-?\d+$/.test(get('MONITOR_TELEGRAM_CHAT_ID'))) {
    errors.push('MONITOR_TELEGRAM_CHAT_ID: must be numeric');
  }
  if (
    get('MONITOR_MAIL_TO') &&
    !get('MONITOR_MAIL_TO')
      .split(',')
      .every((m) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m.trim()))
  ) {
    errors.push('MONITOR_MAIL_TO: invalid address');
  }

  // 288: secrets must not be shared with another environment.
  for (const other of others) {
    for (const key of SECRET_KEYS) {
      const value = get(key);
      if (value && !isPlaceholder(value) && other.env.get(key) === value) {
        errors.push(`${key}: same value as in ${other.name}`);
      }
    }
  }
  return { errors, warnings };
}

function generateValue(kind) {
  if (kind === 'hmac') return randomBytes(32).toString('base64url');
  if (kind === 'key') return randomBytes(32).toString('hex');
  // URL- and shell-safe password, 40 characters.
  return randomBytes(30).toString('base64url');
}

/**
 * Returns the new file text and the generated key names. Existing real values
 * are never touched; DATABASE_URL is rebuilt only when it is a placeholder or
 * POSTGRES_PASSWORD was generated.
 */
export function fillSecrets(text, generate = generateValue) {
  const { values } = parseEnv(text);
  const generated = [];
  const next = new Map();
  for (const [key, kind] of Object.entries(GENERATABLE)) {
    if (isPlaceholder(values.get(key))) {
      next.set(key, generate(kind));
      generated.push(key);
    }
  }
  const dbUrl = values.get('DATABASE_URL');
  if (
    next.has('POSTGRES_PASSWORD') ||
    (dbUrl !== undefined && isPlaceholder(dbUrl)) ||
    dbUrl === undefined
  ) {
    const user = values.get('POSTGRES_USER') || 'kurvenfunk';
    const db = values.get('POSTGRES_DB') || 'kurvenfunk';
    const password = next.get('POSTGRES_PASSWORD') ?? values.get('POSTGRES_PASSWORD') ?? '';
    if (!isPlaceholder(password)) {
      next.set(
        'DATABASE_URL',
        `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@postgres:5432/${encodeURIComponent(db)}`,
      );
      generated.push('DATABASE_URL');
    }
  }

  const seen = new Set();
  const lines = text.split('\n').map((line) => {
    const match = /^(\s*(?:export\s+)?)([A-Za-z_][A-Za-z0-9_]*)(\s*=).*$/.exec(line);
    if (!match || !next.has(match[2])) return line;
    seen.add(match[2]);
    return `${match[1]}${match[2]}${match[3]}${next.get(match[2])}`;
  });
  const missing = [...next.keys()].filter((key) => !seen.has(key));
  if (missing.length > 0) {
    if (lines.at(-1) !== '') lines.push('');
    lines.push('# Generated by prod-env.mjs (Phase 31.288)');
    for (const key of missing) lines.push(`${key}=${next.get(key)}`);
    lines.push('');
  }
  return { text: lines.join('\n'), generated };
}

function readPrivateFile(path) {
  if (!existsSync(path)) throw new Error(`ENV_FILE_MISSING: ${path}`);
  const stat = lstatSync(path);
  if (stat.isSymbolicLink()) throw new Error(`ENV_FILE_SYMLINK: ${path}`);
  return { text: readFileSync(path, 'utf8'), mode: stat.mode & 0o777 };
}

function main(argv) {
  const [command, file, ...rest] = argv;
  if (!['check', 'generate'].includes(command) || !file) {
    console.error(
      'Usage: prod-env.mjs check|generate <env-file> [--profile production|staging] [--compare <file>...]',
    );
    return 2;
  }
  const { text, mode } = readPrivateFile(file);

  if (command === 'generate') {
    const { text: next, generated } = fillSecrets(text);
    if (generated.length === 0) {
      console.log('Nothing to generate; all generatable secrets are set.');
      return 0;
    }
    const backup = `${file}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    copyFileSync(file, backup);
    chmodSync(backup, 0o600);
    const temp = `${file}.tmp-${process.pid}`;
    writeFileSync(temp, next, { mode: 0o600 });
    renameSync(temp, file);
    chmodSync(file, 0o600);
    console.log(`Generated: ${generated.join(', ')}`);
    console.log(`Backup of the previous file: ${backup} (0600, delete after checking)`);
    return 0;
  }

  let profile = 'production';
  const others = [];
  for (let i = 0; i < rest.length; i += 1) {
    if (rest[i] === '--profile') profile = rest[++i];
    else if (rest[i] === '--compare') {
      while (rest[i + 1] && !rest[i + 1].startsWith('--')) {
        const path = rest[++i];
        if (existsSync(path))
          others.push({ name: path, env: parseEnv(readPrivateFile(path).text).values });
      }
    }
  }
  const { values, duplicates } = parseEnv(text);
  const { errors, warnings } = checkEnvironment(values, { profile, others });
  for (const key of duplicates) errors.push(`${key}: defined more than once`);
  if (mode & 0o077) errors.push(`${file}: file mode ${mode.toString(8)}, must be 600`);

  for (const message of errors) console.log(`ERROR ${message}`);
  for (const message of warnings) console.log(`WARN  ${message}`);
  console.log(
    errors.length === 0
      ? `ENV_CHECK: PASS (${warnings.length} warnings)`
      : `ENV_CHECK: FAIL (${errors.length} errors)`,
  );
  return errors.length === 0 ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'ENV_CHECK_FAILED');
    process.exitCode = 1;
  }
}
