// Phase 31.297: stepped matchday load test (100 → 250 → 500 → 1000 fans at
// the same time) against the BUILT API (and optionally the built web app) on
// the seeded perf database. Started by run-load-test.sh; it refuses to run
// against anything but a disposable local database. See
// docs/operations/load-test.md.
//
// One virtual fan loops through a matchday session with 1–3 s think time:
// live score polling, match page, table, the hot match article with its
// comments, the hot forum thread, unread notifications; 4 % of the steps write
// (comment or vote). A stage passes when p95 <= LOAD_P95_MS and the error rate
// <= LOAD_MAX_ERROR_RATE. The test stops at the first failing stage.
import { spawn, execFileSync } from 'node:child_process';
import { cpSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';

const root = new URL('../../..', import.meta.url).pathname.replace(/\/$/, '');
const container = process.env.LOAD_PG_CONTAINER;
if (!container || !process.env.DATABASE_URL?.includes('127.0.0.1')) {
  throw new Error('LOAD_TEST_REQUIRES_DISPOSABLE_DATABASE');
}
const STAGES = (process.env.LOAD_STAGES ?? '100,250,500,1000').split(',').map(Number);
const STAGE_SECONDS = Number(process.env.LOAD_STAGE_SECONDS ?? 60);
const RAMP_SECONDS = Number(process.env.LOAD_RAMP_SECONDS ?? 10);
const P95_MS = Number(process.env.LOAD_P95_MS ?? 1000);
const MAX_ERROR_RATE = Number(process.env.LOAD_MAX_ERROR_RATE ?? 0.01);
/** The run fails unless this many concurrent fans pass (beta target). */
const REQUIRED_USERS = Number(process.env.LOAD_REQUIRED_USERS ?? 500);
const WITH_WEB = process.env.LOAD_WEB === '1';
const API_PORT = 38180;
const WEB_PORT = 38400;

const require = createRequire(root + '/apps/api/package.json');
const { exportJWK, generateKeyPair, SignJWT } = require('jose');
const psql = (sql) =>
  execFileSync(
    'docker',
    ['exec', container, 'psql', '-U', 'perf', '-d', 'perf', '-At', '-c', sql],
    {
      encoding: 'utf8',
    },
  ).trim();

// --- System under test --------------------------------------------------------
const { privateKey, publicKey } = await generateKeyPair('RS256');
const jwk = { ...(await exportJWK(publicKey)), kid: 'load', alg: 'RS256', use: 'sig' };
const jwks = createServer((_q, r) => {
  r.setHeader('content-type', 'application/json');
  r.end(JSON.stringify({ keys: [jwk] }));
});
await new Promise((res) => jwks.listen(0, '127.0.0.1', res));
const issuer = 'http://127.0.0.1:9/realms/load';

const children = [];
function start(name, command, args, options) {
  const child = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (d) => (log = (log + d).slice(-20_000)));
  child.stderr.on('data', (d) => (log = (log + d).slice(-20_000)));
  children.push(child);
  return { child, log: () => log, name };
}
async function waitFor(url) {
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(url)).status < 500) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`NOT_READY ${url}`);
}

const apiBase = `http://127.0.0.1:${API_PORT}/api/v1`;
const api = start('api', 'node', ['apps/api/dist/main.js'], {
  cwd: root,
  env: {
    ...process.env,
    NODE_ENV: 'production',
    PORT: String(API_PORT),
    REDIS_HOST: '127.0.0.1',
    REDIS_PORT: process.env.REDIS_PORT,
    REDIS_PASSWORD: process.env.REDIS_PASSWORD,
    WEB_URL: `http://127.0.0.1:${WEB_PORT}`,
    KEYCLOAK_ISSUER: issuer,
    KEYCLOAK_JWKS_URL: `http://127.0.0.1:${jwks.address().port}/jwks`,
    KEYCLOAK_AUDIENCE: 'kurvenfunk-api',
    STORAGE_ENDPOINT: 'http://127.0.0.1:9',
    STORAGE_BUCKET: 'x',
    STORAGE_ACCESS_KEY: 'x',
    STORAGE_SECRET_KEY: 'x',
    // Production setting: read cache on.
    READ_CACHE_ENABLED: 'true',
    MEILI_URL: 'http://127.0.0.1:9',
  },
});
await waitFor(`${apiBase}/health/live`);

