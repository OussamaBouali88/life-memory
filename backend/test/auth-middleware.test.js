import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

const dir = await mkdtemp(join(tmpdir(), 'lm-auth-middleware-'));
process.env.NODE_ENV = 'test';
process.env.STORE_FILE = join(dir, 'db.json');
process.env.JWT_SECRET = 'test-secret-for-lm-226-abcdef';

const { db } = await import('../src/db/store.js');
const { requireAuth } = await import('../src/middleware/auth.js');
const { signAccessToken } = await import('../src/lib/tokens.js');
const { default: app } = await import('../src/app.js');

const server = app.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;
const SECRET = process.env.JWT_SECRET;

async function createStoredUser({ tokenVersion = 0 } = {}) {
  const id = randomUUID();
  const email = `middleware-${id}@example.com`;
  const user = {
    id,
    email,
    passwordHash: await bcrypt.hash('StrongPass123', 4),
    displayName: 'Middleware Tester',
    emailVerified: false,
    tokenVersion,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  await db.createUser(user);
  return user;
}

function runRequireAuth(req) {
  return new Promise((resolve) => {
    requireAuth(req, {}, (error) => resolve(error));
  });
}

function authHeaders(token) {
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
}

test('requireAuth attaches sanitized identity from the access token and ignores spoofed fields', async () => {
  const user = await createStoredUser({ tokenVersion: 3 });
  const token = signAccessToken(user);
  const req = {
    headers: { authorization: `Bearer ${token}`, 'x-user-id': 'spoofed' },
    user: { id: 'spoofed' },
    body: { userId: 'spoofed' },
    query: { userId: 'spoofed' },
  };

  const error = await runRequireAuth(req);
  assert.equal(error, undefined);
  assert.equal(req.user.id, user.id);
  assert.equal(req.user.email, user.email);
  assert.equal(req.user.displayName, user.displayName);
  assert.equal(req.user.emailVerified, false);
  assert.equal('passwordHash' in req.user, false);
  assert.equal('tokenVersion' in req.user, false);
});

test('requireAuth accepts case-insensitive Bearer scheme and rejects malformed headers', async () => {
  const user = await createStoredUser();
  const token = signAccessToken(user);

  const ok = { headers: { authorization: `bearer ${token}` } };
  assert.equal(await runRequireAuth(ok), undefined);
  assert.equal(ok.user.id, user.id);

  for (const authorization of [
    undefined,
    '',
    'Bearer',
    'Bearer ',
    `Basic ${token}`,
    `Bearer ${token} extra`,
    `Token ${token}`,
  ]) {
    const req = { headers: authorization === undefined ? {} : { authorization } };
    const error = await runRequireAuth(req);
    assert.equal(error?.status, 401);
    assert.equal(error?.message, 'Authentication required');
    assert.equal(req.user, undefined);
  }
});

test('requireAuth rejects invalid, expired, wrong-type, and wrong-secret tokens', async () => {
  const user = await createStoredUser();
  const valid = signAccessToken(user);
  const [header, payload, signature] = valid.split('.');

  const expired = jwt.sign(
    { sub: user.id, email: user.email, ver: 0, type: 'access' },
    SECRET,
    { expiresIn: -10 },
  );
  const wrongType = jwt.sign(
    { sub: user.id, email: user.email, ver: 0, type: 'refresh' },
    SECRET,
    { expiresIn: '15m' },
  );
  const wrongSecret = jwt.sign(
    { sub: user.id, email: user.email, ver: 0, type: 'access' },
    'some-other-secret-that-is-long-enough',
    { expiresIn: '15m' },
  );

  for (const token of [
    'not-a-jwt',
    `${header}.${payload}.tampered`,
    `${header}.${payload}.${signature.slice(0, -2)}xx`,
    expired,
    wrongType,
    wrongSecret,
  ]) {
    const req = { headers: { authorization: `Bearer ${token}` } };
    const error = await runRequireAuth(req);
    assert.equal(error?.status, 401);
    assert.equal(error?.message, 'Invalid or expired access token');
    assert.equal(req.user, undefined);
  }
});

test('requireAuth rejects tokens for deleted users or stale token versions', async () => {
  const user = await createStoredUser({ tokenVersion: 2 });
  const stale = signAccessToken(user);

  await db.updateUser(user.id, { tokenVersion: 3 });
  const staleReq = { headers: { authorization: `Bearer ${stale}` } };
  const staleError = await runRequireAuth(staleReq);
  assert.equal(staleError?.status, 401);
  assert.equal(staleError?.message, 'Session is no longer valid');
  assert.equal(staleReq.user, undefined);

  const fresh = await db.findUserById(user.id);
  const freshReq = { headers: { authorization: `Bearer ${signAccessToken(fresh)}` } };
  assert.equal(await runRequireAuth(freshReq), undefined);
  assert.equal(freshReq.user.id, user.id);

  await db.deleteUser(user.id);
  const deletedReq = { headers: { authorization: `Bearer ${signAccessToken(fresh)}` } };
  const deletedError = await runRequireAuth(deletedReq);
  assert.equal(deletedError?.status, 401);
  assert.equal(deletedError?.message, 'Session is no longer valid');
  assert.equal(deletedReq.user, undefined);
});

test('HTTP: every protected API route rejects missing and invalid tokens', async () => {
  const id = randomUUID();
  const routes = [
    ['GET', '/auth/me'],
    ['PATCH', '/auth/me'],
    ['PUT', '/auth/me/password'],
    ['DELETE', '/auth/me'],
    ['POST', '/auth/verify-email/resend'],
    ['GET', '/memories'],
    ['POST', '/memories'],
    ['GET', `/memories/${id}`],
    ['PATCH', `/memories/${id}`],
    ['DELETE', `/memories/${id}`],
    ['GET', `/memories/${id}/media`],
    ['POST', `/memories/${id}/media`],
    ['GET', `/memories/${id}/media/${randomUUID()}/file`],
    ['DELETE', `/memories/${id}/media/${randomUUID()}`],
    ['GET', '/categories'],
    ['POST', '/categories'],
    ['PATCH', `/categories/${id}`],
    ['DELETE', `/categories/${id}`],
    ['GET', '/tags'],
    ['POST', '/tags'],
    ['PATCH', `/tags/${id}`],
    ['DELETE', `/tags/${id}`],
    ['GET', '/favorites'],
    ['PUT', `/favorites/${id}`],
    ['DELETE', `/favorites/${id}`],
    ['GET', '/privacy/ai'],
    ['PUT', '/privacy/ai'],
    ['GET', '/conversations'],
    ['POST', '/conversations'],
    ['GET', `/conversations/${id}/messages`],
    ['POST', `/conversations/${id}/messages`],
  ];

  for (const [method, path] of routes) {
    for (const headers of [
      { 'Content-Type': 'application/json' },
      { 'Content-Type': 'application/json', Authorization: 'Bearer invalid' },
    ]) {
      const response = await fetch(`${base}${path}`, { method, headers });
      assert.equal(response.status, 401, `${method} ${path} should require auth`);
      const body = await response.json();
      assert.match(body.error, /Authentication required|Invalid or expired access token/);
    }
  }
});

test('HTTP: public routes stay public and valid tokens identify only their owner', async () => {
  const health = await fetch(`${base}/health`);
  assert.equal(health.status, 200);

  const loginWithoutToken = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(loginWithoutToken.status, 400);

  const alice = await createStoredUser({ tokenVersion: 1 });
  const bob = await createStoredUser({ tokenVersion: 1 });
  const token = signAccessToken(alice);

  const me = await fetch(`${base}/auth/me?userId=${bob.id}`, {
    headers: { Authorization: `Bearer ${token}`, 'x-user-id': bob.id },
  });
  assert.equal(me.status, 200);
  assert.equal((await me.json()).user.id, alice.id);

  const spoofProfile = await fetch(`${base}/auth/me`, {
    method: 'PATCH',
    headers: authHeaders(token),
    body: JSON.stringify({ displayName: 'Spoofed', userId: bob.id }),
  });
  assert.equal(spoofProfile.status, 400);
  assert.equal((await spoofProfile.json()).error, 'Validation failed');

  const spoofMemory = await fetch(`${base}/memories`, {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify({ title: 'Spoofed', userId: bob.id }),
  });
  assert.equal(spoofMemory.status, 400);
  assert.equal((await spoofMemory.json()).error, 'Validation failed');

  const ownMemories = await fetch(`${base}/memories`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(ownMemories.status, 200);

  const media = await fetch(`${base}/memories/${randomUUID()}/media`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  // Media endpoints are live since LM-245; a foreign/missing memory is a 404.
  assert.equal(media.status, 404);
  assert.deepEqual(await media.json(), { error: 'Memory not found' });
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});
