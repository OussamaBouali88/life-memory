import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import bcrypt from 'bcryptjs';
import { registerSchema } from '@life-memory/shared';
import { HttpError } from '../src/lib/http-error.js';

const dir = await mkdtemp(join(tmpdir(), 'lm-register-'));
process.env.STORE_FILE = join(dir, 'db.json');
const { db } = await import('../src/db/store.js');
const { register } = await import('../src/services/auth.service.js');

const now = () => new Date().toISOString();

test('registerSchema validates and normalizes registration input', () => {
  const parsed = registerSchema.parse({
    email: ' New.User@Example.COM ',
    password: 'StrongPass123',
    displayName: ' New User ',
  });
  assert.deepEqual(parsed, {
    email: 'new.user@example.com',
    password: 'StrongPass123',
    displayName: 'New User',
  });

  const invalid = [
    { email: 'not-an-email', password: 'StrongPass123' },
    { email: 'user@example.com', password: 'short' },
    { email: 'user@example.com', password: 'x'.repeat(129) },
    { email: 'user@example.com', password: 'StrongPass123', displayName: 'A' },
    { email: 'user@example.com', password: 'StrongPass123', userId: randomUUID() },
  ];
  for (const input of invalid) {
    assert.equal(registerSchema.safeParse(input).success, false);
  }
});

test('register hashes the password and returns a safe session', async () => {
  const result = await register({
    email: ' Alice@Example.COM ',
    password: 'StrongPass123',
    displayName: 'Alice',
  });

  assert.equal(result.user.email, 'alice@example.com');
  assert.equal(result.user.displayName, 'Alice');
  assert.equal('passwordHash' in result.user, false);
  assert.equal('passwordHash' in result, false);
  assert.match(result.tokens.accessToken, /^[^.]+\.[^.]+\.[^.]+$/);
  assert.equal(result.tokens.tokenType, 'Bearer');
  assert.equal(result.verification.sent, true);

  const stored = await db.findUserById(result.user.id);
  assert.notEqual(stored.passwordHash, 'StrongPass123');
  assert.equal(await bcrypt.compare('StrongPass123', stored.passwordHash), true);
});

test('register uses the email local part when displayName is omitted', async () => {
  const result = await register({
    email: 'default.name@example.com',
    password: 'StrongPass123',
  });
  assert.equal(result.user.displayName, 'default.name');
});

test('register rejects duplicate emails case-insensitively', async () => {
  await register({ email: 'duplicate@example.com', password: 'StrongPass123' });

  await assert.rejects(
    register({ email: 'DUPLICATE@Example.com', password: 'StrongPass123' }),
    (error) =>
      error instanceof HttpError &&
      error.status === 409 &&
      error.message === 'An account with this email already exists',
  );
});

test('concurrent registrations for the same email create only one account', async () => {
  const email = `race-${randomUUID()}@example.com`;
  const results = await Promise.allSettled([
    register({ email, password: 'StrongPass123' }),
    register({ email, password: 'StrongPass123' }),
  ]);

  const fulfilled = results.filter((result) => result.status === 'fulfilled');
  const rejected = results.filter((result) => result.status === 'rejected');
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.ok(rejected[0].reason instanceof HttpError);
  assert.equal(rejected[0].reason.status, 409);
});

test('the store enforces case-insensitive unique email atomically', async () => {
  const email = `store-${randomUUID()}@example.com`;
  const first = await db.createUser({
    id: randomUUID(),
    email,
    passwordHash: 'hash',
    displayName: 'Store User',
    emailVerified: false,
    tokenVersion: 0,
    createdAt: now(),
    updatedAt: now(),
  });
  assert.ok(first);

  const duplicate = await db.createUser({
    id: randomUUID(),
    email: email.toUpperCase(),
    passwordHash: 'hash',
    displayName: 'Duplicate',
    emailVerified: false,
    tokenVersion: 0,
    createdAt: now(),
    updatedAt: now(),
  });
  assert.equal(duplicate, null);
  assert.equal((await db.findUserByEmail(email.toUpperCase())).id, first.id);
});

test.after(async () => {
  await rm(dir, { recursive: true, force: true });
});
