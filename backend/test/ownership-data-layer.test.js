import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { HttpError } from '../src/lib/http-error.js';

const dir = await mkdtemp(join(tmpdir(), 'lm-ownership-'));
process.env.STORE_FILE = join(dir, 'db.json');
const { db } = await import('../src/db/store.js');

const ALICE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BOB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const now = () => new Date().toISOString();

async function seedUser(id, displayName) {
  return db.createUser({
    id,
    email: `${id}@example.com`,
    passwordHash: 'test-hash',
    displayName,
    emailVerified: true,
    tokenVersion: 0,
    createdAt: now(),
    updatedAt: now(),
  });
}

function makeMemory(overrides = {}) {
  const timestamp = now();
  return {
    id: randomUUID(),
    userId: ALICE,
    title: 'Test memory',
    description: '',
    date: null,
    location: null,
    categoryId: null,
    tagIds: [],
    isFavorite: false,
    createdAt: timestamp,
    updatedAt: timestamp,
    ...overrides,
  };
}

function makeCategory(userId, overrides = {}) {
  const timestamp = now();
  return {
    id: randomUUID(),
    userId,
    name: `Category ${randomUUID().slice(0, 8)}`,
    color: null,
    createdAt: timestamp,
    updatedAt: timestamp,
    ...overrides,
  };
}

function makeTag(userId, overrides = {}) {
  const timestamp = now();
  return {
    id: randomUUID(),
    userId,
    name: `Tag ${randomUUID().slice(0, 8)}`,
    createdAt: timestamp,
    updatedAt: timestamp,
    ...overrides,
  };
}

function isBadRequest(error) {
  return error instanceof HttpError && error.status === 400;
}

await seedUser(ALICE, 'Alice');
await seedUser(BOB, 'Bob');

test('createMemory requires an existing owner', async () => {
  const before = await db.countMemoriesByUser(ALICE);

  for (const userId of [undefined, '', randomUUID()]) {
    await assert.rejects(db.createMemory(makeMemory({ userId })), isBadRequest);
  }

  assert.equal(await db.countMemoriesByUser(ALICE), before);
});

test('createMemory rejects a category owned by another account', async () => {
  const aliceCategory = await db.createCategory(makeCategory(ALICE));
  const bobCategory = await db.createCategory(makeCategory(BOB));
  const before = await db.countMemoriesByUser(BOB);

  await assert.rejects(
    db.createMemory(makeMemory({ userId: BOB, categoryId: aliceCategory.id })),
    isBadRequest,
  );
  assert.equal(await db.countMemoriesByUser(BOB), before);

  const created = await db.createMemory(
    makeMemory({ userId: BOB, categoryId: bobCategory.id }),
  );
  assert.equal(created.categoryId, bobCategory.id);
});

test('createMemory rejects foreign tag ids without writing a partial row', async () => {
  const aliceTag = await db.createTag(makeTag(ALICE));
  const bobTag = await db.createTag(makeTag(BOB));
  const before = await db.countMemoriesByUser(BOB);

  await assert.rejects(
    db.createMemory(makeMemory({ userId: BOB, tagIds: [bobTag.id, aliceTag.id] })),
    isBadRequest,
  );
  assert.equal(await db.countMemoriesByUser(BOB), before);

  const created = await db.createMemory(makeMemory({ userId: BOB, tagIds: [bobTag.id] }));
  assert.deepEqual(created.tagIds, [bobTag.id]);
});

test('updateMemory cannot reassign ownership', async () => {
  const memory = await db.createMemory(makeMemory({ userId: ALICE, title: 'Original' }));

  await assert.rejects(
    db.updateMemory(memory.id, ALICE, { userId: BOB, title: 'Hijacked' }),
    isBadRequest,
  );

  const stored = await db.findMemoryForUser(memory.id, ALICE);
  assert.equal(stored.userId, ALICE);
  assert.equal(stored.title, 'Original');
});

test('updateMemory rejects foreign category and tag ids', async () => {
  const aliceCategory = await db.createCategory(makeCategory(ALICE));
  const bobCategory = await db.createCategory(makeCategory(BOB));
  const aliceTag = await db.createTag(makeTag(ALICE));
  const bobTag = await db.createTag(makeTag(BOB));
  const memory = await db.createMemory(
    makeMemory({
      userId: ALICE,
      categoryId: aliceCategory.id,
      tagIds: [aliceTag.id],
    }),
  );

  await assert.rejects(
    db.updateMemory(memory.id, ALICE, { categoryId: bobCategory.id }),
    isBadRequest,
  );
  await assert.rejects(
    db.updateMemory(memory.id, ALICE, { tagIds: [bobTag.id] }),
    isBadRequest,
  );

  const stored = await db.findMemoryForUser(memory.id, ALICE);
  assert.equal(stored.categoryId, aliceCategory.id);
  assert.deepEqual(stored.tagIds, [aliceTag.id]);
});

test('memory reads and mutations are scoped to the owner', async () => {
  const memory = await db.createMemory(makeMemory({ userId: ALICE, title: 'Private' }));

  assert.equal(await db.findMemoryForUser(memory.id, BOB), null);
  assert.equal(await db.updateMemory(memory.id, BOB, { title: 'Hijacked' }), null);
  assert.equal(await db.deleteMemory(memory.id, BOB), false);
  assert.equal(await db.setMemoryFavorite(memory.id, BOB, true), null);

  const stored = await db.findMemoryForUser(memory.id, ALICE);
  assert.equal(stored.title, 'Private');
  assert.equal(stored.isFavorite, false);
});

