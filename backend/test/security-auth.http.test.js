import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const dir = await mkdtemp(join(tmpdir(), 'lm-security-auth-'));
process.env.STORE_FILE = join(dir, 'db.json');
process.env.JWT_SECRET = 'life-memory-security-suite-test-secret-2026';
process.env.MAIL_TRANSPORT = 'console';
process.env.DEV_MAIL_LINKS = 'false';

const bcrypt = (await import('bcryptjs')).default;
const jwt = (await import('jsonwebtoken')).default;
const { db } = await import('../src/db/store.js');
const { signAccessToken, verifyToken } = await import('../src/lib/tokens.js');
const { hashRefreshToken } = await import('../src/lib/refresh-tokens.js');
const { default: app } = await import('../src/app.js');

const server = app.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;

const PASSWORD = 'CorrectHorse!123';
let sequence = 0;

async function seedUser(label, { password = PASSWORD, emailVerified = true } = {}) {
  sequence += 1;
  const timestamp = new Date().toISOString();
  return db.createUser({
    id: randomUUID(),
    email: `${label}-${sequence}-${randomUUID().slice(0, 8)}@example.com`,
    passwordHash: await bcrypt.hash(password, 4),
    displayName: label,
    emailVerified,
    aiTrainingConsent: false,
    aiTrainingConsentAt: null,
    tokenVersion: 0,
    createdAt: timestamp,
    updatedAt: timestamp,
  });
}

const COOKIE_NAME = 'lm_refresh_token';

function refreshCookie(response) {
  const cookies =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie')].filter(Boolean);
  const header = cookies.find((item) => item.startsWith(`${COOKIE_NAME}=`));
  if (!header) return null;
  return header.slice(COOKIE_NAME.length + 1).split(';')[0];
}

