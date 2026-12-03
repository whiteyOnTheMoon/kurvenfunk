import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  fetchPreferences,
  parsePreferences,
  savePreferences,
} from './notification-preferences-feed.ts';

const payload = {
  data: {
    items: [
      { type: 'COMMENT_REPLY', channel: 'IN_APP', locked: false },
      { type: 'RED_CARD', channel: 'IN_APP_EMAIL', locked: true },
      { type: 'FUTURE_TYPE', channel: 'IN_APP', locked: false },
    ],
  },
};

describe('23.229 notification preferences contract', () => {
  it('loads own preferences privately and hides unknown future types', async (t) => {
    let call;
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      call = { url, options };
      return { ok: true, json: async () => payload };
    });
    const items = await fetchPreferences('https://api.test/', 'tok');
    assert.equal(call.url, 'https://api.test/api/v1/notifications/preferences');
    assert.equal(call.options.headers.Authorization, 'Bearer tok');
    assert.equal(call.options.cache, 'no-store');
    assert.deepEqual(
      items.map((item) => item.type),
      ['COMMENT_REPLY', 'RED_CARD'],
    );
  });

  it('never submits locked moderation types', async (t) => {
    let sent;
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      sent = JSON.parse(options.body);
      assert.equal(options.method, 'PUT');
      return { ok: true, json: async () => payload };
    });
    await savePreferences('https://api.test', 'tok', [
      { type: 'COMMENT_REPLY', channel: 'OFF', locked: false },
      { type: 'RED_CARD', channel: 'IN_APP_EMAIL', locked: true },
    ]);
    assert.deepEqual(sent, { items: [{ type: 'COMMENT_REPLY', channel: 'OFF' }] });
  });

  it('rejects malformed responses and missing tokens', async (t) => {
    assert.throws(() => parsePreferences({ data: { items: [{ type: 'X', channel: 'EMAIL' }] } }));
    assert.throws(() => parsePreferences({ data: {} }));
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => ({ ok: true }));
    await assert.rejects(fetchPreferences('https://api.test', ''));
    assert.equal(fetchMock.mock.callCount(), 0);
  });
});
