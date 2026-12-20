import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import bcrypt from 'bcryptjs';

const dir = await mkdtemp(join(tmpdir(), 'lm-register-http-'));
process.env.STORE_FILE = join(dir, 'db.json');
const { db } = await import('../src/db/store.js');
const { default: app } = await import('../src/app.js');

const server = app.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;
const jsonHeaders = { 'Content-Type': 'application/json' };

function post(path, body) {
  return fetch(`${base}${path}`, {
    method: 'POST',
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
}

test('HTTP: POST /api/auth/register creates an account safely', async () => {
  const email = `http-${randomUUID()}@example.com`;
  const response = await post('/auth/register', {
    email: ` ${email.toUpperCase()} `,
    password: 'StrongPass123',
    displayName: ' HTTP User ',
  });

  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.user.email, email);
  assert.equal(body.user.displayName, 'HTTP User');
  assert.equal('passwordHash' in body.user, false);
  assert.equal(JSON.stringify(body).includes('StrongPass123'), false);
  assert.equal(body.tokens.tokenType, 'Bearer');
  assert.ok(body.tokens.accessToken);
  assert.equal(body.verification.sent, true);

  const stored = await db.findUserByEmail(email);
  assert.match(stored.passwordHash, /^\$2[aby]\$/);
  assert.equal(await bcrypt.compare('StrongPass123', stored.passwordHash), true);
});

test('HTTP: duplicate registration returns 409 regardless of email case', async () => {
  const email = `dup-${randomUUID()}@example.com`;
  const first = await post('/auth/register', { email, password: 'StrongPass123' });
  assert.equal(first.status, 201);

  const second = await post('/auth/register', {
    email: email.toUpperCase(),
    password: 'StrongPass123',
  });
  assert.equal(second.status, 409);
  assert.deepEqual(await second.json(), {
    error: 'An account with this email already exists',
  });
});

test('HTTP: invalid registration input returns 400 without creating an account', async () => {
  const cases = [
    { email: 'bad-email', password: 'StrongPass123' },
    { email: `short-${randomUUID()}@example.com`, password: 'short' },
    {
      email: `extra-${randomUUID()}@example.com`,
      password: 'StrongPass123',
      userId: randomUUID(),
    },
  ];

  for (const payload of cases) {
    const response = await post('/auth/register', payload);
    assert.equal(response.status, 400);
    const body = await response.json();
    assert.equal(body.error, 'Validation failed');
    assert.ok(Array.isArray(body.issues));
    assert.equal(await db.findUserByEmail(payload.email), null);
  }
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});
