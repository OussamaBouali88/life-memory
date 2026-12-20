import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import jwt from 'jsonwebtoken';

const dir = await mkdtemp(join(tmpdir(), 'lm-auth-session-'));
process.env.NODE_ENV = 'test';
process.env.STORE_FILE = join(dir, 'db.json');
process.env.JWT_SECRET = 'test-secret-for-lm-224-abcdef';

const { db } = await import('../src/db/store.js');
const { default: app } = await import('../src/app.js');

const server = app.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;
const jsonHeaders = { 'Content-Type': 'application/json' };
const SECRET = process.env.JWT_SECRET;
const COOKIE_NAME = 'lm_refresh_token';

function request(path, { method = 'GET', body, token, cookie } = {}) {
  const headers = { ...jsonHeaders };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (cookie) headers.Cookie = `${COOKIE_NAME}=${cookie}`;
  return fetch(`${base}${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

function setCookies(response) {
  if (typeof response.headers.getSetCookie === 'function') {
    return response.headers.getSetCookie();
  }
  const single = response.headers.get('set-cookie');
  return single ? [single] : [];
}

function refreshCookie(response) {
  const header = setCookies(response).find((item) => item.startsWith(`${COOKIE_NAME}=`));
  if (!header) return null;
  return header.slice(COOKIE_NAME.length + 1).split(';')[0];
}

async function createAccount() {
  const email = `session-${randomUUID()}@example.com`;
  const response = await request('/auth/register', {
    method: 'POST',
    body: { email, password: 'StrongPass123', displayName: 'Session Tester' },
  });
  assert.equal(response.status, 201);
  const body = await response.json();
  return { email, password: 'StrongPass123', user: body.user, cookie: refreshCookie(response) };
}

async function login(email, password = 'StrongPass123') {
  return request('/auth/login', { method: 'POST', body: { email, password } });
}

test('HTTP: login rejects invalid credentials without issuing tokens', async () => {
  const account = await createAccount();

  for (const credentials of [
    { email: account.email, password: 'WrongPassword123' },
    { email: `missing-${randomUUID()}@example.com`, password: 'StrongPass123' },
  ]) {
    const response = await login(credentials.email, credentials.password);
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: 'Invalid email or password' });
    assert.equal(refreshCookie(response), null);
    assert.equal(response.headers.get('set-cookie'), null);
  }
});

test('HTTP: login sets an httpOnly refresh cookie and only returns the access token', async () => {
  const account = await createAccount();
  const response = await login(account.email);
  assert.equal(response.status, 200);

  const cookieHeader = setCookies(response).find((item) => item.startsWith(`${COOKIE_NAME}=`));
  assert.ok(cookieHeader, 'login must set the refresh cookie');
  assert.match(cookieHeader, /HttpOnly/i);
  assert.match(cookieHeader, /SameSite=Lax/i);
  assert.match(cookieHeader, /Path=\/api\/auth/i);
  assert.match(cookieHeader, /Max-Age=604800/i);

  const cookie = refreshCookie(response);
  assert.match(cookie, /^[A-Za-z0-9_-]{32,}$/);

  const body = await response.json();
  assert.equal(body.user.email, account.email);
  assert.equal('passwordHash' in body.user, false);
  assert.equal('refreshToken' in body.tokens, false);
  assert.equal('refreshToken' in body, false);
  assert.match(body.tokens.accessToken, /^[^.]+\.[^.]+\.[^.]+$/);
  assert.equal(body.tokens.tokenType, 'Bearer');
  assert.equal(JSON.stringify(body).includes(cookie), false);

  const me = await request('/auth/me', { token: body.tokens.accessToken });
  assert.equal(me.status, 200);
  assert.equal((await me.json()).user.id, account.user.id);
});

test('HTTP: refresh rotates the cookie and rejects replayed or invalid tokens', async () => {
  const account = await createAccount();
  const first = await login(account.email);
  const cookie1 = refreshCookie(first);

  const rotated = await request('/auth/refresh', { method: 'POST', body: {}, cookie: cookie1 });
  assert.equal(rotated.status, 200);
  const cookie2 = refreshCookie(rotated);
  assert.ok(cookie2);
  assert.notEqual(cookie2, cookie1);

  const rotatedBody = await rotated.json();
  assert.equal('refreshToken' in rotatedBody.tokens, false);
  assert.equal(JSON.stringify(rotatedBody).includes(cookie2), false);
  const me = await request('/auth/me', { token: rotatedBody.tokens.accessToken });
  assert.equal(me.status, 200);

  const replay = await request('/auth/refresh', { method: 'POST', body: {}, cookie: cookie1 });
  assert.equal(replay.status, 401);
  assert.equal(refreshCookie(replay), null);

  const invalid = await request('/auth/refresh', {
    method: 'POST',
    body: {},
    cookie: 'not-a-jwt',
  });
  assert.equal(invalid.status, 401);

  const missing = await request('/auth/refresh', { method: 'POST', body: {} });
  assert.equal(missing.status, 400);

  const accessAsRefresh = await request('/auth/refresh', {
    method: 'POST',
    body: {},
    cookie: rotatedBody.tokens.accessToken,
  });
  assert.equal(accessAsRefresh.status, 401);

  const expired = jwt.sign(
    { sub: account.user.id, email: account.email, ver: 0, type: 'refresh' },
    SECRET,
    { expiresIn: -10, jwtid: randomUUID() },
  );
  const expiredResponse = await request('/auth/refresh', {
    method: 'POST',
    body: {},
    cookie: expired,
  });
  assert.equal(expiredResponse.status, 401);
});

test('HTTP: logout clears the cookie, revokes only that refresh session, and is idempotent', async () => {
  const account = await createAccount();
  const loginA = await login(account.email);
  const cookieA = refreshCookie(loginA);
  const loginB = await login(account.email);
  const cookieB = refreshCookie(loginB);
  assert.notEqual(cookieA, cookieB);

  const loggedOut = await request('/auth/logout', {
    method: 'POST',
    body: {},
    cookie: cookieA,
  });
  assert.equal(loggedOut.status, 204);
  assert.equal(await loggedOut.text(), '');
  const clearing = setCookies(loggedOut).find((item) => item.startsWith(`${COOKIE_NAME}=`));
  assert.ok(clearing, 'logout must clear the refresh cookie');
  assert.match(clearing, /Expires=Thu, 01 Jan 1970/i);

  const revoked = await request('/auth/refresh', { method: 'POST', body: {}, cookie: cookieA });
  assert.equal(revoked.status, 401);

  const otherSession = await request('/auth/refresh', {
    method: 'POST',
    body: {},
    cookie: cookieB,
  });
  assert.equal(otherSession.status, 200);

  const again = await request('/auth/logout', { method: 'POST', body: {}, cookie: cookieA });
  assert.equal(again.status, 204);
  const noCookie = await request('/auth/logout', { method: 'POST', body: {} });
  assert.equal(noCookie.status, 204);
});

test('HTTP: expired access tokens are rejected on protected routes', async () => {
  const account = await createAccount();
  const expired = jwt.sign(
    { sub: account.user.id, email: account.email, ver: 0, type: 'access' },
    SECRET,
    { expiresIn: -10 },
  );

  const response = await request('/auth/me', { token: expired });
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: 'Invalid or expired access token' });

  const missing = await request('/auth/me');
  assert.equal(missing.status, 401);
  assert.deepEqual(await missing.json(), { error: 'Authentication required' });
});

test('HTTP: changing the password revokes existing refresh sessions', async () => {
  const account = await createAccount();
  const loginResponse = await login(account.email);
  const oldCookie = refreshCookie(loginResponse);
  const oldAccess = (await loginResponse.json()).tokens.accessToken;

  const changed = await request('/auth/me/password', {
    method: 'PUT',
    token: oldAccess,
    body: { currentPassword: account.password, newPassword: 'NewStrongPass456' },
  });
  assert.equal(changed.status, 200);
  const newCookie = refreshCookie(changed);
  assert.ok(newCookie);
  assert.notEqual(newCookie, oldCookie);

  const oldRefresh = await request('/auth/refresh', {
    method: 'POST',
    body: {},
    cookie: oldCookie,
  });
  assert.equal(oldRefresh.status, 401);

  const newRefresh = await request('/auth/refresh', {
    method: 'POST',
    body: {},
    cookie: newCookie,
  });
  assert.equal(newRefresh.status, 200);
});

test('store persists only SHA-256 hashes of refresh tokens, never raw tokens', async () => {
  const account = await createAccount();
  const response = await login(account.email);
  const cookie = refreshCookie(response);
  assert.ok(cookie);

  const persisted = await readFile(process.env.STORE_FILE, 'utf8');
  assert.equal(persisted.includes(cookie), false);
  const state = JSON.parse(persisted);
  const expectedHash = createHash('sha256').update(cookie).digest('hex');
  const record = state.refreshTokens.find((item) => item.tokenHash === expectedHash);
  assert.ok(record, 'the refresh session must be stored by token hash');
  assert.equal(record.userId, account.user.id);
  assert.match(record.tokenHash, /^[a-f0-9]{64}$/);
  for (const stored of state.refreshTokens) {
    assert.match(stored.tokenHash, /^[a-f0-9]{64}$/);
    assert.equal('token' in stored, false);
    assert.equal('refreshToken' in stored, false);
  }
  assert.ok(await db.findUserByEmail(account.email));
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});
