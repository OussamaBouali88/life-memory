import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const dir = await mkdtemp(join(tmpdir(), 'lm-statistics-'));
process.env.STORE_FILE = join(dir, 'db.json');

const { db } = await import('../src/db/store.js');
const { signAccessToken } = await import('../src/lib/tokens.js');
const { default: app } = await import('../src/app.js');

const server = app.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;

async function makeUser(label) {
  return db.createUser({
    id: randomUUID(),
    email: `${label}-${randomUUID().slice(0, 8)}@example.com`,
    passwordHash: 'test',
    displayName: label,
    emailVerified: true,
    tokenVersion: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
}

function auth(token) {
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
}

async function request(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: auth(token),
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  return { status: res.status, data };
}

test('statistics are computed from real, account-scoped records', async () => {
  const alice = await makeUser('alice');
  const bob = await makeUser('bob');
  const aliceToken = signAccessToken(alice);
  const bobToken = signAccessToken(bob);

  const empty = await request('/statistics', { token: aliceToken });
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.data, {
    totalMemories: 0,
    totalMedia: 0,
    favorites: 0,
    uncategorized: 0,
    topCategories: [],
    monthlyActivity: [],
  });

  const travel = (await request('/categories', {
    method: 'POST', token: aliceToken, body: { name: 'Travel', color: '#3b82f6' },
  })).data.category;
  const work = (await request('/categories', {
    method: 'POST', token: aliceToken, body: { name: 'Work' },
  })).data.category;
  const bobCategory = (await request('/categories', {
    method: 'POST', token: bobToken, body: { name: 'Bob only' },
  })).data.category;

  const memories = [
    { title: 'Rome', date: '2024-05-10', categoryId: travel.id },
    { title: 'Lisbon', date: '2024-06-01', categoryId: travel.id },
    { title: 'First day', date: '2025-01-15', categoryId: work.id },
    { title: 'No date or category' },
  ];
  for (const m of memories) {
    const created = await request('/memories', { method: 'POST', token: aliceToken, body: m });
    assert.equal(created.status, 201);
  }

  // Favourite two of Alice's memories; add one memory for Bob.
  const aliceMemories = (await request('/memories', { token: aliceToken })).data.memories;
  assert.equal(aliceMemories.length, 4);
  await request(`/favorites/${aliceMemories[0].id}`, { method: 'PUT', token: aliceToken });
  await request(`/favorites/${aliceMemories[1].id}`, { method: 'PUT', token: aliceToken });
  await request('/memories', {
    method: 'POST', token: bobToken,
    body: { title: 'Bob private', categoryId: bobCategory.id, date: '2023-01-01' },
  });

  const stats = await request('/statistics', { token: aliceToken });
  assert.equal(stats.status, 200);
  assert.equal(stats.data.totalMemories, 4);
  assert.equal(stats.data.totalMedia, 0); // LM-245 not implemented yet
  assert.equal(stats.data.favorites, 2);
  assert.equal(stats.data.uncategorized, 1);
  assert.deepEqual(stats.data.topCategories, [
    { id: travel.id, name: 'Travel', color: '#3b82f6', count: 2 },
    { id: work.id, name: 'Work', color: null, count: 1 },
  ]);
  assert.deepEqual(stats.data.monthlyActivity, [
    { month: '2024-05', count: 1 },
    { month: '2024-06', count: 1 },
    { month: '2025-01', count: 1 },
    { month: new Date().toISOString().slice(0, 7), count: 1 },
  ]);

  const bobStats = await request('/statistics', { token: bobToken });
  assert.equal(bobStats.data.totalMemories, 1);
  assert.equal(bobStats.data.favorites, 0);
  assert.equal(bobStats.data.uncategorized, 0);
  assert.deepEqual(bobStats.data.topCategories, [
    { id: bobCategory.id, name: 'Bob only', color: null, count: 1 },
  ]);

  // Unauthenticated requests are rejected.
  const anon = await fetch(base + '/statistics');
  assert.equal(anon.status, 401);
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});
