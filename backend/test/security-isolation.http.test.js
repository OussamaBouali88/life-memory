import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const dir = await mkdtemp(join(tmpdir(), 'lm-security-isolation-'));
process.env.STORE_FILE = join(dir, 'db.json');
process.env.JWT_SECRET = 'life-memory-security-suite-test-secret-2026';
process.env.MAIL_TRANSPORT = 'console';
process.env.DEV_MAIL_LINKS = 'false';

const bcrypt = (await import('bcryptjs')).default;
const { db } = await import('../src/db/store.js');
const { signAccessToken } = await import('../src/lib/tokens.js');
const { hashRefreshToken } = await import('../src/lib/refresh-tokens.js');
const { default: app } = await import('../src/app.js');

const server = app.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;

const PASSWORD = 'CorrectHorse!123';
let sequence = 0;

async function seedUser(label, { password = PASSWORD } = {}) {
  sequence += 1;
  const timestamp = new Date().toISOString();
  return db.createUser({
    id: randomUUID(),
    email: `${label}-${sequence}-${randomUUID().slice(0, 8)}@example.com`,
    passwordHash: await bcrypt.hash(password, 4),
    displayName: label,
    emailVerified: true,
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

async function request(path, { method = 'GET', token, body, cookie } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (cookie) headers.Cookie = `${COOKIE_NAME}=${cookie}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${base}${path}`, {
    method,
    headers,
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

async function createMemory(token, body = { title: 'A memory' }) {
  const response = await request('/memories', { method: 'POST', token, body });
  assert.equal(response.status, 201);
  return response.body.memory;
}

async function createCategory(token, name, color) {
  const response = await request('/categories', {
    method: 'POST',
    token,
    body: { name, ...(color ? { color } : {}) },
  });
  assert.equal(response.status, 201);
  return response.body.category;
}

async function createTag(token, name) {
  const response = await request('/tags', { method: 'POST', token, body: { name } });
  assert.equal(response.status, 201);
  return response.body.tag;
}

test('memories, favorites and mutations are scoped to the owning account', async () => {
  const alice = await seedUser('memory-alice');
  const bob = await seedUser('memory-bob');
  const aliceToken = signAccessToken(alice);
  const bobToken = signAccessToken(bob);

  const aliceMemory = await createMemory(aliceToken, {
    title: 'Alice private',
    description: 'Alice only',
    isFavorite: false,
  });
  assert.equal(aliceMemory.userId, alice.id);

  const bobList = await request('/memories', { token: bobToken });
  assert.equal(bobList.status, 200);
  assert.equal(bobList.body.total, 0);
  assert.deepEqual(bobList.body.memories, []);

  const bobMemory = await createMemory(bobToken, { title: 'Bob private' });
  assert.equal(bobMemory.userId, bob.id);

  const aliceList = await request('/memories?limit=100', { token: aliceToken });
  assert.equal(aliceList.status, 200);
  assert.equal(aliceList.body.total, 1);
  assert.deepEqual(
    aliceList.body.memories.map((memory) => memory.id),
    [aliceMemory.id],
  );

  for (const [method, path, body] of [
    ['GET', `/memories/${aliceMemory.id}`],
    ['PATCH', `/memories/${aliceMemory.id}`, { title: 'Bob was here' }],
    ['DELETE', `/memories/${aliceMemory.id}`],
    ['PUT', `/favorites/${aliceMemory.id}`],
    ['DELETE', `/favorites/${aliceMemory.id}`],
  ]) {
    const response = await request(path, { method, token: bobToken, body });
    assert.equal(response.status, 404, `${method} ${path} must hide foreign memories`);
  }

  const bobFavorites = await request('/favorites', { token: bobToken });
  assert.equal(bobFavorites.status, 200);
  assert.equal(bobFavorites.body.total, 0);

  const aliceFav = await request(`/favorites/${aliceMemory.id}`, {
    method: 'PUT',
    token: aliceToken,
  });
  assert.equal(aliceFav.status, 200);
  assert.equal(aliceFav.body.memory.isFavorite, true);

  const bobFavoritesAfter = await request('/favorites', { token: bobToken });
  assert.equal(bobFavoritesAfter.body.total, 0);
  const aliceFavorites = await request('/favorites', { token: aliceToken });
  assert.equal(aliceFavorites.body.total, 1);
  assert.equal(aliceFavorites.body.memories[0].id, aliceMemory.id);

  const untouched = await request(`/memories/${aliceMemory.id}`, { token: aliceToken });
  assert.equal(untouched.status, 200);
  assert.equal(untouched.body.memory.title, 'Alice private');
  assert.equal(untouched.body.memory.description, 'Alice only');
  assert.equal(untouched.body.memory.isFavorite, true);

  const bobOwnRead = await request(`/memories/${bobMemory.id}`, { token: bobToken });
  assert.equal(bobOwnRead.status, 200);
  const aliceReadsBob = await request(`/memories/${bobMemory.id}`, { token: aliceToken });
  assert.equal(aliceReadsBob.status, 404);

  const aliceUpdate = await request(`/memories/${aliceMemory.id}`, {
    method: 'PATCH',
    token: aliceToken,
    body: { title: 'Alice updated' },
  });
  assert.equal(aliceUpdate.status, 200);
  assert.equal(aliceUpdate.body.memory.title, 'Alice updated');

  const aliceDelete = await request(`/memories/${aliceMemory.id}`, {
    method: 'DELETE',
    token: aliceToken,
  });
  assert.equal(aliceDelete.status, 204);
  assert.equal((await request(`/memories/${aliceMemory.id}`, { token: aliceToken })).status, 404);
  assert.equal((await request('/favorites', { token: aliceToken })).body.total, 0);

  const bobStillIntact = await request(`/memories/${bobMemory.id}`, { token: bobToken });
  assert.equal(bobStillIntact.status, 200);
});

test('cross-account category and tag ids cannot be attached to a memory', async () => {
  const alice = await seedUser('relation-alice');
  const bob = await seedUser('relation-bob');
  const aliceToken = signAccessToken(alice);
  const bobToken = signAccessToken(bob);

  const aliceCategory = await createCategory(aliceToken, 'Alice category');
  const aliceTag = await createTag(aliceToken, 'Alice tag');
  const bobCategory = await createCategory(bobToken, 'Bob category');
  const bobTag = await createTag(bobToken, 'Bob tag');

  const foreignCategory = await request('/memories', {
    method: 'POST',
    token: bobToken,
    body: { title: 'Injected category', categoryId: aliceCategory.id },
  });
  assert.equal(foreignCategory.status, 400);
  assert.equal(foreignCategory.body.error, 'Category not found');

  const foreignTag = await request('/memories', {
    method: 'POST',
    token: bobToken,
    body: { title: 'Injected tag', tagIds: [aliceTag.id] },
  });
  assert.equal(foreignTag.status, 400);
  assert.equal(foreignTag.body.error, 'Tag not found');

  const missingCategory = await request('/memories', {
    method: 'POST',
    token: bobToken,
    body: { title: 'Missing category', categoryId: randomUUID() },
  });
  assert.equal(missingCategory.status, 400);
  assert.equal(missingCategory.body.error, 'Category not found');

  const missingTag = await request('/memories', {
    method: 'POST',
    token: bobToken,
    body: { title: 'Missing tag', tagIds: [randomUUID()] },
  });
  assert.equal(missingTag.status, 400);
  assert.equal(missingTag.body.error, 'Tag not found');

  assert.equal((await request('/memories', { token: bobToken })).body.total, 0);

  const bobMemory = await createMemory(bobToken, {
    title: 'Bob memory',
    categoryId: bobCategory.id,
    tagIds: [bobTag.id],
  });

  const patchCategory = await request(`/memories/${bobMemory.id}`, {
    method: 'PATCH',
    token: bobToken,
    body: { categoryId: aliceCategory.id },
  });
  assert.equal(patchCategory.status, 400);
  assert.equal(patchCategory.body.error, 'Category not found');

  const patchTag = await request(`/memories/${bobMemory.id}`, {
    method: 'PATCH',
    token: bobToken,
    body: { tagIds: [aliceTag.id] },
  });
  assert.equal(patchTag.status, 400);
  assert.equal(patchTag.body.error, 'Tag not found');

  const unchanged = await request(`/memories/${bobMemory.id}`, { token: bobToken });
  assert.equal(unchanged.status, 200);
  assert.equal(unchanged.body.memory.categoryId, bobCategory.id);
  assert.deepEqual(unchanged.body.memory.tagIds, [bobTag.id]);
});

test('categories and tags are listed and mutated only by their owner', async () => {
  const alice = await seedUser('taxonomy-alice');
  const bob = await seedUser('taxonomy-bob');
  const aliceToken = signAccessToken(alice);
  const bobToken = signAccessToken(bob);

  const aliceCategory = await createCategory(aliceToken, 'Travel', '#3b82f6');
  const bobCategory = await createCategory(bobToken, 'travel');
  assert.notEqual(aliceCategory.id, bobCategory.id);

  const duplicateCategory = await request('/categories', {
    method: 'POST',
    token: aliceToken,
    body: { name: 'TRAVEL' },
  });
  assert.equal(duplicateCategory.status, 409);

  const aliceCategories = await request('/categories', { token: aliceToken });
  assert.equal(aliceCategories.status, 200);
  assert.equal(aliceCategories.body.total, 1);
  assert.equal(aliceCategories.body.categories[0].id, aliceCategory.id);

  const bobCategories = await request('/categories', { token: bobToken });
  assert.equal(bobCategories.body.total, 1);
  assert.equal(bobCategories.body.categories[0].id, bobCategory.id);

  for (const [method, body] of [
    ['PATCH', { name: 'Stolen' }],
    ['DELETE', undefined],
  ]) {
    const response = await request(`/categories/${aliceCategory.id}`, {
      method,
      token: bobToken,
      body,
    });
    assert.equal(response.status, 404);
  }

  const aliceCategoryAfter = await request('/categories', { token: aliceToken });
  assert.equal(aliceCategoryAfter.body.categories[0].name, 'Travel');
  assert.equal(aliceCategoryAfter.body.categories[0].color, '#3b82f6');

  const ownCategoryUpdate = await request(`/categories/${aliceCategory.id}`, {
    method: 'PATCH',
    token: aliceToken,
    body: { name: 'Adventure', color: '#123456' },
  });
  assert.equal(ownCategoryUpdate.status, 200);
  assert.equal(ownCategoryUpdate.body.category.name, 'Adventure');

  const aliceTag = await createTag(aliceToken, 'work');
  const bobTag = await createTag(bobToken, 'work');
  assert.notEqual(aliceTag.id, bobTag.id);

  const duplicateTag = await request('/tags', {
    method: 'POST',
    token: aliceToken,
    body: { name: 'WORK' },
  });
  assert.equal(duplicateTag.status, 409);

  const aliceTags = await request('/tags', { token: aliceToken });
  assert.equal(aliceTags.body.total, 1);
  assert.equal(aliceTags.body.tags[0].id, aliceTag.id);
  const bobTags = await request('/tags', { token: bobToken });
  assert.equal(bobTags.body.total, 1);
  assert.equal(bobTags.body.tags[0].id, bobTag.id);

  for (const [method, body] of [
    ['PATCH', { name: 'Stolen' }],
    ['DELETE', undefined],
  ]) {
    const response = await request(`/tags/${aliceTag.id}`, {
      method,
      token: bobToken,
      body,
    });
    assert.equal(response.status, 404);
  }

  const taggedMemory = await createMemory(aliceToken, {
    title: 'Tagged memory',
    tagIds: [aliceTag.id],
  });
  assert.deepEqual(taggedMemory.tagIds, [aliceTag.id]);

  const ownTagDelete = await request(`/tags/${aliceTag.id}`, {
    method: 'DELETE',
    token: aliceToken,
  });
  assert.equal(ownTagDelete.status, 204);

  const memoryAfterTagDelete = await request(`/memories/${taggedMemory.id}`, {
    token: aliceToken,
  });
  assert.equal(memoryAfterTagDelete.status, 200);
  assert.deepEqual(memoryAfterTagDelete.body.memory.tagIds, []);

  const bobTagUntouched = await request('/tags', { token: bobToken });
  assert.equal(bobTagUntouched.body.total, 1);
  assert.equal(bobTagUntouched.body.tags[0].id, bobTag.id);
});

test('account deletion requires the password, purges only that account and revokes its tokens', async () => {
  const alice = await seedUser('delete-alice');
  const bob = await seedUser('delete-bob');
  const aliceSession = await login(alice);
  const bobSession = await login(bob);
  const aliceToken = aliceSession.tokens.accessToken;
  const bobToken = bobSession.tokens.accessToken;

  const aliceMemory = await createMemory(aliceToken, { title: 'Alice to delete' });
  const aliceCategory = await createCategory(aliceToken, 'Alice category');
  const aliceTag = await createTag(aliceToken, 'Alice tag');
  await request(`/memories/${aliceMemory.id}`, {
    method: 'PATCH',
    token: aliceToken,
    body: { categoryId: aliceCategory.id, tagIds: [aliceTag.id] },
  });

  const bobMemory = await createMemory(bobToken, { title: 'Bob keeps this' });
  const bobCategory = await createCategory(bobToken, 'Bob category');
  const bobTag = await createTag(bobToken, 'Bob tag');

  const wrongPassword = await request('/auth/me', {
    method: 'DELETE',
    token: aliceToken,
    body: { password: 'WrongPassword!123' },
  });
  assert.equal(wrongPassword.status, 400);
  assert.ok(await db.findUserById(alice.id));
  assert.equal((await request('/auth/me', { token: aliceToken })).status, 200);

  const deleted = await request('/auth/me', {
    method: 'DELETE',
    token: aliceToken,
    body: { password: PASSWORD },
  });
  assert.equal(deleted.status, 200);
  assert.deepEqual(deleted.body, { deleted: true });

  const aliceRefreshRow = await db.findRefreshTokenByHash(hashRefreshToken(aliceSession.cookie));
  assert.equal(aliceRefreshRow, null);

  assert.equal((await request('/auth/me', { token: aliceToken })).status, 401);
  const aliceRefresh = await request('/auth/refresh', {
    method: 'POST',
    body: {},
    cookie: aliceSession.cookie,
  });
  assert.equal(aliceRefresh.status, 401);
  const aliceLogin = await request('/auth/login', {
    method: 'POST',
    body: { email: alice.email, password: PASSWORD },
  });
  assert.equal(aliceLogin.status, 401);

  assert.equal(await db.findUserById(alice.id), null);
  assert.deepEqual(await db.listMemoriesByUser(alice.id), []);
  assert.deepEqual(await db.listCategoriesByUser(alice.id), []);
  assert.deepEqual(await db.listTagsByUser(alice.id), []);

  assert.equal((await request('/auth/me', { token: bobToken })).status, 200);
  assert.equal((await request('/memories', { token: bobToken })).body.total, 1);
  assert.equal((await request('/categories', { token: bobToken })).body.total, 1);
  assert.equal((await request('/tags', { token: bobToken })).body.total, 1);

  const bobMemoryRead = await request(`/memories/${bobMemory.id}`, { token: bobToken });
  assert.equal(bobMemoryRead.status, 200);
  assert.equal(bobMemoryRead.body.memory.title, 'Bob keeps this');

  const aliceMemoryForBob = await request(`/memories/${aliceMemory.id}`, { token: bobToken });
  assert.equal(aliceMemoryForBob.status, 404);
  assert.equal(bobCategory.userId, bob.id);
  assert.equal(bobTag.userId, bob.id);
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});
