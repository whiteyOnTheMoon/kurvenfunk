import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  appendInboxPage,
  applyReadState,
  markAllNotificationsRead,
  parseReadState,
  setNotificationRead,
  fetchInboxPage,
  fetchUnreadCount,
  parseInboxPage,
  parseUnreadCount,
  safeNotificationHref,
} from './notification-inbox-feed.ts';

const recipientMessage = {
  id: '11111111-1111-4111-8111-111111111111',
  type: 'COMMENT_REPLY',
  title: 'Neue Antwort',
  body: 'Jemand hat geantwortet.',
  url: '/artikel/spielbericht#diskussion',
  createdAt: '2026-11-13T20:00:00.000Z',
  readAt: null,
};
const page = {
  data: {
    items: [recipientMessage],
    pagination: { hasNextPage: false, nextCursor: null },
  },
};

describe('23.226 private in-app inbox contract', () => {
  it('requests only authenticated, private and uncached paginated inbox endpoints', async (t) => {
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      calls.push({ url, options });
      return {
        ok: true,
        json: async () => (String(url).includes('unread-count') ? { data: { count: 3 } } : page),
      };
    });
    const abort = new AbortController();
    const inbox = await fetchInboxPage(
      'https://api.example.test/',
      'secret-test-token',
      'unread',
      'opaque-cursor',
      abort.signal,
    );
    const count = await fetchUnreadCount(
      'https://api.example.test/',
      'secret-test-token',
      abort.signal,
    );
    assert.equal(inbox.items.length, 1);
    assert.equal(count, 3);
    assert.equal(calls.length, 2);
    const url = new URL(calls[0].url);
    assert.equal(url.pathname, '/api/v1/notifications');
    assert.equal(url.searchParams.get('cursor'), 'opaque-cursor');
    assert.equal(url.searchParams.get('filter'), 'unread');
    assert.equal(url.searchParams.get('limit'), '20');
    assert.equal(url.searchParams.has('userId'), false);
    assert.equal(url.toString().includes('secret-test-token'), false);
    for (const call of calls) {
      assert.equal(call.options.headers.Authorization, 'Bearer secret-test-token');
      assert.equal(call.options.cache, 'no-store');
      assert.equal(call.options.signal, abort.signal);
    }
    assert.equal(new URL(calls[1].url).pathname, '/api/v1/notifications/unread-count');
  });

  it('fails closed on missing token, network failures, malformed or oversized results', async (t) => {
    assert.throws(() => parseInboxPage({}), /NOTIFICATION_RESPONSE_INVALID/);
    assert.throws(
      () => parseInboxPage({ data: { items: [recipientMessage] } }),
      /NOTIFICATION_RESPONSE_INVALID/,
    );
    assert.throws(
      () =>
        parseInboxPage({
          data: {
            items: [{ ...recipientMessage, type: 'UNKNOWN' }],
            pagination: page.data.pagination,
          },
        }),
      /NOTIFICATION_RESPONSE_INVALID/,
    );
    assert.throws(
      () =>
        parseInboxPage({
          data: { items: [recipientMessage], pagination: { hasNextPage: true, nextCursor: null } },
        }),
      /NOTIFICATION_RESPONSE_INVALID/,
    );
    assert.throws(() => parseUnreadCount({ data: { count: -1 } }), /NOTIFICATION_COUNT_INVALID/);
    assert.throws(() => parseUnreadCount({ data: { count: '1' } }), /NOTIFICATION_COUNT_INVALID/);
    await assert.rejects(
      fetchInboxPage('https://api.example.test', '', 'all'),
      /NOTIFICATION_AUTH_REQUIRED/,
    );
    t.mock.method(globalThis, 'fetch', async () => ({ ok: false }));
    await assert.rejects(
      fetchInboxPage('https://api.example.test', 'token', 'all'),
      /NOTIFICATION_REQUEST_FAILED/,
    );
    await assert.rejects(
      fetchUnreadCount('https://api.example.test', 'token'),
      /NOTIFICATION_COUNT_FAILED/,
    );
  });

  it('never turns malicious, external, whitespace or backslash URLs into clickable links', () => {
    for (const href of [
      'https://attacker.example/',
      '//attacker.example/',
      'javascript:alert(1)',
      '/\\attacker.example',
      '/bad path',
      '/bad\npath',
      '/\u007f',
      '',
    ])
      assert.equal(safeNotificationHref(href), null);
    assert.equal(
      safeNotificationHref('/forum/verein/mein-verein/thema/spiel'),
      '/forum/verein/mein-verein/thema/spiel',
    );
    assert.equal(safeNotificationHref('/artikel/name#diskussion'), '/artikel/name#diskussion');
    assert.equal(
      parseInboxPage({
        data: {
          items: [{ ...recipientMessage, url: '//attacker.example' }],
          pagination: page.data.pagination,
        },
      }).items[0].url,
      null,
    );
  });

  it('merges keyset pages without duplicates and does not invent read receipts', () => {
    const other = {
      ...recipientMessage,
      id: '22222222-2222-4222-8222-222222222222',
      readAt: '2026-11-13T21:00:00.000Z',
    };
    assert.deepEqual(
      appendInboxPage([recipientMessage], [recipientMessage, other, other]).map((row) => row.id),
      [recipientMessage.id, other.id],
    );
    assert.equal(parseInboxPage(page).items[0].readAt, null);
    assert.equal(parseUnreadCount({ data: { count: 0 } }), 0);
  });
});

