/* eslint-disable @typescript-eslint/no-require-imports -- isolated Chromium runner */
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { join, resolve } = require('node:path');

const listen = (server) =>
  new Promise((done, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', done);
  });
const close = (server) =>
  server.listening ? new Promise((done) => server.close(done)) : Promise.resolve();

// Phase 25 (237–239, 244, 245): admin dashboard, user search/detail, audit
// log and system status in real Chromium against an in-memory API double.
async function main() {
  const installed = process.env.PLAYWRIGHT_MODULE_DIR;
  if (!installed) throw new Error('PLAYWRIGHT_MODULE_DIR is required');
  const { chromium } = require(join(installed, 'playwright'));
  const { build } = require(join(installed, 'esbuild'));
  const root = resolve(__dirname, '..');
  const base = './src/features/admin/system-pages/';

  const source = [
    "import React from 'react';",
    "import { createRoot } from 'react-dom/client';",
    `import { AdminDashboard } from '${base}admin-dashboard';`,
    `import { AdminUserSearch } from '${base}admin-user-search';`,
    `import { AdminUserDetail } from '${base}admin-user-detail';`,
    `import { AdminAuditLog } from '${base}admin-audit-log';`,
    `import { AdminSystemStatus } from '${base}admin-system-status';`,
    'const params = new URL(window.location.href).searchParams;',
    'const api = window.location.origin;',
    'const views = {',
    '  dashboard: <AdminDashboard apiUrl={api} />,',
    '  users: <AdminUserSearch apiUrl={api} />,',
    '  detail: <AdminUserDetail apiUrl={api} userId={params.get("id")} />,',
    '  audit: <AdminAuditLog apiUrl={api} initialTargetUserId={params.get("target") ?? undefined} />,',
    '  system: <AdminSystemStatus apiUrl={api} />,',
    '};',
    'createRoot(document.getElementById("root")).render(views[params.get("view")]);',
  ].join('\n');

  const built = await build({
    stdin: {
      contents: source,
      resolveDir: root,
      sourcefile: join(root, 'phase25-admin-harness.tsx'),
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    outdir: '/tmp/phase25-admin',
    platform: 'browser',
    format: 'iife',
    jsx: 'automatic',
    loader: { '.module.css': 'local-css', '.css': 'css' },
    define: { 'process.env.NODE_ENV': '"development"' },
    plugins: [
      {
        name: 'isolated-auth-and-link',
        setup(builder) {
          builder.onResolve({ filter: /auth\/auth-provider$/ }, () => ({
            path: 'auth-stub',
            namespace: 'phase25-stub',
          }));
          builder.onResolve({ filter: /^next\/link$/ }, () => ({
            path: 'link-stub',
            namespace: 'phase25-stub',
          }));
          builder.onLoad({ filter: /.*/, namespace: 'phase25-stub' }, (args) => ({
            contents:
              args.path === 'auth-stub'
                ? [
                    'const role = new URL(window.location.href).searchParams.get("role") ?? "ADMIN";',
                    "const state = { initialized: true, authenticated: true, token: 'token-admin',",
                    '  user: { id: "me", roles: [role], status: "ACTIVE", onboardingCompleted: true } };',
                    'export function useAuth() { return state; }',
                  ].join('\n')
                : "import React from 'react'; export default function Link({href, children, ...rest}) {" +
                  "return React.createElement('a', {href, ...rest}, children); }",
            loader: 'js',
            resolveDir: root,
          }));
        },
      },
    ],
    logLevel: 'silent',
  });
  const js = built.outputFiles.find((file) => file.path.endsWith('.js'))?.text;
  const css = built.outputFiles.find((file) => file.path.endsWith('.css'))?.text;
  assert.ok(js);
  assert.ok(css);

  const USER_ID = '00000000-0000-4000-8000-000000000025';
  const auditEntry = (n) => ({
    id: '00000000-0000-4000-8000-' + String(n).padStart(12, '0'),
    occurredAt: new Date(Date.UTC(2026, 11, 3, 12, 0, 0) - n * 60_000).toISOString(),
    actorType: 'USER',
    actorLabel: null,
    action: n % 2 ? 'USER_STATUS_CHANGED' : 'CARD_ISSUED',
    category: n % 2 ? 'ACCOUNT' : 'MODERATION',
    targetType: 'USER',
    targetId: USER_ID,
    actorUser: { id: 'admin', nickname: 'admin-anna' },
    targetUser: { id: USER_ID, nickname: 'fan-ziel' },
  });
  let systemChecks = 0;
  const requests = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const path = url.pathname;
    if (path === '/bundle.js' || path === '/bundle.css') {
      res.setHeader('Content-Type', path.endsWith('js') ? 'application/javascript' : 'text/css');
      res.end(path.endsWith('js') ? js : css);
      return;
    }
    if (path.startsWith('/api/v1/')) {
      requests.push({ path, query: url.search, auth: req.headers.authorization });
      const send = (code, payload) => {
        res.writeHead(code, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(payload));
      };
      if (req.headers.authorization !== 'Bearer token-admin') return send(401, {});
      if (path === '/api/v1/admin/dashboard') {
        return send(200, {
          data: {
            asOf: '2026-12-04T08:00:00.000Z',
            users: { total: 1234, active: 1200, limited: 30, banned: 4 },
            articles: { published: 512, scheduled: 3, inReview: 2, drafts: 9 },
            moderation: { openReports: 7, activeYellowCards: 12, activeRedCards: 1 },
            imports: { last24h: 48, failed: 2, running: 1 },
          },
        });
      }
      if (path === '/api/v1/admin/users') {
        const q = url.searchParams.get('q');
        if (q.includes('@')) return send(503, { code: 'USER_DIRECTORY_UNAVAILABLE' });
        return send(200, {
          data: {
            mode: 'nickname',
            items: [
              {
                id: USER_ID,
                nickname: 'fan-ziel',
                status: 'LIMITED',
                roles: ['USER'],
                createdAt: '2026-10-01T10:00:00.000Z',
                favoriteClub: { name: 'SK Rapid Wien' },
              },
            ],
          },
        });
      }
      if (path === '/api/v1/admin/users/' + USER_ID) {
        return send(200, {
          data: {
            id: USER_ID,
            nickname: 'fan-ziel',
            status: 'LIMITED',
            fanPreference: 'CLUB',
            onboardingCompleted: true,
            createdAt: '2026-10-01T10:00:00.000Z',
            updatedAt: '2026-12-01T10:00:00.000Z',
            roles: ['USER'],
            favoriteClub: { name: 'SK Rapid Wien', slug: 'rapid' },
            profile: { displayName: 'Ziel <script>x</script>', bio: null },
            account: { unavailable: true },
            counts: { comments: 3, threads: 1, posts: 8, reportsCreated: 0, reportsReceived: 2 },
          },
        });
      }
      if (path.startsWith('/api/v1/admin/users/')) return send(404, { code: 'USER_NOT_FOUND' });
      if (path === '/api/v1/admin/audit') {
        const cursor = url.searchParams.get('cursor');
        const category = url.searchParams.get('category');
        if (category === 'SYSTEM') {
          return send(200, {
            data: { items: [], pagination: { hasNextPage: false, nextCursor: null } },
          });
        }
        const start = cursor ? 50 : 0;
        const count = cursor ? 5 : 50;
        return send(200, {
          data: {
            items: Array.from({ length: count }, (_, i) => auditEntry(start + i + 1)),
            pagination: cursor
              ? { hasNextPage: false, nextCursor: null }
              : { hasNextPage: true, nextCursor: 'page-2' },
          },
        });
      }
      if (path === '/api/v1/admin/system/status') {
        systemChecks += 1;
        return send(200, {
          data: {
            checkedAt: '2026-12-04T08:00:00.000Z',
            overall: systemChecks > 1 ? 'ok' : 'degraded',
            components: {
              postgres: { state: 'ok', latencyMs: 2 },
              redis: { state: 'ok', latencyMs: 1 },
              keycloak: { state: 'ok', latencyMs: 15 },
              meilisearch:
                systemChecks > 1
                  ? {
                      state: 'ok',
                      latencyMs: 3,
                      documents: { articles: 512, clubs: 20, threads: 88 },
                    }
                  : { state: 'degraded', latencyMs: 3, detail: 'Such-Key fehlt' },
            },
            queues: {
              'search-index': { waiting: 0, active: 1, delayed: 0, failed: 0 },
              notifications: { waiting: 4, active: 0, delayed: 0, failed: 1 },
              'news-import': null,
            },
          },
        });
      }
      return send(404, { code: 'UNKNOWN_FIXTURE_ENDPOINT' });
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(
      '<!doctype html><html lang="de-AT"><head><meta name="viewport" ' +
        'content="width=device-width,initial-scale=1"><style>' +
        '*{box-sizing:border-box}body{margin:0;font-family:Arial,sans-serif}' +
        '#root{max-width:1050px;width:calc(100% - 24px);margin:auto}' +
        ':root{--kf-text:#222;--kf-text-muted:#555;--kf-border:#ccc;--kf-accent:#155fa0;' +
        '--kf-link:#155fa0;--kf-surface:#fff;--kf-space-1:4px;--kf-space-2:8px;' +
        '--kf-space-3:12px;--kf-space-4:16px;--kf-space-5:20px;--kf-space-6:24px;' +
        '--kf-radius-md:8px;--kf-radius-lg:12px;--kf-border-width-1:1px}</style>' +
        '<link rel="stylesheet" href="/bundle.css"></head><body>' +
        '<div id="root"></div><script src="/bundle.js"></script></body></html>',
    );
  });

  await listen(server);
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch();
  const errors = [];
  const noOverflow = async (page, label) => {
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    assert.equal(overflow, false, 'no horizontal page scrolling on mobile: ' + label);
  };
  try {
    for (const viewport of [
      { width: 1280, height: 900 },
      { width: 375, height: 812 },
    ]) {
      const mobile = viewport.width < 600;
      const page = await browser.newPage({ viewport });
      page.on('pageerror', (error) => errors.push(error.message));

      // 237 Dashboard: real counters, admin links only for administrators.
      await page.goto(origin + '/?view=dashboard');
      await page.getByRole('heading', { level: 2, name: 'Benutzer' }).waitFor();
      assert.match(await page.locator('#root').innerText(), /1[\s\u00a0\u202f.]234/u);
      await page.getByText('Gesperrt (BANNED)').waitFor();
      await page.getByRole('link', { name: 'Systemstatus' }).waitFor();
      if (mobile) await noOverflow(page, 'dashboard');
      await page.goto(origin + '/?view=dashboard&role=EDITOR');
      await page.getByRole('heading', { level: 2, name: 'Artikel' }).waitFor();
      assert.equal(await page.getByRole('link', { name: 'Systemstatus' }).count(), 0);

      // 238 User search: nickname results link to the detail; e-mail outage explained.
      await page.goto(origin + '/?view=users');
      const box = page.getByRole('searchbox', { name: 'Nickname, E-Mail oder User-ID' });
      await box.fill('fan');
      await page.getByRole('button', { name: 'Suchen' }).click();
      await page
        .getByRole('status')
        .filter({ hasText: '1 Treffer (Suche nach Nickname)' })
        .waitFor();
      assert.equal(
        await page.getByRole('link', { name: 'fan-ziel' }).getAttribute('href'),
        '/admin/benutzer/' + USER_ID,
      );
      await page.getByRole('cell', { name: 'Eingeschränkt' }).waitFor();
      await box.fill('fan@example.org');
      await page.getByRole('button', { name: 'Suchen' }).click();
      await page
        .getByRole('alert')
        .filter({ hasText: 'E-Mail-Suche ist derzeit nicht verfügbar' })
        .waitFor();
      if (mobile) await noOverflow(page, 'users');

      // 239 Detail: profile, unavailable e-mail, escaped text, links onwards.
      await page.goto(origin + '/?view=detail&id=' + USER_ID);
      await page.getByRole('heading', { level: 1, name: 'fan-ziel' }).waitFor();
      await page.getByText('Derzeit nicht abrufbar').waitFor();
      await page.getByText('Ziel <script>x</script>').waitFor();
      assert.equal(
        await page.getByRole('link', { name: 'Audit-Historie' }).getAttribute('href'),
        '/admin/audit?targetUserId=' + USER_ID,
      );
      await page.getByRole('link', { name: 'Karten, Sanktionen und Reports' }).waitFor();
      if (mobile) await noOverflow(page, 'detail');
      await page.goto(origin + '/?view=detail&id=00000000-0000-4000-8000-000000000999');
      await page.getByRole('alert').filter({ hasText: 'nicht gefunden' }).waitFor();

      // 244 Audit: target filter from URL, older pages appended, category filter resets.
      requests.length = 0;
      await page.goto(origin + '/?view=audit&target=' + USER_ID);
      await page.getByRole('button', { name: 'Ältere Einträge laden' }).waitFor();
      assert.equal(await page.locator('tbody tr').count(), 51); // 50 rows + button row
      assert.ok(requests.some((r) => r.query.includes('targetUserId=' + USER_ID)));
      await page.getByRole('button', { name: 'Ältere Einträge laden' }).click();
      await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 55);
      assert.equal(await page.getByRole('button', { name: 'Ältere Einträge laden' }).count(), 0);
      await page.getByLabel('Kategorie').selectOption('SYSTEM');
      await page.getByText('Keine Einträge für diese Auswahl.').waitFor();
      assert.ok(requests.some((r) => r.query.includes('category=SYSTEM')));
      if (mobile) await noOverflow(page, 'audit');

      // 245 System: badges and refresh.
      systemChecks = 0;
      await page.goto(origin + '/?view=system');
      await page.getByRole('status').filter({ hasText: 'Eingeschränkt' }).waitFor();
      await page.getByText('Such-Key fehlt').waitFor();
      await page.getByRole('cell', { name: 'Nicht abrufbar' }).waitFor();
      await page.getByRole('button', { name: 'Erneut prüfen' }).click();
      await page.getByRole('status').filter({ hasText: 'Betriebsbereit' }).waitFor();
      await page.getByText('threads').waitFor();
      if (mobile) await noOverflow(page, 'system');

      assert.ok(requests.every((r) => r.auth === 'Bearer token-admin'));
      await page.close();
    }
    assert.deepEqual(errors, []);
    console.log('PHASE25_ADMIN_BROWSER: PASS (desktop + mobile)');
  } finally {
    await browser.close();
    await close(server);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
