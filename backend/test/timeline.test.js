import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const dir = await mkdtemp(join(tmpdir(), 'lm-timeline-'));
process.env.STORE_FILE = join(dir, 'db.json');
process.env.MEDIA_STORAGE_DIR = join(dir, 'media');
process.env.JWT_SECRET = 'life-memory-timeline-test-secret-2026';
process.env.MAIL_TRANSPORT = 'console';
process.env.DEV_MAIL_LINKS = 'false';
process.env.AI_RETRIEVAL_MODE = 'lexical';
process.env.DATABASE_URL = '';
delete process.env.OPENAI_API_KEY;

const { db } = await import('../src/db/store.js');
const { signAccessToken } = await import('../src/lib/tokens.js');
const { default: app } = await import('../src/app.js');

const server = app.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;

async function makeUser(label) {
  const timestamp = new Date().toISOString();
  return db.createUser({
    id: randomUUID(),
    email: `${label}-${randomUUID().slice(0, 8)}@example.com`,
    passwordHash: 'test-hash',
    displayName: label,
    emailVerified: true,
    aiTrainingConsent: false,
    aiTrainingConsentAt: null,
    tokenVersion: 0,
    createdAt: timestamp,
    updatedAt: timestamp,
  });
}

function seedMemory(userId, { createdAt, ...overrides }) {
  const timestamp = createdAt ?? '2025-01-01T00:00:00.000Z';
  return db.createMemory({
    id: randomUUID(),
    userId,
    title: 'Untitled memory',
    description: '',
    date: null,
    location: null,
    categoryId: null,
    tagIds: [],
    isFavorite: false,
    createdAt: timestamp,
    updatedAt: timestamp,
    ...overrides,
  });
}

async function request(path, { token } = {}) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const response = await fetch(`${base}${path}`, { headers });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : undefined };
}

function titles(bucket) {
  return bucket.memories.map((memory) => memory.title);
}

test('day view returns only the selected day, newest first, with createdAt fallback', async () => {
  const alice = await makeUser('timeline-day');
  const bob = await makeUser('timeline-day-other');
  const token = signAccessToken(alice);

  await seedMemory(alice.id, {
    title: 'Morning coffee',
    date: '2025-03-05T00:00:00.000Z',
    createdAt: '2025-03-05T07:00:00.000Z',
  });
  await seedMemory(alice.id, {
    title: 'Evening concert',
    date: '2025-03-05T18:30:00.000Z',
    createdAt: '2025-03-05T19:00:00.000Z',
  });
  await seedMemory(alice.id, {
    title: 'Saved without a date',
    date: null,
    createdAt: '2025-03-05T12:00:00.000Z',
    secret: 'must-not-leak',
  });
  await seedMemory(alice.id, {
    title: 'Next day',
    date: '2025-03-06T00:00:00.000Z',
  });
  await seedMemory(bob.id, {
    title: 'Another account',
    date: '2025-03-05T10:00:00.000Z',
  });

  const response = await request('/timeline?date=2025-03-05', { token });
  assert.equal(response.status, 200);
  assert.equal(response.body.date, '2025-03-05');
  assert.deepEqual(response.body.period, { start: '2025-03-05', end: '2025-03-05' });
  assert.equal(response.body.total, 3);
  assert.equal(response.body.buckets.length, 1);

  const [bucket] = response.body.buckets;
  assert.equal(bucket.key, '2025-03-05');
  assert.equal(bucket.count, 3);
  // The evening memory sorts above morning-only dates, then the undated memory
  // falls back to its createdAt instant.
  assert.deepEqual(titles(bucket), ['Evening concert', 'Saved without a date', 'Morning coffee']);
  assert.equal('secret' in bucket.memories[0], false);
  assert.equal(bucket.memories[0].userId, alice.id);

  const empty = await request('/timeline?date=2025-03-07', { token });
  assert.equal(empty.status, 200);
  assert.equal(empty.body.total, 0);
  assert.equal(empty.body.buckets.length, 1);
  assert.deepEqual(empty.body.buckets[0].memories, []);
});

test('default date resolves to the server UTC today (injected clock)', async () => {
  const alice = await makeUser('timeline-default-date');
  const { getTimeline } = await import('../src/services/timeline.service.js');
  const now = new Date('2026-03-05T15:30:00.000Z');

  const timeline = await getTimeline(alice, {}, { now });
  assert.equal(timeline.date, '2026-03-05');
  assert.deepEqual(timeline.period, { start: '2026-03-05', end: '2026-03-05' });

  const token = signAccessToken(alice);
  const httpTimeline = await request('/timeline', { token });
  assert.equal(httpTimeline.status, 200);
  assert.match(httpTimeline.body.date, /^\d{4}-\d{2}-\d{2}$/);
});

test('timeline endpoint requires auth and validates the calendar date', async () => {
  const alice = await makeUser('timeline-validation');
  const token = signAccessToken(alice);

  for (const path of ['/timeline', '/timeline?date=2025-03-05']) {
    const response = await request(path);
    assert.equal(response.status, 401, path);
    assert.deepEqual(response.body, { error: 'Authentication required' });
  }

  for (const badDate of ['2026-02-30', '2026-13-01', '2025-1-1', 'today', '']) {
    const timelineResponse = await request(
      `/timeline?date=${encodeURIComponent(badDate)}`,
      { token },
    );
    assert.equal(timelineResponse.status, 400, `timeline date=${badDate}`);
    assert.equal(timelineResponse.body.error, 'Validation failed');
  }
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});