describe('23.227 read/unread contract', () => {
  const id = '11111111-1111-4111-8111-111111111111';

  it('uses PUT to mark read and DELETE to mark unread, authenticated and uncached', async (t) => {
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      calls.push({ url, options });
      return {
        ok: true,
        json: async () => ({
          data: { id, readAt: options.method === 'PUT' ? '2026-12-03T10:00:00.000Z' : null },
        }),
      };
    });
    assert.deepEqual(await setNotificationRead('https://api.test/', 'tok', id, true), {
      id,
      readAt: '2026-12-03T10:00:00.000Z',
    });
    await setNotificationRead('https://api.test', 'tok', id, false, { keepalive: true });
    assert.equal(calls[0].url, 'https://api.test/api/v1/notifications/' + id + '/read');
    assert.equal(calls[0].options.method, 'PUT');
    assert.equal(calls[1].options.method, 'DELETE');
    assert.equal(calls[1].options.keepalive, true);
    for (const call of calls) {
      assert.equal(call.options.headers.Authorization, 'Bearer tok');
      assert.equal(call.options.cache, 'no-store');
    }
  });

  it('refuses malformed IDs and missing tokens without any request', async (t) => {
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => ({ ok: true }));
    await assert.rejects(setNotificationRead('https://api.test', 'tok', '../admin', true));
    await assert.rejects(setNotificationRead('https://api.test', '', id, true));
    assert.equal(fetchMock.mock.callCount(), 0);
  });

  it('sends the list cutoff for "mark all" and validates the response', async (t) => {
    let sent;
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      sent = { url, options };
      return { ok: true, json: async () => ({ data: { updated: 2 } }) };
    });
    const before = new Date('2026-12-03T10:00:00.000Z');
    assert.equal(await markAllNotificationsRead('https://api.test', 'tok', before), 2);
    assert.equal(sent.url, 'https://api.test/api/v1/notifications/read-all');
    assert.equal(sent.options.method, 'POST');
    assert.deepEqual(JSON.parse(sent.options.body), { before: before.toISOString() });
  });

  it('rejects unexpected read-state payloads', () => {
    assert.throws(() => parseReadState({ data: { id: 'x', readAt: null } }));
    assert.throws(() => parseReadState({ data: { id, readAt: 'not-a-date' } }));
    assert.deepEqual(parseReadState({ data: { id, readAt: null } }), { id, readAt: null });
  });

  it('adjusts the unread count only on a real transition', () => {
    const items = [{ ...recipientMessage, id, readAt: null }];
    const read = applyReadState(items, 3, { id, readAt: '2026-12-03T10:00:00.000Z' });
    assert.equal(read.unreadCount, 2);
    assert.equal(read.items[0].readAt, '2026-12-03T10:00:00.000Z');
    const again = applyReadState(read.items, 2, { id, readAt: '2026-12-03T10:00:00.000Z' });
    assert.equal(again.unreadCount, 2);
    const unread = applyReadState(read.items, 0, { id, readAt: null });
    assert.equal(unread.unreadCount, 1);
  });
});
