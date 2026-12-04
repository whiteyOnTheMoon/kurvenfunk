/* eslint-disable @typescript-eslint/no-require-imports -- Node-only CommonJS test runner */
// Phase 28.265: e-mail registration, verification mail and password reset
// against a REAL Keycloak (production version) with Mailpit as SMTP sink.
// Only disposable containers: the realm is the isolated browser test realm,
// switched to the production account settings by the admin API.
const assert = require('node:assert/strict');
const { createHash, randomBytes } = require('node:crypto');
const { createServer } = require('node:http');
const { join } = require('node:path');

const realm = 'kurvenfunk';
const clientId = 'kurvenfunk-web';
const redirectUri = 'http://127.0.0.1:3000/callback';

function env(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Isolated browser test setup missing: ${name}`);
  return value;
}

async function adminToken(keycloak) {
  const response = await fetch(`${keycloak}/realms/master/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'password',
      client_id: 'admin-cli',
      username: env('KEYCLOAK_TEST_ADMIN'),
      password: env('KEYCLOAK_TEST_ADMIN_PASSWORD'),
    }),
  });
  assert.equal(response.status, 200, 'admin token');
  return (await response.json()).access_token;
}

async function admin(keycloak, token, path, init = {}) {
  const response = await fetch(`${keycloak}/admin/realms/${realm}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
  });
  if (!response.ok) throw new Error(`admin ${path}: HTTP ${response.status}`);
  return response.status === 204 ? null : response.json();
}

function authUrl(keycloak, endpoint) {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid',
    state: randomBytes(8).toString('hex'),
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });
  return `${keycloak}/realms/${realm}/protocol/openid-connect/${endpoint}?${params}`;
}

/** Waits for the newest mail to `to` whose subject matches and returns its link. */
async function mailLink(mailpit, to, subject, since) {
  for (let attempt = 0; attempt < 60; attempt++) {
    const search = await fetch(
      `${mailpit}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`,
    ).then((r) => r.json());
    const message = (search.messages ?? []).find(
      (item) => subject.test(item.Subject) && new Date(item.Created).getTime() >= since,
    );
    if (message) {
      const full = await fetch(`${mailpit}/api/v1/message/${message.ID}`).then((r) => r.json());
      const link = /https?:\/\/\S+action-token\S+/.exec(full.Text ?? '')?.[0];
      assert.ok(link, `action link in "${message.Subject}"`);
      return link.replace(/[>)\].,]+$/, '');
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`No mail matching ${subject} for ${to}`);
}

async function expectCallback(page) {
  await page.waitForURL((url) => url.href.startsWith(redirectUri), { timeout: 30000 });
  const url = new URL(page.url());
  assert.ok(url.searchParams.get('code'), 'authorization code after the flow');
  assert.equal(url.searchParams.get('error'), null);
}

async function fillIfPresent(page, selector, value) {
  if ((await page.locator(selector).count()) > 0) await page.locator(selector).fill(value);
}

async function main() {
  const keycloak = env('KEYCLOAK_TEST_URL');
  const mailpit = env('MAILPIT_TEST_URL');
  const { chromium } = require(join(env('PLAYWRIGHT_MODULE_DIR'), 'playwright'));

  // Same account settings as infrastructure/scripts/keycloak/configure-email-registration.sh.
  const token = await adminToken(keycloak);
  await admin(keycloak, token, '', {
    method: 'PUT',
    body: JSON.stringify({
      registrationAllowed: true,
      registrationEmailAsUsername: true,
      verifyEmail: true,
      resetPasswordAllowed: true,
      loginWithEmailAllowed: true,
      duplicateEmailsAllowed: false,
      smtpServer: {
        host: env('MAILPIT_SMTP_HOST'),
        port: '1025',
        from: 'noreply@example.invalid',
        fromDisplayName: 'Kurvenfunk Test',
      },
    }),
  });

  const callback = createServer((_req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end('<!doctype html><title>callback</title><p>ok</p>');
  });
  await new Promise((resolve) => callback.listen(3000, '127.0.0.1', resolve));

  const id = randomBytes(4).toString('hex');
  const email = `register-${id}@example.invalid`;
  const username = `register${id}`;
  const firstPassword = `Erstes-Passwort-${id}!`;
  const secondPassword = `Zweites-Passwort-${id}!`;
  let browser;
  try {
    browser = await chromium.launch({ headless: true });

    // 1. Register with e-mail: Keycloak demands verification first.
    let context = await browser.newContext();
    let page = await context.newPage();
    const registeredAt = Date.now() - 1000;
    await page.goto(authUrl(keycloak, 'registrations'));
    await fillIfPresent(page, '#firstName', 'Test');
    await fillIfPresent(page, '#lastName', 'Fan');
    await page.locator('#email').fill(email);
    await fillIfPresent(page, '#username', username);
    await page.locator('#password').fill(firstPassword);
    await page.locator('#password-confirm').fill(firstPassword);
    await page.locator('[type=submit]').click();
    await page.waitForLoadState('domcontentloaded');
    assert.ok(!page.url().startsWith(redirectUri), 'no login before verification');
    const [created] = await admin(
      keycloak,
      token,
      `/users?email=${encodeURIComponent(email)}&exact=true`,
    );
    assert.ok(created, 'user created by registration');
    assert.equal(created.emailVerified, false);
    assert.ok(created.requiredActions.includes('VERIFY_EMAIL'));

    // 2. Verification mail → link → logged in with a code.
    const verifyLink = await mailLink(mailpit, email, /verif/i, registeredAt);
    await page.goto(verifyLink);
    // Keycloak may ask to confirm the address before continuing.
    const proceed = page.locator('a:has-text("Click here to proceed"), a:has-text("proceed")');
    if (await proceed.count()) await proceed.first().click();
    await expectCallback(page);
    const [verified] = await admin(
      keycloak,
      token,
      `/users?email=${encodeURIComponent(email)}&exact=true`,
    );
    assert.equal(verified.emailVerified, true, 'e-mail verified');
    await context.close();

    // 3. Password reset by e-mail.
    context = await browser.newContext();
    page = await context.newPage();
    const resetAt = Date.now() - 1000;
    await page.goto(authUrl(keycloak, 'auth'));
    await page.locator('a[href*="reset-credentials"]').click();
    await page.locator('#username').fill(email);
    await page.locator('[type=submit]').click();
    await page.waitForLoadState('domcontentloaded');
    const resetLink = await mailLink(mailpit, email, /reset|password/i, resetAt);
    await page.goto(resetLink);
    await page.locator('#password-new').fill(secondPassword);
    await page.locator('#password-confirm').fill(secondPassword);
    await page.locator('[type=submit]').click();
    await expectCallback(page);
    await context.close();

    // 4. The old password no longer works, the new one does.
    context = await browser.newContext();
    page = await context.newPage();
    await page.goto(authUrl(keycloak, 'auth'));
    await page.locator('#username').fill(email);
    await page.locator('#password').fill(firstPassword);
    await page.locator('#kc-login').click();
    await page.waitForLoadState('domcontentloaded');
    assert.ok(!page.url().startsWith(redirectUri), 'old password rejected');
    await page.locator('#password').fill(secondPassword);
    await page.locator('#kc-login').click();
    await expectCallback(page);
    await context.close();

    console.log('Real Keycloak registration, verification mail and password reset: PASS');
  } finally {
    await browser?.close();
    await new Promise((resolve) => callback.close(resolve));
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
