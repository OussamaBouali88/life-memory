import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = await mkdtemp(join(tmpdir(), 'lm-intent-'));
process.env.STORE_FILE = join(dir, 'db.json');
process.env.JWT_SECRET = 'intent-test-secret-2026';
process.env.AI_RETRIEVAL_MODE = 'lexical';
delete process.env.OPENAI_API_KEY;

const { db } = await import('../src/db/store.js');
const { HttpError } = await import('../src/lib/http-error.js');
const { parseDates, parseQuestionIntent, scoreDateMatch } = await import(
  '../src/services/query-intent.service.js'
);
const { answerQuestion } = await import('../src/services/rag.service.js');

const NOW = new Date('2026-12-21T12:00:00.000Z');

async function makeUser(label) {
  const user = {
    id: randomUUID(),
    email: `${label}-${randomUUID().slice(0, 8)}@example.com`,
    passwordHash: 'test',
    displayName: label,
    emailVerified: true,
    tokenVersion: 0,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
  };
  return db.createUser(user);
}

async function addCategory(userId, name) {
  return db.createCategory({
    id: randomUUID(), userId, name, color: null, isDefault: false,
    createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(),
  });
}

async function addTag(userId, name) {
  return db.createTag({
    id: randomUUID(), userId, name,
    createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(),
  });
}

test('parseDates handles explicit, month, year and relative references', () => {
  const dates = parseDates('In July 2024 I visited Porto, then in 2020 we went to Paris.', NOW);
  assert.ok(dates.some((d) => d.from === '2024-07-01' && d.to === '2024-07-31'));
  assert.ok(dates.some((d) => d.from === '2020-01-01' && d.to === '2020-12-31'));

  const iso = parseDates('Remember 2019-05-12', NOW);
  assert.deepEqual(iso[0], { from: '2019-05-12', to: '2019-05-12', label: '2019-05-12' });

  const relative = parseDates('What happened last week and yesterday?', NOW);
  assert.ok(relative.some((d) => d.label === 'last week'));
  assert.ok(relative.some((d) => d.from === '2026-12-20' && d.to === '2026-12-20'));
});

test('scoreDateMatch matches inclusive UTC ranges', () => {
  const dates = [{ from: '2024-07-01', to: '2024-07-31' }];
  assert.equal(scoreDateMatch({ date: '2024-07-14T00:00:00.000Z' }, dates), 1);
  assert.equal(scoreDateMatch({ date: '2024-08-01T00:00:00.000Z' }, dates), 0);
  assert.equal(scoreDateMatch({ date: null }, dates), 0);
});

test('parseQuestionIntent only uses the asking user labels and extracts keywords', async () => {
  const alice = await makeUser('intent-alice');
  const bob = await makeUser('intent-bob');
  const travel = await addCategory(alice.id, 'Travel');
  const beach = await addTag(alice.id, 'Beach');
  await addCategory(bob.id, 'Secret Club');

  const intent = await parseQuestionIntent(
    alice,
    'Which travel and beach memories from July 2024 were fun?',
    { now: NOW },
  );

  assert.deepEqual(intent.categories, [{ id: travel.id, name: 'Travel' }]);
  assert.deepEqual(intent.tags, [{ id: beach.id, name: 'Beach' }]);
  assert.deepEqual(intent.filters, { categoryId: travel.id, tagIds: [beach.id] });
  assert.ok(intent.dates.some((d) => d.from === '2024-07-01'));
  assert.ok(intent.keywords.includes('fun'));
  assert.ok(!intent.keywords.includes('beach'));
  assert.ok(!JSON.stringify(intent).includes('Secret'));
});

test('parseQuestionIntent fails closed for anonymous or empty questions', async () => {
  const user = await makeUser('intent-guard');
  await assert.rejects(
    () => parseQuestionIntent(null, 'anything'),
    (error) => error instanceof HttpError && error.status === 401,
  );
  await assert.rejects(
    () => parseQuestionIntent(user, '  '),
    (error) => error instanceof HttpError && error.status === 400,
  );
});

test('answerQuestion exposes the processed question intent', async () => {
  const user = await makeUser('intent-rag');
  await addCategory(user.id, 'Travel');
  const timestamp = NOW.toISOString();
  await db.createMemory({
    id: randomUUID(), userId: user.id, title: 'Porto trip', description: 'Beach walk',
    date: '2024-07-14T00:00:00.000Z', location: 'Porto', categoryId: null, tagIds: [],
    isFavorite: false, createdAt: timestamp, updatedAt: timestamp,
  });

  const provider = {
    name: 'test-provider',
    embed: async () => [1, 0],
    generateAnswer: async () => 'You walked on the beach in Porto.',
  };
  const result = await answerQuestion(user, 'Travel memories from July 2024', {
    provider,
    intent: await parseQuestionIntent(user, 'Travel memories from July 2024', { now: NOW }),
  });

  assert.equal(result.matched, true);
  assert.equal(result.intent.categories[0].name, 'Travel');
  assert.ok(result.intent.dates.some((d) => d.from === '2024-07-01'));
});

after(() => rm(dir, { recursive: true, force: true }));