test('createCategory and createTag require an existing owner', async () => {
  for (const userId of [undefined, '', randomUUID()]) {
    await assert.rejects(db.createCategory(makeCategory(userId)), isBadRequest);
    await assert.rejects(db.createTag(makeTag(userId)), isBadRequest);
  }
});

test('updateCategoryForUser and updateTagForUser cannot reassign ownership', async () => {
  const category = await db.createCategory(makeCategory(ALICE));
  const tag = await db.createTag(makeTag(ALICE));

  await assert.rejects(
    db.updateCategoryForUser(category.id, ALICE, { userId: BOB, name: 'Hijacked' }),
    isBadRequest,
  );
  await assert.rejects(
    db.updateTagForUser(tag.id, ALICE, { userId: BOB, name: 'Hijacked' }),
    isBadRequest,
  );

  const storedCategory = await db.findCategoryForUser(category.id, ALICE);
  const storedTag = await db.findTagForUser(tag.id, ALICE);
  assert.equal(storedCategory.userId, ALICE);
  assert.equal(storedCategory.name, category.name);
  assert.equal(storedTag.userId, ALICE);
  assert.equal(storedTag.name, tag.name);
});

test('category and tag reads and mutations are scoped to the owner', async () => {
  const category = await db.createCategory(makeCategory(ALICE));
  const tag = await db.createTag(makeTag(ALICE));

  assert.equal(await db.findCategoryForUser(category.id, BOB), null);
  assert.equal(await db.findTagForUser(tag.id, BOB), null);
  assert.equal(await db.findCategoryByName(BOB, category.name), null);
  assert.equal(await db.findTagByName(BOB, tag.name), null);
  assert.equal(await db.updateCategoryForUser(category.id, BOB, { name: 'Hijacked' }), null);
  assert.equal(await db.updateTagForUser(tag.id, BOB, { name: 'Hijacked' }), null);
  assert.equal(await db.deleteCategoryForUser(category.id, BOB), false);
  assert.equal(await db.deleteTagForUser(tag.id, BOB), false);

  assert.ok(await db.findCategoryByName(ALICE, category.name));
  assert.ok(await db.findTagByName(ALICE, tag.name));
  const storedCategory = await db.findCategoryForUser(category.id, ALICE);
  const storedTag = await db.findTagForUser(tag.id, ALICE);
  assert.equal(storedCategory.name, category.name);
  assert.equal(storedTag.name, tag.name);
});

test('list and count queries only return the requested owner rows', async () => {
  const aliceMemory = await db.createMemory(makeMemory({ userId: ALICE }));
  const bobMemory = await db.createMemory(makeMemory({ userId: BOB }));
  const aliceCategory = await db.createCategory(makeCategory(ALICE));
  const bobCategory = await db.createCategory(makeCategory(BOB));
  const aliceTag = await db.createTag(makeTag(ALICE));
  const bobTag = await db.createTag(makeTag(BOB));

  const aliceMemories = await db.listMemoriesByUser(ALICE);
  assert.ok(aliceMemories.every((memory) => memory.userId === ALICE));
  assert.ok(aliceMemories.some((memory) => memory.id === aliceMemory.id));
  assert.ok(!aliceMemories.some((memory) => memory.id === bobMemory.id));
  assert.equal(await db.countMemoriesByUser(ALICE), aliceMemories.length);

  const bobMemories = await db.listMemoriesByUser(BOB);
  assert.ok(bobMemories.every((memory) => memory.userId === BOB));
  assert.ok(!bobMemories.some((memory) => memory.id === aliceMemory.id));

  const aliceCategories = await db.listCategoriesByUser(ALICE);
  assert.ok(aliceCategories.every((category) => category.userId === ALICE));
  assert.ok(aliceCategories.some((category) => category.id === aliceCategory.id));
  assert.ok(!aliceCategories.some((category) => category.id === bobCategory.id));

  const aliceTags = await db.listTagsByUser(ALICE);
  assert.ok(aliceTags.every((tag) => tag.userId === ALICE));
  assert.ok(aliceTags.some((tag) => tag.id === aliceTag.id));
  assert.ok(!aliceTags.some((tag) => tag.id === bobTag.id));
});

test('deleteUser purges only that account data', async () => {
  const carol = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const dave = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  await seedUser(carol, 'Carol');
  await seedUser(dave, 'Dave');

  const carolMemory = await db.createMemory(makeMemory({ userId: carol }));
  await db.createCategory(makeCategory(carol));
  await db.createTag(makeTag(carol));
  const daveMemory = await db.createMemory(makeMemory({ userId: dave }));
  const daveCategory = await db.createCategory(makeCategory(dave));
  const daveTag = await db.createTag(makeTag(dave));

  assert.equal(await db.deleteUser(carol), true);

  assert.equal(await db.findUserById(carol), null);
  assert.equal(await db.findMemoryForUser(carolMemory.id, carol), null);
  assert.deepEqual(await db.listMemoriesByUser(carol), []);
  assert.deepEqual(await db.listCategoriesByUser(carol), []);
  assert.deepEqual(await db.listTagsByUser(carol), []);

  assert.ok(await db.findMemoryForUser(daveMemory.id, dave));
  assert.ok(await db.findCategoryForUser(daveCategory.id, dave));
  assert.ok(await db.findTagForUser(daveTag.id, dave));
});

test.after(async () => {
  await rm(dir, { recursive: true, force: true });
});
