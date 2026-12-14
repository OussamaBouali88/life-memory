import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { HttpError } from '../src/lib/http-error.js';
import { createRefreshTokenService, hashRefreshToken } from '../src/lib/refresh-tokens.js';

// store.js reads STORE_FILE at import time, so point it at a throwaway file
// before the dynamic import. node:test loads this file in its own process.
const dir = await mkdtemp(join(tmpdir(), 'lm-refresh-'));
process.env.STORE_FILE = join(dir, 'db.json');
const { db } = await import('../src/db/store.js');

async function makeUser(email = 'taha@example.com') {
  return db.createUser({
    id: randomUUID(),
    email,
    passwordHash: 'test-hash',
    displayName: 'Test User',
    emailVerified: true,
    tokenVersion: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
}

async function setup() {
  let now = new Date('2026-12-14T10:00:00.000Z');
  const user = await makeUser();
  return {
    user,
    service: createRefreshTokenService(db, { now: () => now, ttlMs: 60_000 }),
    advance(ms) {
      now = new Date(now.getTime() + ms);
    },
  };
}

function expectCode(code) {
  return (error) =>
    error instanceof HttpError && error.status === 401 && error.details?.code === code;
}

test('issue stores only a hash and opens a new family', async () => {
  const { user, service } = await setup();

  const token = await service.issue(user);
  const row = await db.findRefreshTokenByHash(hashRefreshToken(token));

  assert.ok(row);
  assert.notEqual(row.tokenHash, token);
  assert.equal(row.userId, user.id);
  assert.equal(row.revokedAt, null);
  assert.ok(row.familyId);
});

test('rotate issues a successor, revokes the old token and keeps the family', async () => {
  const { user, service } = await setup();

  const first = await service.issue(user);
  const second = await service.rotate(first);

  assert.notEqual(second.token, first);
  const oldRow = await db.findRefreshTokenByHash(hashRefreshToken(first));
  const nextRow = await db.findRefreshTokenByHash(hashRefreshToken(second.token));
  assert.ok(oldRow.revokedAt);
  assert.equal(oldRow.replacedById, nextRow.id);
  assert.equal(nextRow.familyId, oldRow.familyId);
  assert.equal(nextRow.revokedAt, null);
  assert.equal(second.user.id, user.id);
});

test('replaying a rotated token revokes the whole family', async () => {
  const { user, service } = await setup();

  const first = await service.issue(user);
  const second = await service.rotate(first);

  await assert.rejects(service.rotate(first), expectCode('TOKEN_REUSE_DETECTED'));

  const successor = await db.findRefreshTokenByHash(hashRefreshToken(second.token));
  assert.ok(successor.revokedAt, 'the legitimate successor is revoked too');
  await assert.rejects(service.rotate(second.token), expectCode('TOKEN_REUSE_DETECTED'));
});

test('two concurrent rotations of the same token: exactly one succeeds', async () => {
  const { user, service } = await setup();
  const token = await service.issue(user);

  const results = await Promise.allSettled([service.rotate(token), service.rotate(token)]);

  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(results.filter((r) => r.status === 'rejected').length, 1);
  assert.ok(results.find((r) => r.status === 'rejected').reason.details.code === 'TOKEN_REUSE_DETECTED');
});

test('expired and unknown tokens are rejected with distinct codes', async () => {
  const { user, service, advance } = await setup();
  const token = await service.issue(user);
  advance(61_000);

  await assert.rejects(service.rotate(token), expectCode('REFRESH_TOKEN_EXPIRED'));
  await assert.rejects(service.rotate('not-a-real-token'), expectCode('INVALID_REFRESH_TOKEN'));
});

test('logout revokes the family behind the presented token', async () => {
  const { user, service } = await setup();
  const token = await service.issue(user);

  await service.revoke(token);

  await assert.rejects(service.rotate(token), expectCode('TOKEN_REUSE_DETECTED'));
});

test('password change revokes every session of the user', async () => {
  const { service } = await setup();
  const alice = await makeUser('alice@example.com');
  const bob = await makeUser('bob@example.com');
  const aliceToken = await service.issue(alice);
  const bobToken = await service.issue(bob);

  await service.revokeAllForUser(alice.id);

  await assert.rejects(service.rotate(aliceToken), expectCode('TOKEN_REUSE_DETECTED'));
  const bobSession = await service.rotate(bobToken);
  assert.equal(bobSession.user.id, bob.id);
});

test.after(async () => {
  await rm(dir, { recursive: true, force: true });
});