let webBase;
if (WITH_WEB) {
  const standalone = join(root, 'apps/web/.next/standalone/apps/web');
  if (!existsSync(join(standalone, 'server.js'))) throw new Error('WEB_STANDALONE_BUILD_MISSING');
  cpSync(join(root, 'apps/web/.next/static'), join(standalone, '.next/static'), {
    recursive: true,
  });
  start('web', 'node', ['server.js'], {
    cwd: standalone,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(WEB_PORT),
      HOSTNAME: '127.0.0.1',
      WEB_URL: `http://127.0.0.1:${WEB_PORT}`,
      API_URL: `http://127.0.0.1:${API_PORT}`,
      AUTH_URL: 'http://127.0.0.1:38999',
    },
  });
  webBase = `http://127.0.0.1:${WEB_PORT}`;
  await waitFor(`${webBase}/health`);
}

// --- Test data ----------------------------------------------------------------
const matchId = psql(
  `SELECT id FROM "Match" WHERE "competitionId" = (SELECT id FROM "Competition" WHERE slug='austrian-bundesliga') ORDER BY abs(extract(epoch FROM kickoff - now())) LIMIT 1`,
);
const hotArticleId = psql(`SELECT id FROM "Article" WHERE slug='perf-artikel-1'`);
const forumSlug = psql(
  `SELECT f.slug FROM "Thread" t JOIN "Forum" f ON f.id=t."forumId" WHERE t.slug='perf-thema-1'`,
);
const commentIds = psql(
  `SELECT id FROM "Comment" WHERE "articleId"='${hotArticleId}' AND status='VISIBLE' ORDER BY "createdAt" DESC LIMIT 200`,
).split('\n');
const subjects = psql(
  `SELECT "keycloakSubject" FROM "User" WHERE "keycloakSubject" LIKE 'perf-subject-%' ORDER BY 1 LIMIT 1000`,
).split('\n');
if (!matchId || !hotArticleId || !forumSlug) throw new Error('LOAD_TEST_DATA_MISSING');

const tokens = await Promise.all(
  subjects.map((subject) =>
    new SignJWT({ email_verified: true })
      .setProtectedHeader({ alg: 'RS256', kid: 'load' })
      .setSubject(subject)
      .setIssuer(issuer)
      .setAudience('kurvenfunk-api')
      .setIssuedAt()
      .setExpirationTime('2h')
      .sign(privateKey),
  ),
);

// --- Scenario ------------------------------------------------------------------
/** Weighted steps of a matchday session; `auth` steps use the fan's token. */
const steps = [
  { name: 'live score', weight: 20, path: () => `/matches/${matchId}` },
  { name: 'schedule', weight: 8, path: () => '/matches' },
  { name: 'table', weight: 8, path: () => '/standings/austrian-bundesliga' },
  { name: 'startpage', weight: 8, path: () => '/articles/startpage', auth: true },
  { name: 'article', weight: 10, path: () => '/articles/by-slug/perf-artikel-1' },
  { name: 'comments', weight: 12, path: () => `/articles/${hotArticleId}/comments` },
  { name: 'thread', weight: 8, path: () => `/forums/by-slug/${forumSlug}/threads/perf-thema-1` },
  { name: 'unread', weight: 10, path: () => '/notifications/unread-count', auth: true },
  { name: 'news', weight: 6, path: () => '/articles' },
  {
    name: 'write comment',
    weight: 2,
    method: 'POST',
    auth: true,
    path: () => `/articles/${hotArticleId}/comments`,
    body: (fan) => ({ body: `Lasttest ${fan} ${Date.now()} – was für ein Spiel!` }),
  },
  {
    name: 'write vote',
    weight: 2,
    method: 'PUT',
    auth: true,
    path: () => `/comments/${commentIds[Math.floor(Math.random() * commentIds.length)]}/votes`,
    body: () => ({ type: Math.random() < 0.8 ? 'UPVOTE' : 'DOWNVOTE' }),
  },
];
if (webBase) {
  steps.push(
    { name: 'web startpage', weight: 4, web: true, path: () => '/' },
    { name: 'web match', weight: 4, web: true, path: () => `/spiele/${matchId}` },
  );
}
const totalWeight = steps.reduce((sum, step) => sum + step.weight, 0);
function pickStep() {
  let r = Math.random() * totalWeight;
  for (const step of steps) if ((r -= step.weight) < 0) return step;
  return steps[0];
}

