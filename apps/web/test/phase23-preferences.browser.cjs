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

// Phase 23.229: per-type notification channels in real Chromium against an
// in-memory API double. No DEV access, no real accounts.
async function main() {
  const installed = process.env.PLAYWRIGHT_MODULE_DIR;
  if (!installed) throw new Error('PLAYWRIGHT_MODULE_DIR is required');
  const { chromium } = require(join(installed, 'playwright'));
  const { build } = require(join(installed, 'esbuild'));
  const root = resolve(__dirname, '..');

  const built = await build({
    stdin: {
      contents: [
        "import React from 'react';",
        "import { createRoot } from 'react-dom/client';",
        "import { NotificationPreferences } from './src/features/notifications/notification-preferences';",
        'createRoot(document.getElementById("root")).render(',
        '  <NotificationPreferences apiUrl={window.location.origin} />);',
      ].join('\n'),
      resolveDir: root,
      sourcefile: join(root, 'phase23-preferences-harness.tsx'),
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    outdir: '/tmp/phase23-preferences',
    platform: 'browser',
    format: 'iife',
    jsx: 'automatic',
    loader: { '.module.css': 'local-css', '.css': 'css' },
    define: { 'process.env.NODE_ENV': '"development"' },
    plugins: [
      {
        name: 'isolated-auth',
        setup(builder) {
          builder.onResolve({ filter: /auth\/auth-provider$/ }, () => ({
            path: 'auth-stub',
            namespace: 'phase23-stub',
          }));
          builder.onLoad({ filter: /.*/, namespace: 'phase23-stub' }, () => ({
            contents: "export function useAuth() { return { token: 'token-owner' }; }",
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

  const locked = ['YELLOW_CARD', 'BLUE_CARD', 'RED_CARD', 'LIMITED', 'BAN'];
  const order = [
    'COMMENT_REPLY',
    'THREAD_REPLY',
    'YELLOW_CARD',
    'BLUE_CARD',
    'RED_CARD',
    'LIMITED',
    'BAN',
    'APPEAL',
    'SYSTEM',
  ];
  let stored = {};
  let failNextSave = false;
  const saves = [];
  const list = () => ({
    data: {
      items: order.map((type) =>
        locked.includes(type)
          ? { type, channel: 'IN_APP_EMAIL', locked: true }
          : { type, channel: stored[type] ?? 'IN_APP', locked: false },
      ),
    },
  });

  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://127.0.0.1').pathname;
    if (path === '/bundle.js' || path === '/bundle.css') {
      res.setHeader('Content-Type', path.endsWith('js') ? 'application/javascript' : 'text/css');
      res.end(path.endsWith('js') ? js : css);
      return;
    }
    if (path === '/api/v1/notifications/preferences') {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        const send = (code, payload) => {
          res.writeHead(code, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(payload));
        };
        if (req.headers.authorization !== 'Bearer token-owner') return send(401, {});
        if (req.method === 'GET') return send(200, list());
        if (req.method === 'PUT') {
          const parsed = JSON.parse(body);
          saves.push(parsed);
          if (failNextSave) {
            failNextSave = false;
            return send(500, {});
          }
          for (const item of parsed.items) stored[item.type] = item.channel;
          return send(200, list());
        }
        return send(405, {});
      });
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(
      '<!doctype html><html lang="de-AT"><head><meta name="viewport" ' +
        'content="width=device-width,initial-scale=1"><style>' +
        '*{box-sizing:border-box}body{margin:0;font-family:Arial,sans-serif}' +
        '#root{max-width:720px;width:calc(100% - 24px);margin:auto}' +
        ':root{--kf-text:#222;--kf-text-muted:#555;--kf-border:#ccc;--kf-accent:#155fa0;' +
        '--kf-space-1:4px;--kf-space-2:8px;--kf-space-3:12px;--kf-space-4:16px;' +
        '--kf-radius-md:8px}</style>' +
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
      stored = {};
      saves.length = 0;
      const page = await browser.newPage({ viewport });
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(origin + '/');

      const replies = page.getByLabel('Antworten auf meine Kommentare');
      await replies.waitFor();
      assert.equal(await replies.inputValue(), 'IN_APP');
      // Locked types are shown, never as editable controls.
      await page.getByText('Rote Karte').waitFor();
      assert.equal(await page.locator('select').count(), 4);
      const save = page.getByRole('button', { name: 'Einstellungen speichern' });
      assert.equal(await save.isDisabled(), true, 'nothing to save before a change');

      await replies.selectOption('OFF');
      await page
        .getByLabel('Neue Beiträge in abonnierten Diskussionen')
        .selectOption('IN_APP_EMAIL');
      await save.click();
      await page.getByRole('status').filter({ hasText: 'gespeichert' }).waitFor();
      assert.deepEqual(saves.at(-1), {
        items: [
          { type: 'COMMENT_REPLY', channel: 'OFF' },
          { type: 'THREAD_REPLY', channel: 'IN_APP_EMAIL' },
          { type: 'APPEAL', channel: 'IN_APP' },
          { type: 'SYSTEM', channel: 'IN_APP' },
        ],
      });
      assert.equal(await save.isDisabled(), true, 'saved state is clean');

      // Reload shows the persisted choice.
      await page.reload();
      await page.getByLabel('Antworten auf meine Kommentare').waitFor();
      assert.equal(await page.getByLabel('Antworten auf meine Kommentare').inputValue(), 'OFF');

      // A failed save reports an error and keeps the draft for a retry.
      failNextSave = true;
      await page.getByLabel('Status meiner Einsprüche').selectOption('OFF');
      await page.getByRole('button', { name: 'Einstellungen speichern' }).click();
      await page.getByRole('alert').filter({ hasText: 'nicht gespeichert' }).waitFor();
      assert.equal(await page.getByLabel('Status meiner Einsprüche').inputValue(), 'OFF');
      assert.equal(stored.APPEAL, 'IN_APP', 'failed save must not change the server state');

      if (viewport.width === 375) {
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth > window.innerWidth,
        );
        assert.equal(overflow, false, 'no horizontal scrolling on mobile');
      }
      await page.close();
    }
    assert.deepEqual(errors, []);
    console.log('PHASE23_229_BROWSER: PASS (desktop + mobile)');
  } finally {
    await browser.close();
    await close(server);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
