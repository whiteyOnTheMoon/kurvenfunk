// Phase 27.259/260: starts the BUILT API against the seeded perf database,
// measures the hot read endpoints and fails when one breaks its budget.
// Also prints the slowest statements with sequential scans in their generic
// plans. Started by run-query-budget.sh; never point it at a real database.
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { runWebQuality } from './web-quality.mjs';
import { runWebVitals, WEB_BUDGETS, WEB_PORT } from './web-vitals.mjs';

const root = new URL('../../..', import.meta.url).pathname.replace(/\/$/, '');
const container = process.env.PERF_PG_CONTAINER;
if (!container || !process.env.DATABASE_URL?.includes('127.0.0.1')) {
  throw new Error('QUERY_BUDGET_REQUIRES_DISPOSABLE_DATABASE');
}
/** p50 latency budget per endpoint in ms (6 calls, warm). */
const BUDGET_MS = Number(process.env.QUERY_BUDGET_MS ?? 150);
const require = createRequire(root + '/apps/api/package.json');
const { exportJWK, generateKeyPair, SignJWT } = require('jose');

const psql = (sql) =>
  execFileSync(
    'docker',
    ['exec', container, 'psql', '-U', 'perf', '-d', 'perf', '-At', '-F', '\t', '-c', sql],
    { encoding: 'utf8' },
  );