let current; // samples of the running stage
async function request(fan, step) {
  const started = performance.now();
  let status = 0;
  try {
    const response = await fetch((step.web ? webBase : apiBase) + step.path(), {
      method: step.method ?? 'GET',
      headers: {
        ...(step.auth ? { authorization: `Bearer ${tokens[fan % tokens.length]}` } : {}),
        ...(step.body ? { 'content-type': 'application/json' } : {}),
      },
      body: step.body ? JSON.stringify(step.body(fan)) : undefined,
      signal: AbortSignal.timeout(10_000),
    });
    await response.arrayBuffer();
    status = response.status;
  } catch {
    status = 0;
  }
  const ms = performance.now() - started;
  const sample = current;
  if (!sample) return;
  // Comment rate limits (429) are the spam protection working, not an error.
  const throttled = status === 429 && step.method;
  sample.push({
    step: step.name,
    ms,
    ok: (status > 0 && status < 400) || throttled,
    throttled,
    status,
  });
}

let stopAt = 0;
let activeFans = 0;
async function fan(id, until) {
  activeFans++;
  while (Date.now() < until() && Date.now() < stopAt) {
    await request(id, pickStep());
    await new Promise((r) => setTimeout(r, 1000 + Math.random() * 2000));
  }
  activeFans--;
}

const quantile = (sorted, q) =>
  sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : 0;
const loopDelay = monitorEventLoopDelay({ resolution: 20 });
loopDelay.enable();

const results = [];
let fans = 0;
let stageEnd = 0;
let passedUsers = 0;
for (const target of STAGES) {
  current = [];
  loopDelay.reset();
  const stageStart = Date.now();
  stageEnd = stageStart + (RAMP_SECONDS + STAGE_SECONDS) * 1000;
  stopAt = stageEnd;
  // Fans of the previous stage stopped; ramp up to the new target.
  const newFans = [];
  for (let i = 0; i < target; i++) {
    const delay = (i / target) * RAMP_SECONDS * 1000;
    newFans.push(
      new Promise((r) => setTimeout(r, delay)).then(() => fan(fans + i, () => stageEnd)),
    );
  }
  // Only samples after the ramp count.
  await new Promise((r) => setTimeout(r, RAMP_SECONDS * 1000));
  current = [];
  await Promise.all(newFans);
  fans += target;
  const samples = current;
  current = undefined;

  const ms = samples.map((s) => s.ms).sort((a, b) => a - b);
  const errors = samples.filter((s) => !s.ok).length;
  const row = {
    fans: target,
    requests: samples.length,
    rps: Math.round(samples.length / STAGE_SECONDS),
    p50: Math.round(quantile(ms, 0.5)),
    p95: Math.round(quantile(ms, 0.95)),
    p99: Math.round(quantile(ms, 0.99)),
    errors: `${((errors / Math.max(1, samples.length)) * 100).toFixed(2)} %`,
    throttled: samples.filter((s) => s.throttled).length,
    'loadgen lag p99': `${Math.round(loopDelay.percentile(99) / 1e6)} ms`,
  };
  row.ok = row.p95 <= P95_MS && errors / Math.max(1, samples.length) <= MAX_ERROR_RATE;
  results.push(row);
  console.log(`Stage ${target} fans: ${JSON.stringify(row)}`);

  // Slowest steps of this stage.
  const byStep = {};
  for (const s of samples) (byStep[s.step] ??= []).push(s);
  console.table(
    Object.entries(byStep)
      .map(([step, list]) => {
        const sorted = list.map((s) => s.ms).sort((a, b) => a - b);
        const statuses = {};
        for (const s of list) statuses[s.status] = (statuses[s.status] ?? 0) + 1;
        return {
          step,
          n: list.length,
          p50: Math.round(quantile(sorted, 0.5)),
          p95: Math.round(quantile(sorted, 0.95)),
          status: Object.entries(statuses)
            .map(([k, v]) => `${k}:${v}`)
            .join(' '),
        };
      })
      .sort((a, b) => b.p95 - a.p95),
  );
  if (!row.ok) {
    console.log(
      `Stage ${target} failed (p95 > ${P95_MS} ms or errors > ${MAX_ERROR_RATE * 100} %); stopping.`,
    );
    break;
  }
  passedUsers = target;
  await new Promise((r) => setTimeout(r, 3000));
}

console.log('\n=== Matchday load test ===');
console.table(results);
console.log(
  `Connections in PostgreSQL at the end: ${psql('SELECT count(*) FROM pg_stat_activity')}`,
);
for (const child of children) child.kill('SIGKILL');
jwks.close();
if (passedUsers < REQUIRED_USERS) {
  console.log(api.log().slice(-2000));
  console.error(
    `LOAD_TEST_FAILED: passed ${passedUsers} concurrent fans, required ${REQUIRED_USERS}`,
  );
  process.exit(1);
}
console.log(
  `LOAD_TEST: PASS (${passedUsers} concurrent fans within p95 ${P95_MS} ms, errors <= ${MAX_ERROR_RATE * 100} %)`,
);
process.exit(0);
