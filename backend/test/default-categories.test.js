import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const dir = await mkdtemp(join(tmpdir(), 'lm-default-categories-'));
process.env.STORE_FILE = join(dir, 'db.json');

const { db } = await import('../src/db/store.js');
const { DEFAULT_CATEGORIES, seedDefaultCategories } = await import('../src/lib/default-categories.js');
const { signAccessToken } = await import('../src/lib/tokens.js');
const { default: app } = await import('../src/app.js');

const server = app.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;

async function request(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  return { status: res.status, data };
}

test('registration seeds the nine default categories for the new account only', async () => {
  const email = `lm247-${randomUUID().slice(0, 8)}@example.com`;
  const registered = await request('/auth/register', {
    method: 'POST', body: { email, password: 'StrongPass123!' },
  });
  assert.equal(registered.status, 201);
  const token = registered.data.tokens.accessToken;

  const listed = await request('/categories', { token });
  assert.equal(listed.status, 200);
  assert.equal(listed.data.total, DEFAULT_CATEGORIES.length);
  assert.deepEqual(
    listed.data.categories.map((c) => c.name).sort(),
    DEFAULT_CATEGORIES.map((c) => c.name).sort(),
  );
  assert.ok(listed.data.categories.every((c) => c.isDefault === true && c.color));

  // A user-created category is not flagged as a default.
  const custom = await request('/categories', {
    method: 'POST', token, body: { name: 'Hobbies' },
  });
  assert.equal(custom.status, 201);
  assert.notEqual(custom.data.category.isDefault, true);

  const another = await request('/auth/register', {
    method: 'POST',
    body: { email: `lm247-other-${randomUUID().slice(0, 8)}@example.com`, password: 'StrongPass123!' },
  });
  const otherToken = another.data.tokens.accessToken;
  const otherList = await request('/categories', { token: otherToken });
  assert.equal(otherList.data.total, DEFAULT_CATEGORIES.length);
  assert.notEqual(
    otherList.data.categories[0].userId,
    listed.data.categories[0].userId,
  );
});

test('seeding is idempotent and skips existing names case-insensitively', async () => {
  const user = await db.createUser({
    id: randomUUID(),
    email: `lm247-existing-${randomUUID().slice(0, 8)}@example.com`,
    passwordHash: 'test',
    displayName: 'Existing',
    emailVerified: true,
    tokenVersion: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });

  // User already has a custom "TRAVEL" category.
  await db.createCategory({
    id: randomUUID(),
    userId: user.id,
    name: 'TRAVEL',
    color: null,
    isDefault: false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });

  assert.equal(await seedDefaultCategories(user.id), DEFAULT_CATEGORIES.length - 1);
  assert.equal(await seedDefaultCategories(user.id), 0);

  const categories = await db.listCategoriesByUser(user.id);
  assert.equal(categories.length, DEFAULT_CATEGORIES.length);
  const travel = categories.find((c) => c.name.toLowerCase() === 'travel');
  assert.equal(travel.isDefault, false, 'existing user category was not overwritten');
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});
