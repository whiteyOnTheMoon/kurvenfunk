// Phase 31.295: route inventory of the BUILT API (apps/api/dist).
//
// Reads the Nest routing metadata of every controller and fails when
//  - a write route (POST/PUT/PATCH/DELETE) has no guard, or
//  - a route under an admin/management path has no guard, or
//  - a public (unguarded) GET route is not on the reviewed allowlist below.
// A new public route therefore needs a conscious entry here. Prints the full
// inventory with --list. No database or network needed.
import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';

const root = new URL('../../..', import.meta.url).pathname.replace(/\/$/, '');
const dist = join(root, 'apps/api/dist');
const require = createRequire(join(root, 'apps/api/package.json'));
require('reflect-metadata');

const METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'ALL', 'OPTIONS', 'HEAD', 'SEARCH'];

/**
 * Reviewed public GET routes (no login): public content, health and search.
 * Pattern syntax: exact path; `:param` segments as in the controller.
 */
export const PUBLIC_READ_ALLOWLIST = new Set([
  // Editorial content (only PUBLISHED articles; drafts need the editor routes)
  'GET /articles',
  'GET /articles/startpage/neutral',
  'GET /articles/by-slug/:slug',
  'GET /articles/:articleId/comments',
  'GET /categories',
  'GET /categories/:id',
  'GET /tags',
  'GET /tags/:id',
  'GET /media/:id',
  'GET /media/:id/content',
  // Comment votes: only aggregated counts, never who voted
  'GET /reactions/comments',
  'GET /comments/:commentId/votes',
  // Sports data
  'GET /clubs',
  'GET /clubs/:slug',
  'GET /clubs/:slug/overview',
  'GET /competitions',
  'GET /competitions/:slug',
  'GET /matches',
  'GET /matches/:id',
  'GET /seasons/competition/:competitionSlug',
  'GET /seasons/competition/:competitionSlug/current',
  'GET /seasons/competition/:competitionSlug/:seasonSlug',
  'GET /standings/:competitionSlug',
  'GET /standings/season/:seasonId',
  // Forum (public forums only; hidden threads/posts are filtered in the service)
  'GET /forums/categories',
  'GET /forums/categories/:slug',
  'GET /forums/clubs/:clubSlug',
  'GET /forums/by-slug/:forumSlug/threads',
  'GET /forums/by-slug/:forumSlug/threads/:threadSlug',
  'GET /forums/by-slug/:forumSlug/threads/:threadSlug/merge-target',
  // Search (IP rate limit, 100 characters, public fields only)
  'GET /search',
  // Health; /health/traffic answers 404 without the MONITORING_TOKEN header
  'GET /health',
  'GET /health/live',
  'GET /health/ready',
  'GET /health/traffic',
]);

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? walk(join(dir, e.name))
      : e.name.endsWith('.controller.js')
        ? [join(dir, e.name)]
        : [],
  );
}
const join2 = (...parts) =>
  '/' +
  parts
    .flatMap((p) => (Array.isArray(p) ? p[0] : (p ?? '')).split('/'))
    .filter(Boolean)
    .join('/');

const routes = [];
for (const file of walk(dist)) {
  if (file.includes('request-id-test')) continue; // test-only module, not registered in production
  for (const C of Object.values(require(file))) {
    if (typeof C !== 'function' || !Reflect.getMetadata('__controller__', C)) continue;
    const base = Reflect.getMetadata('path', C);
    const classGuards = Reflect.getMetadata('__guards__', C) ?? [];
    for (const key of Object.getOwnPropertyNames(C.prototype)) {
      const handler = C.prototype[key];
      if (key === 'constructor' || typeof handler !== 'function') continue;
      const method = Reflect.getMetadata('method', handler);
      if (method === undefined) continue;
      const guards = [...classGuards, ...(Reflect.getMetadata('__guards__', handler) ?? [])];
      const paths = [Reflect.getMetadata('path', handler)].flat();
      for (const p of paths) {
        routes.push({
          route: `${METHODS[method]} ${join2(base, p)}`,
          guards: guards.map((g) => g.name ?? 'guard'),
          permissions:
            Reflect.getMetadata('permissions', handler) ??
            Reflect.getMetadata('permissions', C) ??
            [],
          source: `${relative(dist, file)}#${key}`,
        });
      }
    }
  }
}

/** Guards that verify the Keycloak JWT; every protected route needs one. */
const AUTHENTICATING_GUARDS = new Set(['AuthGuard', 'AppealIdentityGuard']);

const problems = [];
for (const r of routes) {
  const [method, path] = r.route.split(' ');
  const guarded = r.guards.some((g) => AUTHENTICATING_GUARDS.has(g));
  if (r.guards.length && !guarded)
    problems.push(`guards without authentication: ${r.route} (${r.guards})`);
  if (r.guards.includes('PermissionsGuard') && r.guards[0] !== 'AuthGuard')
    problems.push(`PermissionsGuard must run after AuthGuard: ${r.route}`);
  if (r.guards.length && !guarded) continue;
  if (method !== 'GET' && !guarded)
    problems.push(`write route without guard: ${r.route} (${r.source})`);
  else if (/\/(admin|management)(\/|$)/.test(path) && !guarded)
    problems.push(`admin route without guard: ${r.route} (${r.source})`);
  else if (!guarded && !PUBLIC_READ_ALLOWLIST.has(r.route))
    problems.push(`public read route not reviewed: ${r.route} (${r.source})`);
}
const stale = [...PUBLIC_READ_ALLOWLIST].filter((a) => !routes.some((r) => r.route === a));
for (const s of stale) problems.push(`allowlist entry without route: ${s}`);

if (process.argv.includes('--list')) {
  console.table(
    routes.map((r) => ({ route: r.route, guards: r.guards.join(','), source: r.source })),
  );
}
const guarded = routes.filter((r) => r.guards.some((g) => AUTHENTICATING_GUARDS.has(g))).length;
console.log(
  `Routes: ${routes.length}, guarded: ${guarded}, public reads: ${routes.length - guarded}`,
);
if (routes.length < 50)
  problems.push(`only ${routes.length} routes found – is apps/api/dist built?`);
if (problems.length) {
  console.error(problems.map((p) => `ROUTE_AUDIT: ${p}`).join('\n'));
  process.exit(1);
}
console.log('ROUTE_AUDIT: PASS');
