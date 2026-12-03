import assert from 'node:assert/strict';
import test from 'node:test';

import { buildSecurityHeaders, contentSecurityPolicy } from './security-headers.ts';

const production = {
  webUrl: 'https://kurvenfunk.at',
  apiUrl: 'https://api.kurvenfunk.at/',
  authUrl: 'https://auth.kurvenfunk.at/realms/ignored-path',
};

function headerMap(options) {
  const headers = buildSecurityHeaders(options);
  const names = headers.map(({ key }) => key.toLowerCase());
  assert.equal(new Set(names).size, names.length, 'header names are unique');
  return new Map(headers.map(({ key, value }) => [key, value]));
}

function directives(policy) {
  return new Map(
    policy.split('; ').map((part) => {
      const [name, ...values] = part.split(' ');
      return [name, values];
    }),
  );
}

test('provides unique baseline browser security headers', () => {
  const values = headerMap(production);
  assert.equal(values.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(values.get('X-Frame-Options'), 'DENY');
  assert.equal(values.get('Referrer-Policy'), 'strict-origin-when-cross-origin');
  assert.equal(values.get('Permissions-Policy'), 'camera=(), microphone=(), geolocation=()');
});

test('enforces a CSP that limits scripts and network exfiltration to known origins', () => {
  const csp = directives(headerMap(production).get('Content-Security-Policy'));
  assert.deepEqual(csp.get('default-src'), ["'self'"]);
  assert.deepEqual(csp.get('script-src'), ["'self'", "'unsafe-inline'"]);
  assert.deepEqual(csp.get('connect-src'), [
    "'self'",
    'https://api.kurvenfunk.at',
    'https://auth.kurvenfunk.at',
  ]);
  assert.deepEqual(csp.get('frame-ancestors'), ["'none'"]);
  assert.deepEqual(csp.get('object-src'), ["'none'"]);
  assert.deepEqual(csp.get('base-uri'), ["'self'"]);
  assert.deepEqual(csp.get('form-action'), ["'self'", 'https://auth.kurvenfunk.at']);
  assert.deepEqual(csp.get('frame-src'), ['https://auth.kurvenfunk.at']);
  assert.ok(csp.get('img-src').includes('https:'), 'external HTTPS images stay allowed');
});

test('never allows eval or arbitrary hosts in production', () => {
  const policy = contentSecurityPolicy(production);
  assert.doesNotMatch(policy, /unsafe-eval/u);
  assert.doesNotMatch(policy, /(script|connect|default)-src[^;]*(\*|https:(?!\/\/))/u);
});

test('development adds only what Next.js dev mode needs and no HSTS', () => {
  const dev = { ...production, webUrl: 'http://localhost:3000', development: true };
  const values = headerMap(dev);
  const csp = directives(values.get('Content-Security-Policy'));
  assert.ok(csp.get('script-src').includes("'unsafe-eval'"));
  assert.ok(csp.get('connect-src').includes('ws:'));
  assert.equal(values.has('Strict-Transport-Security'), false);
});

test('sends HSTS only over HTTPS', () => {
  assert.equal(headerMap(production).get('Strict-Transport-Security'), 'max-age=31536000');
  const plainHttp = { ...production, webUrl: 'http://web.internal' };
  assert.equal(headerMap(plainHttp).has('Strict-Transport-Security'), false);
});
