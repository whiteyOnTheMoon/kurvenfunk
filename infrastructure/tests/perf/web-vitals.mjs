// Phase 27.262: Web Vitals of the BUILT web app (Next standalone output)
// against the API that query-budget.mjs started on the seeded perf database.
// Chromium emulates a mid-range phone on a slow 4G link (150 ms RTT,
// 1.6 Mbit/s down, 4x CPU slowdown) with an empty cache, like a first visit.
// Measures LCP, CLS, total blocking time (long tasks) and the JavaScript
// transferred for the first view. Called by query-budget.mjs with PERF_WEB=1.
import { spawn } from 'node:child_process';
import { cpSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

/** Budgets for a cold first view on the throttled phone profile. */
export const WEB_BUDGETS = {
  lcpMs: Number(process.env.WEB_BUDGET_LCP_MS ?? 2500),
  cls: Number(process.env.WEB_BUDGET_CLS ?? 0.1),
  tbtMs: Number(process.env.WEB_BUDGET_TBT_MS ?? 300),
  jsKb: Number(process.env.WEB_BUDGET_JS_KB ?? 260),
};
export const WEB_PORT = 38300;
const RUNS = 3;

function loadChromium(root) {
  const dir = process.env.PLAYWRIGHT_MODULE_DIR;
  const require = createRequire(dir ? join(dir, 'noop.js') : join(root, 'package.json'));
  return require('playwright').chromium;
}

const collector = () => {
  const vitals = { lcp: 0, lcpElement: '', cls: 0, tbt: 0 };
  window.__vitals = vitals;
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      vitals.lcp = e.startTime;
      vitals.lcpElement = e.element
        ? `${e.element.tagName.toLowerCase()} ${(e.element.textContent ?? '').trim().slice(0, 30)}`
        : '';
    }
  }).observe({ type: 'largest-contentful-paint', buffered: true });
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) if (!e.hadRecentInput) vitals.cls += e.value;
  }).observe({ type: 'layout-shift', buffered: true });
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) vitals.tbt += Math.max(0, e.duration - 50);
  }).observe({ type: 'longtask', buffered: true });
};

async function measure(browser, url) {
  const context = await browser.newContext({
    viewport: { width: 412, height: 915 },
    deviceScaleFactor: 2.6,
    isMobile: true,
    hasTouch: true,
    locale: 'de-AT',
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 150,
    downloadThroughput: (1.6 * 1024 * 1024) / 8,
    uploadThroughput: (750 * 1024) / 8,
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  let jsBytes = 0;
  const scripts = new Set();
  cdp.on('Network.loadingFinished', (e) => {
    if (scripts.has(e.requestId)) jsBytes += e.encodedDataLength;
  });
  cdp.on('Network.responseReceived', (e) => {
    if (e.type === 'Script') scripts.add(e.requestId);
  });
  await page.addInitScript(collector);
  const response = await page.goto(url, { waitUntil: 'load', timeout: 60_000 });
  // Let client fetches, hydration and late layout shifts settle.
  await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => {});
  await page.waitForTimeout(1500);
  const vitals = await page.evaluate(() => window.__vitals);
  await context.close();
  return { status: response?.status() ?? 0, ...vitals, jsKb: jsBytes / 1024 };
}

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

/**
 * Starts the standalone web server, measures the pages and returns the
 * result rows; `ok` is false for a page over any budget. `after` runs with
 * the same browser and server before both are stopped.
 */
export async function runWebVitals({ root, apiUrl, pages, after }) {
  const standalone = join(root, 'apps/web/.next/standalone/apps/web');
  if (!existsSync(join(standalone, 'server.js'))) throw new Error('WEB_STANDALONE_BUILD_MISSING');
  // Same layout as the web Dockerfile: static assets next to server.js.
  cpSync(join(root, 'apps/web/.next/static'), join(standalone, '.next/static'), {
    recursive: true,
  });
  cpSync(join(root, 'apps/web/public'), join(standalone, 'public'), { recursive: true });

  const web = spawn('node', ['server.js'], {
    cwd: standalone,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(WEB_PORT),
      HOSTNAME: '127.0.0.1',
      WEB_URL: `http://127.0.0.1:${WEB_PORT}`,
      API_URL: apiUrl,
      AUTH_URL: 'http://127.0.0.1:38999',
      // Production indexing policy, so robots.txt and the sitemap can be checked.
      SEO_INDEXING: 'true',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  web.stdout.on('data', (d) => (log += d));
  web.stderr.on('data', (d) => (log += d));
  const base = `http://127.0.0.1:${WEB_PORT}`;
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(base + '/')).status < 500) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }

  const browser = await loadChromium(root).launch();
  const results = [];
  try {
    for (const [name, path] of pages) {
      const runs = [];
      for (let i = 0; i < RUNS; i++) runs.push(await measure(browser, base + path));
      const row = {
        name,
        status: runs[0].status,
        lcpMs: Math.round(median(runs.map((r) => r.lcp))),
        cls: Number(median(runs.map((r) => r.cls)).toFixed(3)),
        tbtMs: Math.round(median(runs.map((r) => r.tbt))),
        jsKb: Math.round(median(runs.map((r) => r.jsKb))),
        lcpElement: runs[0].lcpElement,
      };
      row.ok =
        row.status < 400 &&
        row.lcpMs <= WEB_BUDGETS.lcpMs &&
        row.cls <= WEB_BUDGETS.cls &&
        row.tbtMs <= WEB_BUDGETS.tbtMs &&
        row.jsKb <= WEB_BUDGETS.jsKb;
      results.push(row);
    }
    // Further checks on the same server and browser (web-quality.mjs).
    if (after) await after({ browser, base });
  } finally {
    await browser.close();
    // Next ignores SIGTERM while connections linger; a stale server would
    // answer the next run on the same port.
    web.kill('SIGKILL');
  }
  if (results.some((r) => r.status >= 500)) console.log(log.slice(-3000));
  return results;
}
