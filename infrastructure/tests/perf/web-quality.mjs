// Phase 30 (279–287): accessibility and SEO checks of the BUILT web app,
// run on the same standalone server and seeded data as web-vitals.mjs.
//
// - axe-core (WCAG 2.0/2.1 A + AA) on desktop/light and mobile/dark:
//   serious/critical violations fail.
// - Keyboard: the first Tab stop is a visible skip link that moves focus to <main>.
// - Landmarks: exactly one <main>, one <h1>, <html lang>.
// - SEO: robots.txt, sitemap.xml, absolute canonical, OpenGraph, valid JSON-LD,
//   X-Robots-Tag on private pages.
import { createRequire } from 'node:module';
import { join } from 'node:path';

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const BLOCKING_IMPACT = new Set(['serious', 'critical']);

function axeSourcePath() {
  const dir = process.env.PLAYWRIGHT_MODULE_DIR;
  if (!dir) throw new Error('PLAYWRIGHT_MODULE_DIR is required');
  return createRequire(join(dir, 'noop.js')).resolve('axe-core/axe.min.js');
}

/**
 * @param {{ browser: import('playwright').Browser, base: string,
 *   pages: Array<{ name: string, path: string, jsonLd?: string[], canonical?: boolean,
 *     keyboard?: boolean }> }} options
 * `keyboard: false` skips the skip-link check on pages that autofocus a field.
 */
