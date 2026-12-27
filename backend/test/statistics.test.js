import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// Isolate this suite's store and force offline defaults before importing
// modules that read env at load time.
const dir = await mkdtemp(join(tmpdir(), 'lm-statistics-'));
process.env.STORE_FILE = join(dir, 'db.json');
process.env.MEDIA_STORAGE_DIR = join(dir, 'media');
process.env.JWT_SECRET = 'life-memory-statistics-test-secret-2026';
process.env.MAIL_TRANSPORT = 'console';
process.env.DEV_MAIL_LINKS = 'false';
process.env.AI_RETRIEVAL_MODE = 'lexical';
process.env.AI_RETRIEVAL_MIN_SIMILARITY = '0.15';
delete process.env.OPENAI_API_KEY;
// Empty (not deleted) so dotenv does not load a real DATABASE_URL from backend/.env.
process.env.DATABASE_URL = '';

// Seed an account with a memory whose category id no longer exists: the API
// rejects stale/foreign category ids on write, so only a legacy row can have one.
const now = new Date().toISOString();
const dave = {
  id: randomUUID(),
  email: `dave-${randomUUID().slice(0, 8)}@example.com`,
  passwordHash: 'test',
  displayName: 'dave',
  emailVerified: true,
  tokenVersion: 0,
  createdAt: now,
  updatedAt: now,
};
const legacyCategory = {
  id: randomUUID(),
  userId: dave.id,
  name: 'Legacy',
  color: null,
  isDefault: false,
  createdAt: now,
  updatedAt: now,
};
const baseMemory = {
  userId: dave.id,
  description: '',
  date: null,
  location: null,
  tagIds: [],
  isFavorite: false,
  createdAt: now,
  updatedAt: now,
};
await writeFile(
  process.env.STORE_FILE,
  JSON.stringify({
    users: [dave],
    categories: [legacyCategory],
    memories: [
      { ...baseMemory, id: randomUUID(), title: 'Legacy', categoryId: legacyCategory.id },
      { ...baseMemory, id: randomUUID(), title: 'Stale', categoryId: randomUUID() },
    ],
  }),
);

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

  // One uploaded file on Alice's memory counts for her only (LM-245/271).
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const form = new FormData();
  form.append('file', new Blob([png], { type: 'image/png' }), 'cover.png');
  const upload = await fetch(`${base}/memories/${aliceMemories[0].id}/media`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${aliceToken}` },
    body: form,
  });
  assert.equal(upload.status, 201);

  const stats = await request('/statistics', { token: aliceToken });
  assert.equal(stats.status, 200);
  assert.equal(stats.data.totalMemories, 4);
  assert.equal(stats.data.totalMedia, 1);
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
  assert.equal(bobStats.data.totalMedia, 0);
  assert.equal(bobStats.data.favorites, 0);
  assert.equal(bobStats.data.uncategorized, 0);
  assert.deepEqual(bobStats.data.topCategories, [
    { id: bobCategory.id, name: 'Bob only', color: null, count: 1 },
  ]);

  // Unauthenticated requests are rejected.
  const anon = await fetch(base + '/statistics');
  assert.equal(anon.status, 401);
});

test('a stale category id is counted as uncategorized, not as a category', async () => {
  const stats = await request('/statistics', { token: signAccessToken(dave) });
  assert.equal(stats.status, 200);
  assert.equal(stats.data.totalMemories, 2);
  assert.equal(stats.data.uncategorized, 1);
  assert.deepEqual(stats.data.topCategories, [
    { id: legacyCategory.id, name: 'Legacy', color: null, count: 1 },
  ]);
});

test('topCategories is capped at 8 categories', async () => {
  const carol = await makeUser('carol');
  const token = signAccessToken(carol);

  const names = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel', 'India'];
  for (const name of names) {
    const category = await request('/categories', { method: 'POST', token, body: { name } });
    assert.equal(category.status, 201);
    const memory = await request('/memories', {
      method: 'POST',
      token,
      body: { title: `In ${name}`, categoryId: category.data.category.id },
    });
    assert.equal(memory.status, 201);
  }

  const stats = await request('/statistics', { token });
  assert.equal(stats.status, 200);
  assert.equal(stats.data.totalMemories, 9);
  assert.equal(stats.data.topCategories.length, 8);
  assert.deepEqual(
    stats.data.topCategories.map((category) => category.name),
    names.slice(0, 8),
  );
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});
