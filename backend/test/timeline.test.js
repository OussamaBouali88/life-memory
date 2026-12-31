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

  const response = await request('/timeline?view=day&date=2025-03-05', { token });
  assert.equal(response.status, 200);
  assert.equal(response.body.view, 'day');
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

  const empty = await request('/timeline?view=day&date=2025-03-07', { token });
  assert.equal(empty.status, 200);
  assert.equal(empty.body.total, 0);
  assert.equal(empty.body.buckets.length, 1);
  assert.deepEqual(empty.body.buckets[0].memories, []);
});

test('week view uses Monday-to-Sunday buckets and excludes neighbouring weeks', async () => {
  const alice = await makeUser('timeline-week');
  const token = signAccessToken(alice);

  await seedMemory(alice.id, { title: 'Previous Sunday', date: '2025-03-02T00:00:00.000Z' });
  await seedMemory(alice.id, { title: 'Monday', date: '2025-03-03T09:00:00.000Z' });
  await seedMemory(alice.id, { title: 'Wednesday later', date: '2025-03-05T16:00:00.000Z' });
  await seedMemory(alice.id, { title: 'Wednesday morning', date: '2025-03-05T08:00:00.000Z' });
  await seedMemory(alice.id, {
    title: 'Thursday saved',
    date: null,
    createdAt: '2025-03-06T12:00:00.000Z',
  });
  await seedMemory(alice.id, { title: 'Sunday night', date: '2025-03-09T23:00:00.000Z' });
  await seedMemory(alice.id, { title: 'Next Monday', date: '2025-03-10T00:00:00.000Z' });

  const response = await request('/timeline?view=week&date=2025-03-05', { token });
  assert.equal(response.status, 200);
  assert.equal(response.body.view, 'week');
  assert.deepEqual(response.body.period, { start: '2025-03-03', end: '2025-03-09' });
  assert.equal(response.body.buckets.length, 7);
  assert.deepEqual(
    response.body.buckets.map((bucket) => bucket.key),
    [
      '2025-03-03',
      '2025-03-04',
      '2025-03-05',
      '2025-03-06',
      '2025-03-07',
      '2025-03-08',
      '2025-03-09',
    ],
  );
  const byKey = new Map(response.body.buckets.map((bucket) => [bucket.key, bucket]));
  assert.deepEqual(titles(byKey.get('2025-03-03')), ['Monday']);
  assert.deepEqual(titles(byKey.get('2025-03-05')), ['Wednesday later', 'Wednesday morning']);
  assert.deepEqual(titles(byKey.get('2025-03-06')), ['Thursday saved']);
  assert.deepEqual(titles(byKey.get('2025-03-09')), ['Sunday night']);
  assert.equal(byKey.get('2025-03-04').count, 0);
  assert.equal(response.body.total, 5);
});

test('week view crosses month and year boundaries', async () => {
  const alice = await makeUser('timeline-week-year');
  const token = signAccessToken(alice);

  await seedMemory(alice.id, { title: 'Monday 30th', date: '2024-12-30T10:00:00.000Z' });
  await seedMemory(alice.id, { title: 'New Year Eve', date: '2024-12-31T10:00:00.000Z' });
  await seedMemory(alice.id, { title: 'First sunrise', date: '2025-01-01T07:00:00.000Z' });
  await seedMemory(alice.id, { title: 'Sunday 5th', date: '2025-01-05T20:00:00.000Z' });
  await seedMemory(alice.id, { title: 'Following Monday', date: '2025-01-06T00:00:00.000Z' });

  const response = await request('/timeline?view=week&date=2024-12-31', { token });
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.period, { start: '2024-12-30', end: '2025-01-05' });
  assert.equal(response.body.total, 4);
  assert.equal(response.body.buckets.length, 7);
  assert.deepEqual(
    response.body.buckets.map((bucket) => bucket.key),
    [
      '2024-12-30',
      '2024-12-31',
      '2025-01-01',
      '2025-01-02',
      '2025-01-03',
      '2025-01-04',
      '2025-01-05',
    ],
  );
});

test('month view buckets every day, including leap-day February', async () => {
  const alice = await makeUser('timeline-month');
  const token = signAccessToken(alice);

  await seedMemory(alice.id, { title: 'January tail', date: '2024-01-31T00:00:00.000Z' });
  await seedMemory(alice.id, { title: 'Leap day', date: '2024-02-29T12:00:00.000Z' });
  await seedMemory(alice.id, { title: 'March start', date: '2024-03-01T00:00:00.000Z' });

  const leap = await request('/timeline?view=month&date=2024-02-15', { token });
  assert.equal(leap.status, 200);
  assert.deepEqual(leap.body.period, { start: '2024-02-01', end: '2024-02-29' });
  assert.equal(leap.body.buckets.length, 29);
  assert.equal(leap.body.buckets[0].key, '2024-02-01');
  assert.equal(leap.body.buckets.at(-1).key, '2024-02-29');
  assert.equal(leap.body.total, 1);
  assert.deepEqual(titles(leap.body.buckets.at(-1)), ['Leap day']);

  const nonLeap = await request('/timeline?view=month&date=2025-02-10', { token });
  assert.equal(nonLeap.status, 200);
  assert.deepEqual(nonLeap.body.period, { start: '2025-02-01', end: '2025-02-28' });
  assert.equal(nonLeap.body.buckets.length, 28);
  assert.equal(nonLeap.body.total, 0);
});