export async function runWebQuality({ browser, base, pages }) {
  const axePath = axeSourcePath();
  const failures = [];
  const rows = [];

  for (const spec of pages) {
    for (const viewport of [
      { label: 'desktop', width: 1280, height: 900 },
      // Mobile runs in dark mode, so both colour schemes are checked.
      { label: 'mobil dunkel', width: 390, height: 844, colorScheme: 'dark' },
    ]) {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        colorScheme: viewport.colorScheme ?? 'light',
        locale: 'de-AT',
      });
      const page = await context.newPage();
      const response = await page.goto(base + spec.path, { waitUntil: 'networkidle' });
      const label = `${spec.name} (${viewport.label})`;
      if (!response || response.status() >= 400) {
        failures.push(`${label}: HTTP ${response?.status()}`);
        await context.close();
        continue;
      }

      await page.addScriptTag({ path: axePath });
      const axe = await page.evaluate(
        async (tags) =>
          // eslint-disable-next-line no-undef
          (
            await window.axe.run(document, { runOnly: { type: 'tag', values: tags } })
          ).violations.map((v) => ({
            id: v.id,
            impact: v.impact,
            help: v.help,
            nodes: v.nodes.slice(0, 3).map((n) => n.target.join(' ')),
            count: v.nodes.length,
          })),
        AXE_TAGS,
      );
      const blocking = axe.filter((v) => BLOCKING_IMPACT.has(v.impact));
      for (const v of blocking) {
        failures.push(
          `${label}: axe ${v.id} (${v.impact}, ${v.count}×) ${v.help} → ${v.nodes.join(' | ')}`,
        );
      }

      const structure = await page.evaluate(() => ({
        lang: document.documentElement.lang,
        mains: document.querySelectorAll('main').length,
        h1: document.querySelectorAll('h1').length,
        canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? null,
        ogTitle:
          document.querySelector('meta[property="og:title"]')?.getAttribute('content') ?? null,
        ogUrl: document.querySelector('meta[property="og:url"]')?.getAttribute('content') ?? null,
        title: document.title,
        jsonLd: [...document.querySelectorAll('script[type="application/ld+json"]')].map(
          (s) => s.textContent ?? '',
        ),
      }));
      if (!structure.lang.startsWith('de'))
        failures.push(`${label}: html lang "${structure.lang}"`);
      if (structure.mains !== 1) failures.push(`${label}: ${structure.mains} <main> elements`);
      if (structure.h1 !== 1) failures.push(`${label}: ${structure.h1} <h1> elements`);
      if (!structure.title) failures.push(`${label}: empty <title>`);

      if (viewport.label === 'desktop') {
        if (spec.canonical !== false) {
          if (!structure.canonical?.startsWith(base)) {
            failures.push(`${label}: canonical "${structure.canonical}"`);
          }
          if (!structure.ogTitle || !structure.ogUrl) failures.push(`${label}: OpenGraph missing`);
        }
        const types = [];
        for (const raw of structure.jsonLd) {
          try {
            const parsed = JSON.parse(raw);
            for (const node of Array.isArray(parsed) ? parsed : [parsed]) {
              if (node['@context'] !== 'https://schema.org') {
                failures.push(`${label}: JSON-LD without schema.org context`);
              }
              types.push(node['@type']);
            }
          } catch {
            failures.push(`${label}: JSON-LD is not valid JSON`);
          }
        }
        for (const expected of ['Organization', 'WebSite', ...(spec.jsonLd ?? [])]) {
          if (!types.includes(expected)) failures.push(`${label}: JSON-LD ${expected} missing`);
        }

        // Keyboard: first Tab reaches the skip link, Enter moves focus into <main>.
        if (spec.keyboard !== false) await page.keyboard.press('Tab');
        const skip = await page.evaluate(() => {
          const el = document.activeElement;
          const rect = el?.getBoundingClientRect();
          return {
            text: el?.textContent?.trim() ?? '',
            href: el?.getAttribute('href') ?? '',
            visible: Boolean(rect && rect.bottom > 0 && rect.width > 0 && rect.height > 0),
          };
        });
        if (spec.keyboard === false) {
          // Autofocused field: nothing to check.
        } else if (skip.href !== '#main-content' || !skip.visible) {
          failures.push(
            `${label}: first Tab stop is not a visible skip link (${JSON.stringify(skip)})`,
          );
        } else {
          await page.keyboard.press('Enter');
          const focusedMain = await page.evaluate(
            () => document.activeElement?.id === 'main-content',
          );
          if (!focusedMain) failures.push(`${label}: skip link does not focus <main>`);
        }
        types.sort();
        rows.push({
          page: spec.name,
          axe: axe.length === 0 ? 'ok' : axe.map((v) => `${v.id}:${v.impact}`).join(', '),
          jsonLd: types.join(', '),
          canonical: structure.canonical?.replace(base, '') ?? '–',
        });
      } else if (axe.length > 0) {
        rows.push({ page: label, axe: axe.map((v) => `${v.id}:${v.impact}`).join(', ') });
      }
      await context.close();
    }
  }

  // Crawler view (283/284): robots.txt, sitemap, private pages.
  const robots = await (await fetch(`${base}/robots.txt`)).text();
  if (!/Sitemap: .*\/sitemap\.xml/.test(robots)) failures.push('robots.txt: no Sitemap line');
  if (!/Disallow: \/admin/.test(robots)) failures.push('robots.txt: /admin not disallowed');
  const sitemapResponse = await fetch(`${base}/sitemap.xml`);
  const sitemap = await sitemapResponse.text();
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  if (sitemapResponse.status !== 200 || locs.length === 0) failures.push('sitemap.xml: empty');
  for (const required of ['/news', '/tabelle', '/artikel/', '/vereine/', '/spiele/']) {
    if (!locs.some((loc) => loc.includes(required))) failures.push(`sitemap.xml: no ${required}`);
  }
  if (locs.some((loc) => /\/(admin|profil|suche|einstellungen)/.test(loc))) {
    failures.push('sitemap.xml: lists a private page');
  }
  // Every sampled sitemap URL must resolve (no dead links for crawlers).
  for (const loc of locs.filter((_, i) => i % Math.max(1, Math.floor(locs.length / 15)) === 0)) {
    const status = (await fetch(loc.replace(/^https?:\/\/[^/]+/, base), { redirect: 'manual' }))
      .status;
    if (status !== 200) failures.push(`sitemap.xml: ${loc} answers ${status}`);
  }
  for (const path of ['/admin', '/profil', '/suche']) {
    const header = (await fetch(base + path, { redirect: 'manual' })).headers.get('x-robots-tag');
    if (!header?.includes('noindex')) failures.push(`${path}: X-Robots-Tag "${header}"`);
  }
  const publicHeader = (await fetch(`${base}/news`)).headers.get('x-robots-tag');
  if (publicHeader) failures.push(`/news: unexpected X-Robots-Tag "${publicHeader}"`);

  rows.push({ page: 'sitemap.xml', axe: '', jsonLd: '', canonical: `${locs.length} URLs` });
  return { rows, failures };
}
