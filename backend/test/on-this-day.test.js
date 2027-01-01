import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const dir = await mkdtemp(join(tmpdir(), 'lm-on-this-day-'));
process.env.STORE_FILE = join(dir, 'db.json');
process.env.MEDIA_STORAGE_DIR = join(dir, 'media');
process.env.JWT_SECRET = 'life-memory-on-this-day-test-secret-2026';
process.env.MAIL_TRANSPORT = 'console';
process.env.DEV_MAIL_LINKS = 'false';
process.env.AI_RETRIEVAL_MODE = 'lexical';
process.env.DATABASE_URL = '';
delete process.env.OPENAI_API_KEY;

const { db } = await import('../src/db/store.js');
const { signAccessToken } = await import('../src/lib/tokens.js');
const { getOnThisDay } = await import('../src/services/timeline.service.js');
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

test('on this day returns same month-day memories from earlier years only', async () => {
  const alice = await makeUser('on-this-day');
  const bob = await makeUser('on-this-day-other');
  const token = signAccessToken(alice);

  await seedMemory(alice.id, {
    title: '2025 evening',
    date: '2025-03-05T18:00:00.000Z',
    createdAt: '2025-03-05T18:05:00.000Z',
  });
  await seedMemory(alice.id, {
    title: '2025 morning',
    date: '2025-03-05T08:00:00.000Z',
    createdAt: '2025-03-05T08:05:00.000Z',
  });
  await seedMemory(alice.id, {
    title: '2024 saved without date',
    date: null,
    createdAt: '2024-03-05T12:00:00.000Z',
    secret: 'must-not-leak',
  });
  await seedMemory(alice.id, { title: '2024 other day', date: '2024-03-06T00:00:00.000Z' });
  await seedMemory(alice.id, { title: 'Current year', date: '2026-03-05T10:00:00.000Z' });
  await seedMemory(alice.id, { title: 'Future year', date: '2027-03-05T10:00:00.000Z' });
  await seedMemory(bob.id, { title: 'Foreign', date: '2025-03-05T10:00:00.000Z' });

  const response = await request('/on-this-day?date=2026-03-05', { token });
  assert.equal(response.status, 200);
  assert.equal(response.body.date, '2026-03-05');
  assert.equal(response.body.total, 3);
  assert.deepEqual(
    response.body.groups.map((group) => ({
      year: group.year,
      yearsAgo: group.yearsAgo,
      titles: group.memories.map((memory) => memory.title),
    })),
    [
      { year: 2025, yearsAgo: 1, titles: ['2025 evening', '2025 morning'] },
      { year: 2024, yearsAgo: 2, titles: ['2024 saved without date'] },
    ],
  );
  assert.equal('secret' in response.body.groups[1].memories[0], false);
  assert.equal(response.body.groups[0].memories[0].userId, alice.id);

  const none = await request('/on-this-day?date=2026-07-07', { token });
  assert.equal(none.status, 200);
  assert.deepEqual(none.body, { date: '2026-07-07', groups: [], total: 0 });
});

test('on this day matches leap day only in earlier leap years', async () => {
  const alice = await makeUser('on-this-day-leap');
  const token = signAccessToken(alice);

  await seedMemory(alice.id, { title: 'Leap 2020', date: '2020-02-29T10:00:00.000Z' });
  await seedMemory(alice.id, { title: 'Leap 2024', date: '2024-02-29T10:00:00.000Z' });
  await seedMemory(alice.id, { title: 'Not leap day', date: '2023-02-28T10:00:00.000Z' });

  const response = await request('/on-this-day?date=2024-02-29', { token });
  assert.equal(response.status, 200);
  assert.equal(response.body.total, 1);
  assert.equal(response.body.groups[0].year, 2020);
  assert.equal(response.body.groups[0].yearsAgo, 4);
  assert.equal(response.body.groups[0].memories[0].title, 'Leap 2020');
});

test('default date resolves to the server UTC today (injected clock)', async () => {
  const alice = await makeUser('on-this-day-default');
  const now = new Date('2026-03-05T15:30:00.000Z');

  const onThisDay = await getOnThisDay(alice, {}, { now });
  assert.equal(onThisDay.date, '2026-03-05');

  const token = signAccessToken(alice);
  const httpOnThisDay = await request('/on-this-day', { token });
  assert.equal(httpOnThisDay.status, 200);
  assert.match(httpOnThisDay.body.date, /^\d{4}-\d{2}-\d{2}$/);
});

test('on this day endpoint requires auth and validates the calendar date', async () => {
  const alice = await makeUser('on-this-day-validation');
  const token = signAccessToken(alice);

  for (const path of ['/on-this-day', '/on-this-day?date=2026-03-05']) {
    const response = await request(path);
    assert.equal(response.status, 401, path);
    assert.deepEqual(response.body, { error: 'Authentication required' });
  }

  for (const badDate of ['2026-02-30', '2026-13-01', '2025-1-1', 'today', '']) {
    const response = await request(
      `/on-this-day?date=${encodeURIComponent(badDate)}`,
      { token },
    );
    assert.equal(response.status, 400, `on-this-day date=${badDate}`);
    assert.equal(response.body.error, 'Validation failed');
  }
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});