test('year view returns twelve month buckets and separates years cleanly', async () => {
  const alice = await makeUser('timeline-year');
  const bob = await makeUser('timeline-year-other');
  const token = signAccessToken(alice);

  await seedMemory(alice.id, { title: 'Last year', date: '2024-12-31T23:00:00.000Z' });
  await seedMemory(alice.id, { title: 'New Year', date: '2025-01-01T08:00:00.000Z' });
  await seedMemory(alice.id, { title: 'Saved in March', createdAt: '2025-03-15T10:00:00.000Z' });
  await seedMemory(alice.id, { title: 'Year end', date: '2025-12-31T18:00:00.000Z' });
  await seedMemory(bob.id, { title: 'Other account', date: '2025-06-01T00:00:00.000Z' });

  const response = await request('/timeline?view=year&date=2025-06-15', { token });
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.period, { start: '2025-01-01', end: '2025-12-31' });
  assert.equal(response.body.buckets.length, 12);
  assert.deepEqual(
    response.body.buckets.map((bucket) => bucket.key),
    [
      '2025-01',
      '2025-02',
      '2025-03',
      '2025-04',
      '2025-05',
      '2025-06',
      '2025-07',
      '2025-08',
      '2025-09',
      '2025-10',
      '2025-11',
      '2025-12',
    ],
  );
  const byKey = new Map(response.body.buckets.map((bucket) => [bucket.key, bucket]));
  assert.equal(byKey.get('2025-02').end, '2025-02-28');
  assert.deepEqual(titles(byKey.get('2025-01')), ['New Year']);
  assert.deepEqual(titles(byKey.get('2025-03')), ['Saved in March']);
  assert.deepEqual(titles(byKey.get('2025-12')), ['Year end']);
  assert.equal(response.body.total, 3);
});

test('years index lists years with memories, newest first', async () => {
  const alice = await makeUser('timeline-years');
  const bob = await makeUser('timeline-years-other');
  const token = signAccessToken(alice);

  await seedMemory(alice.id, { title: 'Older', date: '2023-07-04T00:00:00.000Z' });
  await seedMemory(alice.id, { title: '2024 one', date: '2024-01-10T00:00:00.000Z' });
  await seedMemory(alice.id, { title: '2024 two', date: '2024-05-20T00:00:00.000Z' });
  await seedMemory(alice.id, { title: 'Saved 2021', createdAt: '2021-09-09T09:00:00.000Z' });
  await seedMemory(bob.id, { title: 'Foreign', date: '2022-02-02T00:00:00.000Z' });

  const response = await request('/timeline/years', { token });
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, {
    years: [
      { year: 2024, count: 2 },
      { year: 2023, count: 1 },
      { year: 2021, count: 1 },
    ],
  });

  const empty = await makeUser('timeline-years-empty');
  const emptyResponse = await request('/timeline/years', { token: signAccessToken(empty) });
  assert.equal(emptyResponse.status, 200);
  assert.deepEqual(emptyResponse.body, { years: [] });
});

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
  const alice = await makeUser('timeline-default-date');
  const { getOnThisDay, getTimeline } = await import('../src/services/timeline.service.js');
  const now = new Date('2026-03-05T15:30:00.000Z');

  const timeline = await getTimeline(alice, { view: 'day' }, { now });
  assert.equal(timeline.date, '2026-03-05');
  assert.deepEqual(timeline.period, { start: '2026-03-05', end: '2026-03-05' });
  assert.equal(timeline.view, 'day');

  const onThisDay = await getOnThisDay(alice, {}, { now });
  assert.equal(onThisDay.date, '2026-03-05');

  const token = signAccessToken(alice);
  const httpTimeline = await request('/timeline', { token });
  assert.equal(httpTimeline.status, 200);
  assert.equal(httpTimeline.body.view, 'day');
  assert.match(httpTimeline.body.date, /^\d{4}-\d{2}-\d{2}$/);

  const httpOnThisDay = await request('/on-this-day', { token });
  assert.equal(httpOnThisDay.status, 200);
  assert.match(httpOnThisDay.body.date, /^\d{4}-\d{2}-\d{2}$/);
});

test('timeline endpoints require auth and validate view and calendar dates', async () => {
  const alice = await makeUser('timeline-validation');
  const token = signAccessToken(alice);

  for (const path of ['/timeline', '/timeline?view=week', '/timeline/years', '/on-this-day']) {
    const response = await request(path);
    assert.equal(response.status, 401, path);
    assert.deepEqual(response.body, { error: 'Authentication required' });
  }

  const badView = await request('/timeline?view=decade', { token });
  assert.equal(badView.status, 400);
  assert.equal(badView.body.error, 'Validation failed');
  assert.equal(badView.body.issues[0].field, 'view');

  for (const badDate of ['2026-02-30', '2026-13-01', '2025-1-1', 'today', '']) {
    const timelineResponse = await request(
      `/timeline?view=day&date=${encodeURIComponent(badDate)}`,
      { token },
    );
    assert.equal(timelineResponse.status, 400, `timeline date=${badDate}`);
    assert.equal(timelineResponse.body.error, 'Validation failed');

    const onThisDayResponse = await request(
      `/on-this-day?date=${encodeURIComponent(badDate)}`,
      { token },
    );
    assert.equal(onThisDayResponse.status, 400, `on-this-day date=${badDate}`);
    assert.equal(onThisDayResponse.body.error, 'Validation failed');
  }
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});