const { privateKey, publicKey } = await generateKeyPair('RS256');
const jwk = { ...(await exportJWK(publicKey)), kid: 'perf', alg: 'RS256', use: 'sig' };
const jwks = createServer((_q, r) => {
  r.setHeader('content-type', 'application/json');
  r.end(JSON.stringify({ keys: [jwk] }));
});
await new Promise((res) => jwks.listen(0, '127.0.0.1', res));
const issuer = 'http://127.0.0.1:9/realms/perf';
const env = {
  ...process.env,
  NODE_ENV: 'production',
  PORT: '38080',
  DATABASE_URL: process.env.DATABASE_URL,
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
  READ_CACHE_ENABLED: 'false',
  MEILI_URL: 'http://127.0.0.1:9',
};
const api = spawn('node', ['apps/api/dist/main.js'], {
  cwd: root,
  env,
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
api.stdout.on('data', (d) => (log += d));
api.stderr.on('data', (d) => (log += d));
const base = 'http://127.0.0.1:38080/api/v1';
for (let i = 0; i < 60; i++) {
  try {
    if ((await fetch(base + '/health/live')).ok) break;
  } catch {}
  await new Promise((r) => setTimeout(r, 500));
}

const token = await new SignJWT({ email_verified: true })
  .setProtectedHeader({ alg: 'RS256', kid: 'perf' })
  .setSubject('perf-subject-1')
  .setIssuer(issuer)
  .setAudience('kurvenfunk-api')
  .setIssuedAt()
  .setExpirationTime('30m')
  .sign(privateKey);
const hotArticle = psql(`SELECT id FROM "Article" WHERE slug='perf-artikel-1'`).trim();
const hotThread = 'perf-thema-1';
const forumOfHot = psql(
  `SELECT f.slug FROM "Thread" t JOIN "Forum" f ON f.id=t."forumId" WHERE t.slug='perf-thema-1'`,
).trim();

const routes = [
  ['articles', '/articles'],
  ['articles club', '/articles?club=perf-club-3'],
  ['articles competition', '/articles?competition=perf-liga'],
  ['article by slug', '/articles/by-slug/perf-artikel-1'],
  ['startpage neutral', '/articles/startpage/neutral'],
  ['startpage personal', '/articles/startpage', true],
  ['comments newest (hot)', `/articles/${hotArticle}/comments`],
  ['comments popular (hot)', `/articles/${hotArticle}/comments?sort=popular`],
  ['threads (forum)', `/forums/by-slug/${forumOfHot}/threads`],
  ['thread page (hot)', `/forums/by-slug/${forumOfHot}/threads/${hotThread}`],
  ['forum club', '/forums/clubs/perf-club-1'],
  ['notifications (hot user)', '/notifications', true],
  ['unread count (hot user)', '/notifications/unread-count', true],
  ['profile', '/profiles/me', true],
];
psql('SELECT pg_stat_statements_reset()');
const results = [];
for (const [name, path, auth] of routes) {
  const times = [];
  let status = 0;
  for (let i = 0; i < 6; i++) {
    const t = performance.now();
    const r = await fetch(base + path, {
      headers: auth ? { authorization: 'Bearer ' + token } : {},
    });
    await r.arrayBuffer();
    status = r.status;
    times.push(performance.now() - t);
  }
  times.sort((a, b) => a - b);
  const p50 = Math.round(times[2]);
  results.push({
    name,
    status,
    p50,
    max: Math.round(times[5]),
    ok: status < 400 && p50 <= BUDGET_MS,
  });
}
console.table(results);
const rows = psql(
  `SELECT round(mean_exec_time::numeric,1), calls, regexp_replace(query, '\\s+', ' ', 'g') FROM pg_stat_statements WHERE dbid=(SELECT oid FROM pg_database WHERE datname='perf') AND query NOT ILIKE '%pg_stat_statements%' AND query ILIKE 'SELECT%' ORDER BY mean_exec_time DESC LIMIT 15`,
)
  .trim()
  .split('\n');
for (const row of rows) {
  const [mean, calls, query] = row.split('\t');
  if (Number(mean) < 5) continue; // Only statements worth a look.
  console.log(`\n### ${mean} ms × ${calls}: ${query.slice(0, 220)}`);
  try {
    const plan = psql(`EXPLAIN (GENERIC_PLAN) ${query}`);
    const seq = plan
      .split('\n')
      .filter((l) => /Seq Scan|Sort  |Sort Method|Hash Join|Bitmap/.test(l));
    console.log(seq.slice(0, 6).join('\n') || '(index only)');
  } catch (e) {
    console.log('explain failed');
  }
}
let webFailed = [];
let qualityFailures = [];
if (process.env.PERF_WEB === '1') {
  const hotClub = psql(
    `SELECT c.slug FROM "Thread" t JOIN "Forum" f ON f.id=t."forumId" JOIN "Club" c ON c.id=f."clubId" WHERE t.slug='perf-thema-1'`,
  ).trim();
  const web = await runWebVitals({
    root,
    apiUrl: 'http://127.0.0.1:38080',
    pages: [
      ['startseite', '/'],
      ['news', '/news'],
      ['artikel (hot)', '/artikel/perf-artikel-1'],
      ['tabelle', '/tabelle'],
      ['verein', '/vereine/perf-club-1'],
      ['forum thema (hot)', `/forum/verein/${hotClub}/thema/${hotThread}`],
    ],
    after: async ({ browser, base }) => {
      const matchId = psql(`SELECT id FROM "Match" ORDER BY kickoff DESC LIMIT 1`).trim();
      const quality = await runWebQuality({
        browser,
        base,
        pages: [
          { name: 'startseite', path: '/' },
          { name: 'news', path: '/news' },
          {
            name: 'artikel',
            path: '/artikel/perf-artikel-1',
            jsonLd: ['NewsArticle', 'BreadcrumbList'],
          },
          { name: 'tabelle', path: '/tabelle' },
          { name: 'spiele', path: '/spiele' },
          { name: 'spiel', path: `/spiele/${matchId}`, jsonLd: ['SportsEvent', 'BreadcrumbList'] },
          {
            name: 'verein',
            path: '/vereine/perf-club-1',
            jsonLd: ['SportsTeam', 'BreadcrumbList'],
          },
          // 282: club colours that are hard to read on (yellow, light blue, silver).
          { name: 'verein gelb', path: '/vereine/perf-club-2' },
          { name: 'verein hellblau', path: '/vereine/perf-club-3' },
          { name: 'verein silber', path: '/vereine/perf-club-10' },
          { name: 'forum', path: '/forum' },
          { name: 'forum verein', path: `/forum/verein/${hotClub}` },
          { name: 'forum thema', path: `/forum/verein/${hotClub}/thema/${hotThread}` },
          { name: 'suche', path: '/suche?q=perf', canonical: false, keyboard: false },
          // 298/299: legal pages, here without operator details ("Angabe fehlt").
          { name: 'impressum', path: '/impressum' },
          { name: 'datenschutz', path: '/datenschutz' },
        ],
      });
      console.table(quality.rows);
      qualityFailures = quality.failures;
    },
  });
  console.table(web);
  console.log(`Web budgets: ${JSON.stringify(WEB_BUDGETS)}`);
  webFailed = web.filter((r) => !r.ok);
}
api.kill();
jwks.close();
if (qualityFailures.length > 0) {
  console.error(`WEB_QUALITY_FAILED:\n- ${qualityFailures.join('\n- ')}`);
  process.exitCode = 1;
}
if (webFailed.length > 0) {
  console.error(`WEB_VITALS_FAILED: ${webFailed.map((r) => r.name).join(', ')}`);
  process.exitCode = 1;
}
const failed = results.filter((r) => !r.ok);
if (failed.length > 0) {
  if (failed.some((r) => r.status >= 500)) console.log(log.slice(-3000));
  console.error(
    `QUERY_BUDGET_FAILED: ${failed.map((r) => r.name).join(', ')} (budget ${BUDGET_MS} ms)`,
  );
  process.exit(1);
}
console.log(`QUERY_BUDGET: PASS (${results.length} endpoints, p50 <= ${BUDGET_MS} ms)`);
