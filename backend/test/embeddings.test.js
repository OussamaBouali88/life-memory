import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = await mkdtemp(join(tmpdir(), 'lm-embeddings-'));
process.env.STORE_FILE = join(dir, 'db.json');
process.env.JWT_SECRET = 'embeddings-test-secret-2026';
delete process.env.OPENAI_API_KEY;
process.env.DATABASE_URL = ''; // dotenv must not pick up the developer's real DB

const { embedAndStoreMemory, buildEmbeddingText, deleteStoredEmbedding, storeEmbedding } =
  await import('../src/services/embedding.service.js');

const memory = {
  id: randomUUID(),
  userId: randomUUID(),
  title: 'Trip to Lisbon',
  description: 'Walk by the river',
  date: '2024-07-14T00:00:00.000Z',
  location: 'Lisbon',
  categoryId: null,
  tagIds: [],
};

function fakePrisma(affected = 1) {
  const calls = [];
  return {
    calls,
    $executeRaw(strings, ...values) {
      calls.push({ sql: strings.join('?'), values });
      return Promise.resolve(affected);
    },
  };
}

const provider1536 = {
  name: 'test-provider',
  embed: async () => new Array(1536).fill(0.1),
};

test('embedding text uses only memory fields and owned labels', () => {
  const text = buildEmbeddingText(memory, { categoryName: 'Travel', tagNames: ['City'] });
  assert.match(text, /Trip to Lisbon/);
  assert.match(text, /Walk by the river/);
  assert.match(text, /Lisbon/);
  assert.match(text, /Travel/);
  assert.match(text, /City/);
});

test('embedAndStoreMemory is a no-op without DATABASE_URL', async () => {
  const result = await embedAndStoreMemory(memory, { provider: provider1536 });
  assert.deepEqual(result, { stored: false, reason: 'DATABASE_URL not configured' });
});

test('embedAndStoreMemory upserts a vector scoped to the memory owner', async () => {
  const prisma = fakePrisma();
  const result = await embedAndStoreMemory(memory, {
    provider: provider1536,
    prisma,
    labels: { categoryName: 'Travel', tagNames: [] },
  });

  assert.deepEqual(result, { stored: true, dimensions: 1536, model: 'test-provider-1536' });
  assert.equal(prisma.calls.length, 1);
  const { sql, values } = prisma.calls[0];
  assert.match(sql, /"memory_embeddings"/);
  assert.match(sql, /m\."user_id" = \?::uuid/);
  assert.match(sql, /ON CONFLICT \("memory_id"\) DO UPDATE/);
  assert.match(values[0], /^[0-9a-f-]{36}$/); // generated embedding row id
  assert.match(values[1], /^\[0\.1(,0\.1){1535}\]$/);
  assert.equal(values[2], 'test-provider-1536');
  assert.equal(values[3], memory.id);
  assert.equal(values[4], memory.userId);
});

test('a wrong-dimension embedding is skipped, never written', async () => {
  const prisma = fakePrisma();
  const result = await embedAndStoreMemory(memory, {
    provider: { name: 'offline', embed: async () => [0.1, 0.2, 0.3] },
    prisma,
    labels: {},
  });
  assert.equal(result.stored, false);
  assert.match(result.reason, /dimensions/);
  assert.equal(prisma.calls.length, 0);
});

test('a foreign memory insert returns stored:false', async () => {
  const prisma = fakePrisma(0);
  const result = await storeEmbedding(memory, {
    vector: new Array(1536).fill(0.1),
    model: 'test',
    prisma,
  });
  assert.equal(result.stored, false);
});

test('embedding cleanup is scoped to the owner', async () => {
  const prisma = fakePrisma(1);
  const result = await deleteStoredEmbedding(memory.id, memory.userId, { prisma });
  assert.deepEqual(result, { deleted: true });
  const { sql, values } = prisma.calls[0];
  assert.match(sql, /DELETE FROM "memory_embeddings"/);
  assert.match(sql, /m\."user_id" = \?::uuid/);
  assert.deepEqual(values, [memory.id, memory.userId]);
});

after(() => rm(dir, { recursive: true, force: true }));
