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

// Phase 23.227: read/unread in the private inbox and the header bell, in real
// Chromium against an in-memory API double. No DEV access, no real accounts.
async function main() {
  const installed = process.env.PLAYWRIGHT_MODULE_DIR;
  if (!installed) throw new Error('PLAYWRIGHT_MODULE_DIR is required');
  const { chromium } = require(join(installed, 'playwright'));
  const { build } = require(join(installed, 'esbuild'));
  const root = resolve(__dirname, '..');

  const source = [
    "import React from 'react';",
    "import { createRoot } from 'react-dom/client';",
    "import { NotificationInbox } from './src/features/notifications/notification-inbox';",
    "import { NotificationBell } from './src/features/notifications/notification-bell';",
    'createRoot(document.getElementById("root")).render(<>',
    '  <nav id="bell"><NotificationBell apiUrl={window.location.origin} /></nav>',
    '  <NotificationInbox apiUrl={window.location.origin} />',
    '</>);',
  ].join('\n');

  const built = await build({
    stdin: {
      contents: source,
      resolveDir: root,
      sourcefile: join(root, 'phase23-notifications-harness.tsx'),
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    outdir: '/tmp/phase23-notifications',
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
            namespace: 'phase23-stub',
          }));
          builder.onResolve({ filter: /^next\/link$/ }, () => ({
            path: 'link-stub',
            namespace: 'phase23-stub',
          }));
          builder.onLoad({ filter: /.*/, namespace: 'phase23-stub' }, (args) => ({
            contents:
              args.path === 'auth-stub'
                ? [
                    'const state = { initialized: true, sessionRecovering: false,',
                    "  authenticated: true, token: 'token-owner', user: { id: 'owner' } };",
                    'export function useAuth() { return state; }',
                  ].join('\n')
                : // Real navigation is irrelevant here; keep the click handler.
                  "import React from 'react'; export default function Link({href, children, onClick, ...rest}) {" +
                  "return React.createElement('a', {href, ...rest, onClick: (e) => { e.preventDefault(); onClick && onClick(e); }}, children); }",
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

  const uuid = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
  const rows = new Map();
  const add = (n, readAt, createdAt) =>
    rows.set(uuid(n), {
      id: uuid(n),
      type: 'COMMENT_REPLY',
      title: 'Antwort ' + n,
      body: 'Jemand hat auf deinen Beitrag ' + n + ' geantwortet.',
      url: '/forum/thema-' + n,
      createdAt,
      readAt,
    });
  add(1, null, '2026-12-03T10:03:00.000Z');
  add(2, null, '2026-12-03T10:02:00.000Z');
  add(3, '2026-12-03T10:05:00.000Z', '2026-12-03T10:01:00.000Z');

  let failNextWrite = false;
  const requests = [];
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://127.0.0.1').pathname;
    const query = new URL(req.url, 'http://127.0.0.1').searchParams;
    if (path === '/bundle.js' || path === '/bundle.css') {
      res.setHeader('Content-Type', path.endsWith('js') ? 'application/javascript' : 'text/css');
      res.end(path.endsWith('js') ? js : css);
      return;
    }
    if (path.startsWith('/api/v1/')) {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        requests.push({ method: req.method, path, body, auth: req.headers.authorization });
        const send = (code, payload) => {
          res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify(payload));
        };
        if (req.headers.authorization !== 'Bearer token-owner') return send(401, {});
        const unread = () => [...rows.values()].filter((row) => row.readAt === null).length;
        if (req.method === 'GET' && path === '/api/v1/notifications/unread-count') {
          return send(200, { data: { count: unread() } });
        }
        if (req.method === 'GET' && path === '/api/v1/notifications') {
          const items = [...rows.values()]
            .filter((row) => query.get('filter') !== 'unread' || row.readAt === null)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          return send(200, {
            data: { items, pagination: { hasNextPage: false, nextCursor: null } },
          });
        }
        const match = /^\/api\/v1\/notifications\/([0-9a-f-]{36})\/read$/u.exec(path);
        if (match && (req.method === 'PUT' || req.method === 'DELETE')) {
          if (failNextWrite) {
            failNextWrite = false;
            return send(500, { error: 'FAILED' });
          }
          const row = rows.get(match[1]);
          if (!row) return send(404, {});
          if (req.method === 'PUT' && row.readAt === null) row.readAt = new Date().toISOString();
          if (req.method === 'DELETE') row.readAt = null;
          return send(200, { data: { id: row.id, readAt: row.readAt } });
        }
        if (req.method === 'POST' && path === '/api/v1/notifications/read-all') {
          const before = JSON.parse(body || '{}').before;
          let updated = 0;
          for (const row of rows.values()) {
            if (row.readAt === null && row.createdAt <= before) {
              row.readAt = new Date().toISOString();
              updated += 1;
            }
          }
          return send(200, { data: { updated } });
        }
        return send(404, { error: 'UNKNOWN_FIXTURE_ENDPOINT' });
      });
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(
      '<!doctype html><html lang="de-AT"><head><meta name="viewport" ' +
        'content="width=device-width,initial-scale=1"><style>' +
        '*{box-sizing:border-box}body{margin:0;font-family:Arial,sans-serif}' +
        '#root{max-width:1050px;width:calc(100% - 24px);margin:auto}' +
        ':root{--kf-text:#222;--kf-text-muted:#555;--kf-border:#ccc;--kf-accent:#155fa0;' +
        '--kf-space-1:4px;--kf-space-2:8px;--kf-space-3:12px;--kf-space-4:16px;' +
        '--kf-space-6:24px;--kf-radius-md:8px}</style>' +
        '<link rel="stylesheet" href="/bundle.css"></head><body>' +
        '<div id="root"></div><script src="/bundle.js"></script></body></html>',
    );
  });

  await listen(server);
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch();
  const errors = [];
  try {
    for (const viewport of [
      { width: 1280, height: 900 },
      { width: 375, height: 812 },
    ]) {
      // Reset fixture state per viewport.
      rows.clear();
      add(1, null, '2026-12-03T10:03:00.000Z');
      add(2, null, '2026-12-03T10:02:00.000Z');
      add(3, '2026-12-03T10:05:00.000Z', '2026-12-03T10:01:00.000Z');
      requests.length = 0;

      const page = await browser.newPage({ viewport });
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(origin + '/');
      const bell = page.locator('#bell a');
      await page.getByRole('status').filter({ hasText: '2 ungelesen' }).waitFor();
      assert.equal(await bell.getAttribute('aria-label'), 'Benachrichtigungen, 2 ungelesen');

      // 1. Single item: read, then unread again; bell follows via event.
      const first = page.locator('li').filter({ hasText: 'Antwort 1' });
      await first.getByRole('button', { name: 'Als gelesen markieren' }).click();
      await page.getByRole('status').filter({ hasText: '1 ungelesen' }).waitFor();
      await page.waitForFunction(
        () =>
          document.querySelector('#bell a')?.getAttribute('aria-label') ===
          'Benachrichtigungen, 1 ungelesen',
      );
      await first.getByRole('button', { name: 'Als ungelesen markieren' }).click();
      await page.getByRole('status').filter({ hasText: '2 ungelesen' }).waitFor();
      assert.ok(requests.some((r) => r.method === 'PUT' && r.path.includes(uuid(1))));
      assert.ok(requests.some((r) => r.method === 'DELETE' && r.path.includes(uuid(1))));

      // 2. A failed write shows an error and leaves the state untouched.
      failNextWrite = true;
      await first.getByRole('button', { name: 'Als gelesen markieren' }).click();
      await page.getByRole('alert').filter({ hasText: 'Lesestatus' }).waitFor();
      await page.getByRole('status').filter({ hasText: '2 ungelesen' }).waitFor();

      // 3. "Zum Inhalt" marks read with a keepalive request.
      await page
        .locator('li')
        .filter({ hasText: 'Antwort 2' })
        .getByRole('link', { name: 'Zum Inhalt' })
        .click();
      await page.waitForFunction(
        () =>
          document.querySelector('#bell a')?.getAttribute('aria-label') ===
          'Benachrichtigungen, 1 ungelesen',
      );

      // 4. Unread filter: a row disappears once marked read.
      await page.getByRole('button', { name: 'Ungelesen', exact: true }).click();
      await page.locator('li').filter({ hasText: 'Antwort 1' }).waitFor();
      assert.equal(await page.locator('li').count(), 1);
      await page.getByRole('button', { name: 'Als gelesen markieren', exact: true }).click();
      await page.getByText('Du hast keine ungelesenen Benachrichtigungen.').waitFor();

      // 5. "Mark all" only covers what was loaded: a newer arrival stays unread.
      await page.getByRole('button', { name: 'Alle', exact: true }).click();
      rows.get(uuid(1)).readAt = null;
      rows.get(uuid(2)).readAt = null;
      await page.reload();
      await page.getByRole('status').filter({ hasText: '2 ungelesen' }).waitFor();
      add(4, null, new Date(Date.now() + 60_000).toISOString());
      await page.getByRole('button', { name: 'Alle als gelesen markieren' }).click();
      await page.getByRole('status').filter({ hasText: '1 ungelesen' }).waitFor();
      const readAll = requests.filter((r) => r.path === '/api/v1/notifications/read-all');
      assert.equal(readAll.length, 1);
      assert.match(JSON.parse(readAll[0].body).before, /^\d{4}-\d{2}-\d{2}T/u);
      assert.equal(rows.get(uuid(4)).readAt, null, 'newer arrival must stay unread');

      // Every API call is authenticated; nothing leaks into the URL.
      assert.ok(requests.every((r) => r.auth === 'Bearer token-owner'));
      assert.ok(requests.every((r) => !r.path.includes('token')));

      if (viewport.width === 375) {
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth > window.innerWidth,
        );
        assert.equal(overflow, false, 'no horizontal scrolling on mobile');
      }
      await page.close();
    }
    assert.deepEqual(errors, []);
    console.log('PHASE23_227_BROWSER: PASS (desktop + mobile)');
  } finally {
    await browser.close();
    await close(server);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