async function request(path, { method = 'GET', token, body, cookie, headers = {} } = {}) {
  const finalHeaders = { ...headers };
  if (token) finalHeaders.Authorization = `Bearer ${token}`;
  if (cookie) finalHeaders.Cookie = `${COOKIE_NAME}=${cookie}`;
  if (body !== undefined && !('Content-Type' in finalHeaders)) {
    finalHeaders['Content-Type'] = 'application/json';
  }

  const response = await fetch(`${base}${path}`, {
    method,
    headers: finalHeaders,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: text ? JSON.parse(text) : undefined,
    cookie: refreshCookie(response),
  };
}

async function login(user, password = PASSWORD) {
  const response = await request('/auth/login', {
    method: 'POST',
    body: { email: user.email, password },
  });
  assert.equal(response.status, 200);
  return { ...response.body, cookie: response.cookie };
}

test('unauthenticated requests are rejected before handlers on every protected route', async () => {
  const id = randomUUID();
  const routes = [
    ['GET', '/auth/me'],
    ['PATCH', '/auth/me', { displayName: 'No auth' }],
    ['PUT', '/auth/me/password', { currentPassword: 'old-password', newPassword: 'new-password-123' }],
    ['DELETE', '/auth/me', { password: PASSWORD }],
    ['POST', '/auth/verify-email/resend'],
    ['GET', '/memories'],
    ['POST', '/memories', { title: 'No auth' }],
    ['GET', `/memories/${id}`],
    ['PATCH', `/memories/${id}`, { title: 'No auth' }],
    ['DELETE', `/memories/${id}`],
    ['GET', `/memories/${id}/media`],
    ['POST', `/memories/${id}/media`],
    ['GET', `/memories/${id}/media/${randomUUID()}/file`],
    ['DELETE', `/memories/${id}/media/${randomUUID()}`],
    ['GET', '/categories'],
    ['POST', '/categories', { name: 'No auth' }],
    ['PATCH', `/categories/${id}`, { name: 'No auth' }],
    ['DELETE', `/categories/${id}`],
    ['GET', '/tags'],
    ['POST', '/tags', { name: 'No auth' }],
    ['PATCH', `/tags/${id}`, { name: 'No auth' }],
    ['DELETE', `/tags/${id}`],
    ['GET', '/favorites'],
    ['PUT', `/favorites/${id}`],
    ['DELETE', `/favorites/${id}`],
    ['GET', '/privacy/ai'],
    ['PUT', '/privacy/ai', { aiTrainingConsent: true }],
    ['GET', '/conversations'],
    ['POST', '/conversations', { title: 'No auth' }],
    ['GET', `/conversations/${id}/messages`],
    ['POST', `/conversations/${id}/messages`, { content: 'No auth' }],
    ['GET', '/search'],
    ['GET', '/timeline'],
    ['GET', '/timeline/years'],
    ['GET', '/on-this-day'],
    ['GET', '/statistics'],
  ];

  for (const [method, path, body] of routes) {
    const response = await request(path, { method, body });
    assert.equal(response.status, 401, `${method} ${path} must require authentication`);
    assert.deepEqual(response.body, { error: 'Authentication required' });
  }

  for (const header of ['Basic abc', 'Bearer', 'Bearer not-a-jwt', 'Bearer a.b.c']) {
    const response = await request('/auth/me', {
      headers: { Authorization: header },
    });
    assert.equal(response.status, 401, `header ${header} must be rejected`);
  }

  const health = await request('/health');
  assert.equal(health.status, 200);
});

test('access tokens expire after 15 minutes and reject tampering, wrong types and stale users', async () => {
  const user = await seedUser('token-owner');
  const token = signAccessToken(user);
  const payload = verifyToken(token, 'access');

  assert.equal(payload.sub, user.id);
  assert.equal(payload.email, user.email);
  assert.equal(payload.type, 'access');
  assert.equal(payload.exp - payload.iat, 15 * 60);

  const own = await request('/auth/me', { token });
  assert.equal(own.status, 200);
  assert.equal(own.body.user.id, user.id);

  const basePayload = { sub: user.id, email: user.email, ver: 0, type: 'access' };
  const expired = jwt.sign(basePayload, process.env.JWT_SECRET, { expiresIn: -10 });
  const wrongSecret = jwt.sign(basePayload, 'some-other-secret-that-is-32-chars', {
    expiresIn: '15m',
  });
  const wrongType = jwt.sign({ ...basePayload, type: 'refresh' }, process.env.JWT_SECRET, {
    expiresIn: '15m',
  });
  const missingSubject = jwt.sign({ ...basePayload, sub: undefined }, process.env.JWT_SECRET, {
    expiresIn: '15m',
  });
  const deletedUserToken = signAccessToken({
    id: randomUUID(),
    email: 'ghost@example.com',
    tokenVersion: 0,
  });

  for (const badToken of [expired, wrongSecret, `${token}x`, wrongType]) {
    const response = await request('/auth/me', { token: badToken });
    assert.equal(response.status, 401);
    assert.deepEqual(response.body, { error: 'Invalid or expired access token' });
  }

  for (const badToken of [missingSubject, deletedUserToken]) {
    const response = await request('/auth/me', { token: badToken });
    assert.equal(response.status, 401);
    assert.deepEqual(response.body, { error: 'Session is no longer valid' });
  }

  await db.updateUser(user.id, { tokenVersion: 1 });
  const stale = await request('/auth/me', { token });
  assert.equal(stale.status, 401);
  assert.deepEqual(stale.body, { error: 'Session is no longer valid' });

  const freshToken = signAccessToken(await db.findUserById(user.id));
  const fresh = await request('/auth/me', { token: freshToken });
  assert.equal(fresh.status, 200);
});

test('login issues a 15-minute access token and refresh rotates single-use tokens', async () => {
  const user = await seedUser('refresh-owner');
  const session = await login(user);

  assert.equal(session.user.id, user.id);
  assert.equal(session.user.passwordHash, undefined);
  assert.equal(session.tokens.tokenType, 'Bearer');
  assert.equal(session.tokens.expiresIn, 900);
  assert.equal('refreshToken' in session.tokens, false);
  assert.ok(session.cookie);

  const firstAccess = await request('/auth/me', { token: session.tokens.accessToken });
  assert.equal(firstAccess.status, 200);

  const rotated = await request('/auth/refresh', {
    method: 'POST',
    body: {},
    cookie: session.cookie,
  });
  assert.equal(rotated.status, 200);
  assert.equal('refreshToken' in rotated.body.tokens, false);
  assert.ok(rotated.cookie);
  assert.notEqual(rotated.cookie, session.cookie);
  assert.ok(rotated.body.tokens.refreshTokenExpiresAt);

  const secondAccess = await request('/auth/me', { token: rotated.body.tokens.accessToken });
  assert.equal(secondAccess.status, 200);

  // Replaying the rotated token inside the grace window is rejected without
  // revoking the winning successor, so the client can keep its session.
  const replayed = await request('/auth/refresh', {
    method: 'POST',
    body: {},
    cookie: session.cookie,
  });
  assert.equal(replayed.status, 401);
  assert.equal(replayed.body.details.code, 'REFRESH_ALREADY_ROTATED');

  const next = await request('/auth/refresh', {
    method: 'POST',
    body: {},
    cookie: rotated.cookie,
  });
  assert.equal(next.status, 200);
  assert.notEqual(next.cookie, rotated.cookie);

  const unknown = await request('/auth/refresh', {
    method: 'POST',
    body: { refreshToken: 'not-a-real-refresh-token' },
  });
  assert.equal(unknown.status, 401);
  assert.equal(unknown.body.details.code, 'INVALID_REFRESH_TOKEN');

  const missing = await request('/auth/refresh', { method: 'POST', body: {} });
  assert.equal(missing.status, 400);
  assert.equal(missing.body.error, 'Refresh token is required');
});

test('logout, expired refresh rows and replay after the grace window revoke sessions', async () => {
  const user = await seedUser('logout-owner');

  const forLogout = await login(user);
  const logout = await request('/auth/logout', {
    method: 'POST',
    body: {},
    cookie: forLogout.cookie,
  });
  assert.equal(logout.status, 204);
  const afterLogout = await request('/auth/refresh', {
    method: 'POST',
    body: {},
    cookie: forLogout.cookie,
  });
  assert.equal(afterLogout.status, 401);
  assert.equal(afterLogout.body.details.code, 'TOKEN_REUSE_DETECTED');

  const forExpiry = await login(user);
  const expiringRow = await db.findRefreshTokenByHash(hashRefreshToken(forExpiry.cookie));
  assert.ok(expiringRow);
  expiringRow.expiresAt = new Date(Date.now() - 60_000).toISOString();
  const expired = await request('/auth/refresh', {
    method: 'POST',
    body: {},
    cookie: forExpiry.cookie,
  });
  assert.equal(expired.status, 401);
  assert.equal(expired.body.details.code, 'REFRESH_TOKEN_EXPIRED');

  const forReuse = await login(user);
  const successor = await request('/auth/refresh', {
    method: 'POST',
    body: {},
    cookie: forReuse.cookie,
  });
  assert.equal(successor.status, 200);

  // Move the rotation outside the 10-second grace window to simulate theft.
  const rotatedRow = await db.findRefreshTokenByHash(hashRefreshToken(forReuse.cookie));
  rotatedRow.revokedAt = new Date(Date.now() - 11_000).toISOString();

  const reuse = await request('/auth/refresh', {
    method: 'POST',
    body: {},
    cookie: forReuse.cookie,
  });
  assert.equal(reuse.status, 401);
  assert.equal(reuse.body.details.code, 'TOKEN_REUSE_DETECTED');

  const revokedSuccessor = await request('/auth/refresh', {
    method: 'POST',
    body: {},
    cookie: successor.cookie,
  });
  assert.equal(revokedSuccessor.status, 401);
  assert.equal(revokedSuccessor.body.details.code, 'TOKEN_REUSE_DETECTED');
});

test('password change invalidates old access and refresh tokens', async () => {
  const user = await seedUser('password-owner');
  const session = await login(user);
  const oldToken = session.tokens.accessToken;

  const wrongCurrent = await request('/auth/me/password', {
    method: 'PUT',
    token: oldToken,
    body: { currentPassword: 'WrongPassword!123', newPassword: 'NewPassword!456' },
  });
  assert.equal(wrongCurrent.status, 400);
  assert.equal(wrongCurrent.body.error, 'Current password is incorrect');

  const stillValid = await request('/auth/me', { token: oldToken });
  assert.equal(stillValid.status, 200);

  const changed = await request('/auth/me/password', {
    method: 'PUT',
    token: oldToken,
    body: { currentPassword: PASSWORD, newPassword: 'NewPassword!456' },
  });
  assert.equal(changed.status, 200);
  assert.ok(changed.body.tokens.accessToken);
  assert.equal('refreshToken' in changed.body.tokens, false);
  assert.ok(changed.cookie);

  const oldAccess = await request('/auth/me', { token: oldToken });
  assert.equal(oldAccess.status, 401);
  assert.deepEqual(oldAccess.body, { error: 'Session is no longer valid' });

  const oldRefresh = await request('/auth/refresh', {
    method: 'POST',
    body: {},
    cookie: session.cookie,
  });
  assert.equal(oldRefresh.status, 401);
  assert.equal(oldRefresh.body.details.code, 'TOKEN_REUSE_DETECTED');

  const newAccess = await request('/auth/me', { token: changed.body.tokens.accessToken });
  assert.equal(newAccess.status, 200);

  const newRefresh = await request('/auth/refresh', {
    method: 'POST',
    body: {},
    cookie: changed.cookie,
  });
  assert.equal(newRefresh.status, 200);

  const oldLogin = await request('/auth/login', {
    method: 'POST',
    body: { email: user.email, password: PASSWORD },
  });
  assert.equal(oldLogin.status, 401);
  const newLogin = await request('/auth/login', {
    method: 'POST',
    body: { email: user.email, password: 'NewPassword!456' },
  });
  assert.equal(newLogin.status, 200);
});

test('API input authorization blocks role, owner and verification field injection', async () => {
  const alice = await seedUser('auth-alice', { emailVerified: false });
  const bob = await seedUser('auth-bob');
  const token = signAccessToken(alice);

  const validUpdate = await request('/auth/me', {
    method: 'PATCH',
    token,
    body: { displayName: 'Alice Updated' },
  });
  assert.equal(validUpdate.status, 200);
  assert.equal(validUpdate.body.user.displayName, 'Alice Updated');

  for (const body of [
    { displayName: 'Hacked', tokenVersion: 99 },
    { emailVerified: true },
  ]) {
    const rejected = await request('/auth/me', { method: 'PATCH', token, body });
    assert.equal(rejected.status, 400);
    assert.equal(rejected.body.error, 'Validation failed');
  }

  const storedAlice = await db.findUserById(alice.id);
  assert.equal(storedAlice.tokenVersion, 0);
  assert.equal(storedAlice.emailVerified, false);

  const takenEmail = await request('/auth/me', {
    method: 'PATCH',
    token,
    body: { email: bob.email },
  });
  assert.equal(takenEmail.status, 409);
  assert.equal((await db.findUserById(alice.id)).email, alice.email);

  for (const body of [
    { title: 'Owned memory', userId: bob.id },
    { title: 'Owned memory', createdAt: '2020-01-01T00:00:00.000Z' },
  ]) {
    const rejected = await request('/memories', { method: 'POST', token, body });
    assert.equal(rejected.status, 400);
    assert.equal(rejected.body.error, 'Validation failed');
  }
  assert.equal((await request('/memories', { token })).body.total, 0);

  const created = await request('/memories', {
    method: 'POST',
    token,
    body: { title: 'Owned memory' },
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.memory.userId, alice.id);

  const patchInjection = await request(`/memories/${created.body.memory.id}`, {
    method: 'PATCH',
    token,
    body: { userId: bob.id },
  });
  assert.equal(patchInjection.status, 400);
  assert.equal(patchInjection.body.error, 'Validation failed');

  const own = await request(`/memories/${created.body.memory.id}`, { token });
  assert.equal(own.status, 200);
  assert.equal(own.body.memory.userId, alice.id);

  const sameLoginError = await request('/auth/login', {
    method: 'POST',
    body: { email: 'nobody@example.com', password: PASSWORD },
  });
  const wrongPasswordError = await request('/auth/login', {
    method: 'POST',
    body: { email: alice.email, password: 'WrongPassword!123' },
  });
  assert.equal(sameLoginError.status, 401);
  assert.equal(wrongPasswordError.status, 401);
  assert.equal(sameLoginError.body.error, wrongPasswordError.body.error);
});

test('malformed dates, oversized credentials and invalid calendar days are rejected', async () => {
  const user = await seedUser('date-validation');
  const token = signAccessToken(user);

  for (const date of [true, false, 123, ['2026-01-01'], {}]) {
    const response = await request('/memories', {
      method: 'POST',
      token,
      body: { title: 'Bad date', date },
    });
    assert.equal(response.status, 400, `date ${JSON.stringify(date)} must be rejected`);
    assert.equal(response.body.error, 'Validation failed');
  }

  const saved = await request('/memories', {
    method: 'POST',
    token,
    body: { title: 'Good date', date: '2026-01-01' },
  });
  assert.equal(saved.status, 201);
  assert.equal(saved.body.memory.date.slice(0, 10), '2026-01-01');

  const cleared = await request(`/memories/${saved.body.memory.id}`, {
    method: 'PATCH',
    token,
    body: { date: null },
  });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.memory.date, null);

  for (const path of [
    '/search?dateFrom=2026-02-30',
    '/search?dateTo=2026-13-01',
    '/search?dateFrom=2026-01-01&dateTo=2025-12-31',
  ]) {
    const response = await request(path, { token });
    assert.equal(response.status, 400, path);
  }

  const goodSearch = await request('/search?dateFrom=2026-01-01&dateTo=2026-12-31', { token });
  assert.equal(goodSearch.status, 200);

  const longPassword = await request('/auth/login', {
    method: 'POST',
    body: { email: user.email, password: 'x'.repeat(129) },
  });
  assert.equal(longPassword.status, 400);
});

test('malformed resource ids are rejected with 400 before handlers run', async () => {
  const user = await seedUser('validation-owner');
  const token = signAccessToken(user);

  for (const [method, path, body] of [
    ['GET', '/memories/not-a-uuid'],
    ['PATCH', '/memories/not-a-uuid', { title: 'Updated' }],
    ['DELETE', '/memories/not-a-uuid'],
    ['GET', '/memories/not-a-uuid/media'],
    ['POST', '/memories/not-a-uuid/media'],
    ['GET', `/memories/not-a-uuid/media/${randomUUID()}/file`],
    ['GET', `/memories/${randomUUID()}/media/not-a-uuid/file`],
    ['DELETE', `/memories/not-a-uuid/media/${randomUUID()}`],
    ['DELETE', `/memories/${randomUUID()}/media/not-a-uuid`],
    ['PATCH', '/categories/not-a-uuid', { name: 'Updated' }],
    ['DELETE', '/categories/not-a-uuid'],
    ['PATCH', '/tags/not-a-uuid', { name: 'Updated' }],
    ['DELETE', '/tags/not-a-uuid'],
    ['PUT', '/favorites/not-a-uuid'],
    ['DELETE', '/favorites/not-a-uuid'],
    ['GET', '/conversations/not-a-uuid/messages'],
    ['POST', '/conversations/not-a-uuid/messages', { content: 'Hello' }],
  ]) {
    const response = await request(path, { method, token, body });
    assert.equal(response.status, 400, `${method} ${path} must validate path ids`);
    assert.equal(response.body.error, 'Validation failed');
    assert.ok(response.body.issues.length >= 1);
  }
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});
