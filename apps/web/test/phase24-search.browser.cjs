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

// Phase 24.233/234: grouped search page in real Chromium against an in-memory
// API double. No DEV access, no Meilisearch, no real accounts.
async function main() {
  const installed = process.env.PLAYWRIGHT_MODULE_DIR;
  if (!installed) throw new Error('PLAYWRIGHT_MODULE_DIR is required');
  const { chromium } = require(join(installed, 'playwright'));
  const { build } = require(join(installed, 'esbuild'));
  const root = resolve(__dirname, '..');

  const source = [
    "import React from 'react';",
    "import { createRoot } from 'react-dom/client';",
    "import { SearchPage } from './src/features/search/search-page';",
    'const q = new URL(window.location.href).searchParams.get("q") ?? "";',
    'createRoot(document.getElementById("root")).render(',
    '  <SearchPage apiUrl={window.location.origin} initialQuery={q} />);',
  ].join('\n');

  const built = await build({
    stdin: {
      contents: source,
      resolveDir: root,
      sourcefile: join(root, 'phase24-search-harness.tsx'),
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    outdir: '/tmp/phase24-search',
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
            namespace: 'phase24-stub',
          }));
          builder.onResolve({ filter: /^next\/link$/ }, () => ({
            path: 'link-stub',
            namespace: 'phase24-stub',
          }));
          builder.onLoad({ filter: /.*/, namespace: 'phase24-stub' }, (args) => ({
            contents:
              args.path === 'auth-stub'
                ? [
                    'const fan = new URL(window.location.href).searchParams.get("fan") === "1";',
                    'const state = { initialized: true, authenticated: fan, user: fan ? {',
                    "  fanPreference: 'CLUB', favoriteClubId: '00000000-0000-4000-8000-0000000000c1' } : undefined };",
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

  const requests = [];
  let unavailable = false;
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/bundle.js' || url.pathname === '/bundle.css') {
      res.setHeader(
        'Content-Type',
        url.pathname.endsWith('js') ? 'application/javascript' : 'text/css',
      );
      res.end(url.pathname.endsWith('js') ? js : css);
      return;
    }
    if (url.pathname === '/api/v1/search') {
      requests.push({
        query: Object.fromEntries(url.searchParams),
        auth: req.headers.authorization,
      });
      res.setHeader('Content-Type', 'application/json');
      if (unavailable) {
        res.writeHead(503);
        res.end(JSON.stringify({ error: { code: 'SEARCH_UNAVAILABLE' } }));
        return;
      }
      const q = url.searchParams.get('q');
      const hits = q.toLowerCase().startsWith('rap');
      res.end(
        JSON.stringify({
          data: {
            query: q,
            clubs: hits
              ? [{ id: 'c1', name: 'SK Rapid Wien', shortName: 'Rapid', url: '/vereine/rapid' }]
              : [],
            articles: hits
              ? [
                  {
                    id: 'a1',
                    title:
                      'Derbysieg mit einem sehr langen Titel, der auf schmalen Geräten umbrechen muss',
                    lead: 'Rapid gewinnt das Derby.',
                    publishedAt: 1796119200,
                    url: '/artikel/derbysieg',
                  },
                ]
              : [],
            threads: hits
              ? [
                  {
                    id: 't1',
                    title: 'Aufstellung gegen Austria',
                    forumName: 'Rapid-Forum',
                    clubName: 'SK Rapid Wien',
                    lastPostAt: null,
                    url: '/forum/verein/rapid/thema/aufstellung',
                  },
                ]
              : [],
          },
        }),
      );
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(
      '<!doctype html><html lang="de-AT"><head><meta name="viewport" ' +
        'content="width=device-width,initial-scale=1"><style>' +
        '*{box-sizing:border-box}body{margin:0;font-family:Arial,sans-serif}' +
        '#root{max-width:1050px;width:calc(100% - 24px);margin:auto}' +
        ':root{--kf-text:#222;--kf-text-muted:#555;--kf-border:#ccc;--kf-accent:#155fa0;' +
        '--kf-link:#155fa0;--kf-surface:#fff;--kf-space-1:4px;--kf-space-2:8px;' +
        '--kf-space-3:12px;--kf-space-4:16px;--kf-space-6:24px;--kf-radius-md:8px}</style>' +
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
      requests.length = 0;
      unavailable = false;
      const page = await browser.newPage({ viewport });
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(origin + '/');
      const box = page.getByRole('searchbox', { name: 'Suchbegriff' });
      await box.waitFor();

      // 1. One character: hint only, no request.
      await box.fill('r');
      await page.getByRole('status').filter({ hasText: 'mindestens 2 Zeichen' }).waitFor();
      await page.waitForTimeout(400);
      assert.equal(requests.length, 0);

      // 2. Typing is debounced into one request; results grouped by type.
      await box.pressSequentially('apid', { delay: 30 });
      await page.getByRole('status').filter({ hasText: '3 Treffer für „rapid“' }).waitFor();
      assert.equal(requests.length, 1, 'debounced to a single request');
      assert.deepEqual(requests[0].query, { q: 'rapid', limit: '5' });
      assert.equal(requests[0].auth, undefined, 'search is public, no token sent');
      for (const name of ['Vereine', 'Artikel', 'Forum']) {
        await page.getByRole('heading', { level: 2, name }).waitFor();
      }
      assert.equal(
        await page.getByRole('link', { name: 'Aufstellung gegen Austria' }).getAttribute('href'),
        '/forum/verein/rapid/thema/aufstellung',
      );
      assert.equal(new URL(page.url()).searchParams.get('q'), 'rapid', 'query kept in URL');

      // 3. No hits.
      await box.fill('xyz');
      await page.getByRole('status').filter({ hasText: 'Keine Treffer für „xyz“' }).waitFor();
      assert.equal(await page.getByRole('heading', { level: 2 }).count(), 0);

      // 4. Unavailable search is explained, not shown as empty.
      unavailable = true;
      await box.fill('rapid wien');
      await page.getByRole('status').filter({ hasText: 'vorübergehend nicht verfügbar' }).waitFor();
      unavailable = false;

      if (viewport.width === 375) {
        await box.fill('rapid');
        await page.getByRole('heading', { level: 2, name: 'Artikel' }).waitFor();
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth > window.innerWidth,
        );
        assert.equal(overflow, false, 'no horizontal scrolling on mobile');
      }
      await page.close();

      // 5. Shared link with ?q= searches immediately; a fan's club is sent (234).
      requests.length = 0;
      const fanPage = await browser.newPage({ viewport });
      fanPage.on('pageerror', (error) => errors.push(error.message));
      await fanPage.goto(origin + '/?q=rapid&fan=1');
      await fanPage.getByRole('status').filter({ hasText: '3 Treffer' }).waitFor();
      assert.equal(await fanPage.getByRole('searchbox').inputValue(), 'rapid');
      assert.deepEqual(requests[0].query, {
        q: 'rapid',
        limit: '5',
        club: '00000000-0000-4000-8000-0000000000c1',
      });
      await fanPage.close();
    }
    assert.deepEqual(errors, []);
    console.log('PHASE24_SEARCH_BROWSER: PASS (desktop + mobile)');
  } finally {
    await browser.close();
    await close(server);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
