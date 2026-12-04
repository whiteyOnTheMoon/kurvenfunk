import assert from 'node:assert/strict';
import test from 'node:test';

import {
  absoluteUrl,
  breadcrumbJsonLd,
  buildSitemap,
  indexingEnabled,
  newsArticleJsonLd,
  pageMetadata,
  serializeJsonLd,
  sportsEventJsonLd,
} from './seo.ts';

const BASE = 'https://kurvenfunk.example/';

test('absolute URLs never double or drop slashes', () => {
  assert.equal(absoluteUrl(BASE, '/'), 'https://kurvenfunk.example/');
  assert.equal(absoluteUrl(BASE, 'news'), 'https://kurvenfunk.example/news');
  assert.equal(absoluteUrl('https://a.example', '/x'), 'https://a.example/x');
});

test('indexing is opt-in', () => {
  assert.equal(indexingEnabled(undefined), false);
  assert.equal(indexingEnabled('false'), false);
  assert.equal(indexingEnabled('1'), false);
  assert.equal(indexingEnabled('true'), true);
});

test('page metadata carries canonical, OpenGraph and Twitter card', () => {
  const metadata = pageMetadata(BASE, { title: 'News', description: 'd', path: '/news' });
  assert.equal(metadata.title, 'News');
  assert.equal(metadata.alternates.canonical, 'https://kurvenfunk.example/news');
  assert.equal(metadata.openGraph.url, 'https://kurvenfunk.example/news');
  assert.equal(metadata.openGraph.title, 'News | Kurvenfunk');
  assert.equal(metadata.openGraph.locale, 'de_AT');
  assert.equal(metadata.twitter.card, 'summary');
  assert.equal(metadata.robots, undefined);
  assert.deepEqual(pageMetadata(BASE, { path: '/x', noindex: true }).robots, {
    index: false,
    follow: true,
  });
});

test('JSON-LD cannot break out of its script tag', () => {
  const json = serializeJsonLd({ headline: '</script><script>alert(1)</script> & co' });
  assert.ok(!json.includes('<'));
  assert.ok(!json.includes('>'));
  assert.deepEqual(JSON.parse(json), { headline: '</script><script>alert(1)</script> & co' });
});

test('NewsArticle has the fields Google requires', () => {
  const node = newsArticleJsonLd(BASE, {
    url: 'https://kurvenfunk.example/artikel/a',
    headline: 'x'.repeat(130),
    datePublished: '2026-12-01T10:00:00.000Z',
    imageUrl: 'https://img.example/a.jpg',
  });
  assert.equal(node['@type'], 'NewsArticle');
  assert.equal(node.headline.length, 110);
  assert.equal(node.dateModified, '2026-12-01T10:00:00.000Z');
  assert.deepEqual(node.author, { '@id': 'https://kurvenfunk.example/#organization' });
  assert.deepEqual(node.image, ['https://img.example/a.jpg']);
});

test('SportsEvent maps match status', () => {
  const event = (status) =>
    sportsEventJsonLd({
      url: 'u',
      kickoff: '2026-12-01T17:00:00.000Z',
      status,
      competitionName: 'Bundesliga',
      home: { name: 'A', url: 'ua' },
      away: { name: 'B', url: 'ub' },
    });
  assert.equal(event('SCHEDULED').eventStatus, 'https://schema.org/EventScheduled');
  assert.equal(event('POSTPONED').eventStatus, 'https://schema.org/EventPostponed');
  assert.equal(event('CANCELLED').eventStatus, 'https://schema.org/EventCancelled');
  assert.equal(event('LIVE').name, 'A – B');
});

test('breadcrumbs are numbered from 1 with absolute URLs', () => {
  const node = breadcrumbJsonLd(BASE, [
    { name: 'Start', path: '/' },
    { name: 'News', path: '/news' },
  ]);
  assert.deepEqual(
    node.itemListElement.map((item) => [item.position, item.item]),
    [
      [1, 'https://kurvenfunk.example/'],
      [2, 'https://kurvenfunk.example/news'],
    ],
  );
});

test('sitemap pages through articles and tolerates failing sources', async () => {
  const pages = {
    undefined: {
      items: [{ slug: 'a', publishedAt: '2026-12-01T00:00:00.000Z' }],
      pagination: { nextCursor: 'c1', hasNextPage: true },
    },
    c1: {
      items: [
        { slug: 'a', publishedAt: '2026-12-01T00:00:00.000Z' },
        { slug: 'b c', publishedAt: '2026-11-30T00:00:00.000Z' },
      ],
      pagination: { nextCursor: null, hasNextPage: false },
    },
  };
  const entries = await buildSitemap(BASE, {
    articles: async (cursor) => pages[String(cursor)],
    clubs: async () => [{ slug: 'rapid' }],
    schedule: async () => undefined,
    forumCategories: async () => [{ slug: 'allgemein' }],
  });
  const urls = entries.map((entry) => entry.url);
  assert.ok(urls.includes('https://kurvenfunk.example/'));
  assert.ok(urls.includes('https://kurvenfunk.example/vereine/rapid'));
  assert.ok(urls.includes('https://kurvenfunk.example/forum/verein/rapid'));
  assert.ok(urls.includes('https://kurvenfunk.example/forum/kategorie/allgemein'));
  assert.ok(urls.includes('https://kurvenfunk.example/artikel/b%20c'));
  assert.equal(urls.filter((url) => url.endsWith('/artikel/a')).length, 1);
  assert.equal(new Set(urls).size, urls.length);
  assert.ok(!urls.some((url) => url.includes('/admin') || url.includes('/suche')));
});

test('robots header blocks private paths and non-production environments', async () => {
  const { robotsHeaderFor } = await import('./seo.ts');
  assert.equal(robotsHeaderFor('/news', false), 'noindex, nofollow');
  assert.equal(robotsHeaderFor('/news', true), null);
  assert.equal(robotsHeaderFor('/', true), null);
  assert.equal(robotsHeaderFor('/admin', true), 'noindex, nofollow');
  assert.equal(robotsHeaderFor('/admin/artikel/1', true), 'noindex, nofollow');
  assert.equal(robotsHeaderFor('/suche', true), 'noindex, nofollow');
  assert.equal(robotsHeaderFor('/profile-news', true), null);
  assert.equal(robotsHeaderFor('/administration', true), null);
});
