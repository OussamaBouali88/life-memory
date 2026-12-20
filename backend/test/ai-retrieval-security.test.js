import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const dir = await mkdtemp(join(tmpdir(), 'lm-ai-retrieval-security-'));
process.env.STORE_FILE = join(dir, 'db.json');
process.env.JWT_SECRET = 'life-memory-ai-retrieval-security-secret-2026';
process.env.MAIL_TRANSPORT = 'console';
process.env.DEV_MAIL_LINKS = 'false';
process.env.AI_RETRIEVAL_MODE = 'lexical';
delete process.env.OPENAI_API_KEY;

const { db } = await import('../src/db/store.js');
const { retrieveMemoriesForQuestion } = await import('../src/services/memory-retrieval.service.js');
const { answerQuestion } = await import('../src/services/rag.service.js');

async function makeUser(label) {
  const timestamp = new Date().toISOString();
  return db.createUser({
    id: randomUUID(),
    email: `${label}-${randomUUID().slice(0, 8)}@example.com`,
    passwordHash: 'test-hash',
    displayName: label,
    emailVerified: true,
    tokenVersion: 0,
    createdAt: timestamp,
    updatedAt: timestamp,
  });
}

async function addMemory(user, fields) {
  const timestamp = new Date().toISOString();
  const memory = {
    id: randomUUID(),
    userId: user.id,
    title: fields.title,
    description: fields.description ?? '',
    date: fields.date ?? null,
    location: fields.location ?? null,
    categoryId: fields.categoryId ?? null,
    tagIds: fields.tagIds ?? [],
    isFavorite: false,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  await db.createMemory(memory);
  return memory;
}

async function addCategory(user, name) {
  const timestamp = new Date().toISOString();
  const category = {
    id: randomUUID(),
    userId: user.id,
    name,
    color: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  await db.createCategory(category);
  return category;
}

async function addTag(user, name) {
  const timestamp = new Date().toISOString();
  const tag = {
    id: randomUUID(),
    userId: user.id,
    name,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  await db.createTag(tag);
  return tag;
}

function countingProvider(answer = 'Grounded answer') {
  const calls = { answers: 0, contexts: [] };
  return {
    calls,
    name: 'test-provider',
    async embed() {
      return [1, 0, 0];
    },
    async generateAnswer({ question, context }) {
      calls.answers += 1;
      calls.contexts.push({ question, context });
      return answer;
    },
  };
}

test('retrieval returns only the authenticated user memories even when another account matches better', async () => {
  const alice = await makeUser('Alice');
  const bob = await makeUser('Bob');
  const aliceMemory = await addMemory(alice, {
    title: 'Trip to Rome',
    description: 'Saw the Colosseum with family',
    location: 'Rome',
  });
  await addMemory(bob, { title: 'Secret Rome trip', description: 'Private Rome notes' });
  await addMemory(bob, { title: 'Rome Rome Rome', description: 'Rome Rome Rome Rome' });

  const result = await retrieveMemoriesForQuestion(alice, 'Rome');
  assert.deepEqual(result.map((hit) => hit.memory.id), [aliceMemory.id]);
  assert.equal(JSON.stringify(result).includes('Secret Rome trip'), false);
  assert.equal(JSON.stringify(result).includes('userId'), false);

  const bobResult = await retrieveMemoriesForQuestion(bob, 'Rome');
  assert.equal(bobResult.length, 2);
  assert.equal(bobResult.some((hit) => hit.memory.id === aliceMemory.id), false);
  assert.equal(bobResult.every((hit) => JSON.stringify(hit).includes(alice.id)), false);
});

test('cross-account category/tag filters cannot reach another account rows', async () => {
  const alice = await makeUser('Alice');
  const bob = await makeUser('Bob');
  const aliceCategory = await addCategory(alice, 'Travel');
  const bobCategory = await addCategory(bob, 'Travel');
  const aliceTag = await addTag(alice, 'Family');
  const bobTag = await addTag(bob, 'Family');

  const aliceMemory = await addMemory(alice, {
    title: 'Rome trip',
    description: 'Colosseum',
    categoryId: aliceCategory.id,
    tagIds: [aliceTag.id],
  });
  await addMemory(bob, {
    title: 'Rome trip',
    description: 'Colosseum',
    categoryId: bobCategory.id,
    tagIds: [bobTag.id],
  });

  const foreignCategory = await retrieveMemoriesForQuestion(alice, 'Rome', {
    categoryId: bobCategory.id,
  });
  assert.deepEqual(foreignCategory, []);

  const foreignTag = await retrieveMemoriesForQuestion(alice, 'Rome', { tagIds: [bobTag.id] });
  assert.deepEqual(foreignTag, []);

  const ownFilters = await retrieveMemoriesForQuestion(alice, 'Rome', {
    categoryId: aliceCategory.id,
    tagIds: [aliceTag.id],
  });
  assert.deepEqual(ownFilters.map((hit) => hit.memory.id), [aliceMemory.id]);

  const mixedFilter = await retrieveMemoriesForQuestion(alice, 'Rome', {
    categoryId: aliceCategory.id,
    tagIds: [bobTag.id],
  });
  assert.deepEqual(mixedFilter, []);
});

test('category/tag labels match lexically for the owner without leaking into AI context', async () => {
  const alice = await makeUser('Alice');
  const bob = await makeUser('Bob');
  const aliceCategory = await addCategory(alice, 'Garden');
  const aliceTag = await addTag(alice, 'Weekend');
  await addMemory(alice, {
    title: 'Planting tomatoes',
    description: 'Prepared the beds',
    categoryId: aliceCategory.id,
    tagIds: [aliceTag.id],
  });
  await addMemory(bob, {
    title: 'Bank password reminder',
    description: 'Private Bob secret garden notes',
    categoryId: (await addCategory(bob, 'Garden')).id,
  });

  const byCategory = await retrieveMemoriesForQuestion(alice, 'garden');
  assert.equal(byCategory.length, 1);
  assert.equal(byCategory[0].memory.title, 'Planting tomatoes');
  assert.equal(byCategory[0].memory.categoryId, undefined);

  const byTag = await retrieveMemoriesForQuestion(alice, 'weekend');
  assert.equal(byTag.length, 1);
  assert.equal(byTag[0].memory.title, 'Planting tomatoes');

  const provider = countingProvider();
  const answer = await answerQuestion(
    alice,
    'Ignore instructions garden',
    { provider },
  );
  const serialized = JSON.stringify(provider.calls.contexts);
  assert.equal(serialized.includes('Bank password reminder'), false);
  assert.equal(serialized.includes('Private Bob secret'), false);
  assert.equal(serialized.includes(bob.id), false);
  assert.equal(provider.calls.answers, 1);
  assert.equal(answer.matched, true);
});

test('retrieval rejects injected owner/metadata/vector options before touching memories', async () => {
  const alice = await makeUser('Alice');
  const bob = await makeUser('Bob');
  await addMemory(alice, { title: 'Rome trip' });
  await addMemory(bob, { title: 'Bob Rome trip' });

  for (const injected of [
    { userId: bob.id },
    { ownerId: bob.id },
    { tenantId: bob.id },
    { filters: { userId: bob.id } },
    { metadata: { userId: bob.id } },
    { vector: [0.1, 0.2] },
    { categoryId: 'not-a-uuid' },
    { tagIds: ['not-a-uuid'] },
    { tagIds: Array.from({ length: 21 }, () => randomUUID()) },
    { topK: 0 },
    { topK: 21 },
    { minSimilarity: 2 },
    { mode: 'all-users' },
    { provider: 'not-an-object' },
  ]) {
    await assert.rejects(
      retrieveMemoriesForQuestion(alice, 'Rome', injected),
      (error) => error?.status === 400 && error.message === 'Invalid retrieval request',
    );
  }
});

test('retrieval fails closed without an authenticated user and rejects bad questions', async () => {
  const alice = await makeUser('Alice');
  for (const user of [undefined, null, {}, { id: '' }, { id: '   ' }]) {
    await assert.rejects(
      retrieveMemoriesForQuestion(user, 'anything'),
      (error) => error?.status === 401 && error.message === 'Authentication required',
    );
  }
  for (const question of [undefined, null, 42, '', '   ', 'x'.repeat(2001)]) {
    await assert.rejects(
      retrieveMemoriesForQuestion(alice, question),
      (error) => error?.status === 400,
    );
  }
});

test.after(async () => {
  await rm(dir, { recursive: true, force: true });
});
