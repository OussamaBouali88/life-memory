import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { HttpError } from '../src/lib/http-error.js';

// Isolate this file's store and JWT secret before importing modules that read env.
const dir = await mkdtemp(join(tmpdir(), 'lm-ai-privacy-'));
process.env.STORE_FILE = join(dir, 'db.json');
process.env.JWT_SECRET = 'life-memory-ai-privacy-test-secret-2026';
process.env.MAIL_TRANSPORT = 'console';
process.env.DEV_MAIL_LINKS = 'false';

const { db } = await import('../src/db/store.js');
const { signAccessToken } = await import('../src/lib/tokens.js');
const privacy = await import('../src/services/ai-privacy.service.js');
const { default: app } = await import('../src/app.js');

const server = app.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;

async function makeUser(label) {
  return db.createUser({
    id: randomUUID(),
    email: `${label}-${randomUUID().slice(0, 8)}@example.com`,
    passwordHash: 'test-hash',
    displayName: label,
    emailVerified: true,
    aiTrainingConsent: false,
    aiTrainingConsentAt: null,
    tokenVersion: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
}

function makeMemory(userId, overrides = {}) {
  const timestamp = '2026-01-01T00:00:00.000Z';
  return {
    id: randomUUID(),
    userId,
    title: 'Private memory',
    description: 'Only for its owner',
    date: timestamp,
    location: 'Home',
    categoryId: null,
    tagIds: [],
    isFavorite: true,
    createdAt: timestamp,
    updatedAt: timestamp,
    ...overrides,
  };
}

async function call(path, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${base}${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : undefined };
}

test('new accounts start with training consent off and the privacy API requires auth', async () => {
  const alice = await makeUser('alice');
  const token = signAccessToken(alice);

  for (const [method, body] of [
    ['GET', undefined],
    ['PUT', { aiTrainingConsent: true }],
  ]) {
    const response = await call('/privacy/ai', { method, body });
    assert.equal(response.status, 401);
    assert.deepEqual(response.body, { error: 'Authentication required' });
  }

  const settings = await call('/privacy/ai', { token });
  assert.equal(settings.status, 200);
  assert.deepEqual(settings.body, {
    aiPrivacy: { aiTrainingConsent: false, aiTrainingConsentAt: null },
  });
});

test('explicit opt-in records consent, is idempotent and can be withdrawn', async () => {
  const user = await makeUser('carol');
  const token = signAccessToken(user);

  const granted = await call('/privacy/ai', {
    method: 'PUT',
    token,
    body: { aiTrainingConsent: true },
  });
  assert.equal(granted.status, 200);
  assert.equal(granted.body.aiPrivacy.aiTrainingConsent, true);
  const firstConsentAt = granted.body.aiPrivacy.aiTrainingConsentAt;
  assert.ok(Number.isFinite(Date.parse(firstConsentAt)));

  const stored = await db.findUserById(user.id);
  assert.equal(stored.aiTrainingConsent, true);
  assert.equal(stored.aiTrainingConsentAt, firstConsentAt);
  assert.equal(privacy.hasAiTrainingConsent(stored), true);

  const repeated = await call('/privacy/ai', {
    method: 'PUT',
    token,
    body: { aiTrainingConsent: true },
  });
  assert.equal(repeated.status, 200);
  assert.equal(repeated.body.aiPrivacy.aiTrainingConsentAt, firstConsentAt);

  const withdrawn = await call('/privacy/ai', {
    method: 'PUT',
    token,
    body: { aiTrainingConsent: false },
  });
  assert.equal(withdrawn.status, 200);
  assert.deepEqual(withdrawn.body, {
    aiPrivacy: { aiTrainingConsent: false, aiTrainingConsentAt: null },
  });
  assert.equal((await db.findUserById(user.id)).aiTrainingConsent, false);

  // A fresh opt-in after withdrawal records a new timestamp instead of reusing
  // the old one. Seed an old value so the assertion does not depend on clock ticks.
  await db.updateUser(user.id, { aiTrainingConsentAt: '2020-01-01T00:00:00.000Z' });
  const regranted = await call('/privacy/ai', {
    method: 'PUT',
    token,
    body: { aiTrainingConsent: true },
  });
  assert.equal(regranted.status, 200);
  assert.ok(
    Date.parse(regranted.body.aiPrivacy.aiTrainingConsentAt) > Date.parse('2020-01-01T00:00:00.000Z'),
  );
});

test('consent updates reject malformed or over-posted bodies', async () => {
  const user = await makeUser('dave');
  const other = await makeUser('erin');
  const token = signAccessToken(user);

  for (const body of [
    {},
    { aiTrainingConsent: 'true' },
    { aiTrainingConsent: 1 },
    { aiTrainingConsent: null },
    { aiTrainingConsent: true, userId: other.id },
  ]) {
    const response = await call('/privacy/ai', { method: 'PUT', token, body });
    assert.equal(response.status, 400, `expected 400 for ${JSON.stringify(body)}`);
    assert.equal(response.body.error, 'Validation failed');
  }

  const stored = await db.findUserById(user.id);
  assert.equal(stored.aiTrainingConsent, false);
  assert.equal(stored.aiTrainingConsentAt, null);
});

test('consent is scoped to the account that granted it', async () => {
  const alice = await makeUser('alice-scope');
  const bob = await makeUser('bob-scope');
  const aliceToken = signAccessToken(alice);
  const bobToken = signAccessToken(bob);

  const granted = await call('/privacy/ai', {
    method: 'PUT',
    token: aliceToken,
    body: { aiTrainingConsent: true },
  });
  assert.equal(granted.status, 200);

  const bobSettings = await call('/privacy/ai', { token: bobToken });
  assert.equal(bobSettings.status, 200);
  assert.deepEqual(bobSettings.body, {
    aiPrivacy: { aiTrainingConsent: false, aiTrainingConsentAt: null },
  });

  const bobMemory = makeMemory(bob.id);
  const freshBob = await db.findUserById(bob.id);
  assert.throws(
    () =>
      privacy.selectMemoriesForAi(freshBob, [bobMemory], {
        purpose: privacy.AI_PURPOSES.TRAINING,
      }),
    (error) =>
      error instanceof HttpError &&
      error.status === 403 &&
      error.details?.code === 'AI_TRAINING_CONSENT_REQUIRED',
  );
});

test('answering a request only sends the owner their minimised memories', async () => {
  const alice = await makeUser('alice-answer');
  const bob = await makeUser('bob-answer');
  const aliceMemory = makeMemory(alice.id, { title: 'Alice memory' });
  const bobMemory = makeMemory(bob.id, { title: 'Bob memory' });
  const sparseMemory = makeMemory(alice.id, {
    title: 'Sparse memory',
    description: undefined,
    date: null,
    location: undefined,
  });

  const selected = privacy.selectMemoriesForAi(alice, [bobMemory, aliceMemory, sparseMemory]);
  assert.equal(selected.length, 2);
  assert.deepEqual(
    selected.map((memory) => memory.id),
    [aliceMemory.id, sparseMemory.id],
  );
  assert.deepEqual(Object.keys(selected[0]).sort(), [
    'date',
    'description',
    'id',
    'location',
    'title',
  ]);
  assert.equal(selected[0].userId, undefined);
  assert.equal(selected[0].isFavorite, undefined);
  assert.deepEqual(selected[1], {
    id: sparseMemory.id,
    title: 'Sparse memory',
    description: '',
    date: null,
    location: null,
  });

  const limited = privacy.buildAiContext(
    alice,
    [bobMemory, aliceMemory, sparseMemory],
    { limit: 1 },
  );
  assert.equal(limited.length, 1);
  assert.equal(limited[0].id, aliceMemory.id);

  assert.deepEqual(privacy.assertMemoriesOwned(alice, [aliceMemory]), [aliceMemory]);
  assert.throws(
    () => privacy.assertMemoriesOwned(alice, [aliceMemory, bobMemory]),
    (error) => error instanceof HttpError && error.status === 404 && error.details?.code === 'NOT_FOUND',
  );
});

test('training on private memories requires explicit, recorded consent', async () => {
  const alice = await makeUser('alice-training');
  const bob = await makeUser('bob-training');
  const aliceMemory = makeMemory(alice.id, { title: 'Alice training memory' });
  const bobMemory = makeMemory(bob.id, { title: 'Bob training memory' });

  const withoutConsent = (error) =>
    error instanceof HttpError &&
    error.status === 403 &&
    error.details?.code === 'AI_TRAINING_CONSENT_REQUIRED';

  assert.throws(
    () =>
      privacy.selectMemoriesForAi(alice, [aliceMemory], {
        purpose: privacy.AI_PURPOSES.TRAINING,
      }),
    withoutConsent,
  );
  assert.throws(
    () =>
      privacy.buildAiContext(alice, [aliceMemory], {
        purpose: privacy.AI_PURPOSES.TRAINING,
      }),
    withoutConsent,
  );

  // A truthy flag without the recorded timestamp (or vice versa) is not consent.
  assert.throws(
    () =>
      privacy.selectMemoriesForAi(
        { id: alice.id, aiTrainingConsent: true },
        [aliceMemory],
        { purpose: privacy.AI_PURPOSES.TRAINING },
      ),
    withoutConsent,
  );
  assert.throws(
    () =>
      privacy.selectMemoriesForAi(
        { id: alice.id, aiTrainingConsentAt: new Date().toISOString() },
        [aliceMemory],
        { purpose: privacy.AI_PURPOSES.TRAINING },
      ),
    withoutConsent,
  );

  await privacy.updateAiPrivacySettings(alice, { aiTrainingConsent: true });
  const consentedAlice = await db.findUserById(alice.id);
  const trainingSet = privacy.selectMemoriesForAi(
    consentedAlice,
    [bobMemory, aliceMemory],
    { purpose: privacy.AI_PURPOSES.TRAINING },
  );

  assert.equal(trainingSet.length, 1);
  assert.equal(trainingSet[0].id, aliceMemory.id);
  assert.equal(trainingSet[0].userId, undefined);
  assert.equal(trainingSet[0].description, 'Only for its owner');

  const freshBob = await db.findUserById(bob.id);
  assert.throws(
    () =>
      privacy.selectMemoriesForAi(freshBob, [bobMemory], {
        purpose: privacy.AI_PURPOSES.TRAINING,
      }),
    withoutConsent,
  );
});

test('AI privacy helpers fail closed on missing identity and invalid input', async () => {
  const user = await makeUser('frank');
  const memory = makeMemory(user.id);

  assert.throws(
    () => privacy.getAiPrivacySettings(null),
    (error) => error instanceof HttpError && error.status === 401,
  );
  assert.throws(
    () => privacy.assertMemoriesOwned(null, [memory]),
    (error) => error instanceof HttpError && error.status === 401,
  );
  assert.throws(
    () => privacy.selectMemoriesForAi(null, [memory]),
    (error) => error instanceof HttpError && error.status === 401,
  );

  assert.throws(
    () => privacy.selectMemoriesForAi(user, 'not-an-array'),
    (error) => error instanceof HttpError && error.status === 400,
  );
  assert.throws(
    () => privacy.selectMemoriesForAi(user, [memory], { purpose: 'marketing' }),
    (error) => error instanceof HttpError && error.status === 400,
  );
  for (const limit of [0, -1, 1.5, 51]) {
    assert.throws(
      () => privacy.buildAiContext(user, [memory], { limit }),
      (error) => error instanceof HttpError && error.status === 400,
    );
  }

  await assert.rejects(
    privacy.updateAiPrivacySettings({ id: randomUUID() }, { aiTrainingConsent: true }),
    (error) => error instanceof HttpError && error.status === 404,
  );
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});
