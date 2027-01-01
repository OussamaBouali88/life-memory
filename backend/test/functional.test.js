import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

/**
 * End-to-end functional suite (LM-281).
 *
 * Exercises the real Express app over HTTP against a temporary store and media
 * directory. Each test walks a complete user journey: registration/login,
 * memory CRUD, media uploads, search/filtering, chronological (timeline-style)
 * navigation, AI Q&A and statistics. No external services or network are used.
 */

const dir = await mkdtemp(join(tmpdir(), 'lm-functional-'));
process.env.NODE_ENV = 'test';
process.env.STORE_FILE = join(dir, 'db.json');
process.env.MEDIA_STORAGE_DIR = join(dir, 'media');
process.env.JWT_SECRET = 'life-memory-functional-test-secret-2026';
process.env.MAIL_TRANSPORT = 'console';
process.env.DEV_MAIL_LINKS = 'false';
process.env.AI_RETRIEVAL_MODE = 'lexical';
process.env.AI_RETRIEVAL_MIN_SIMILARITY = '0.15';
process.env.RATE_LIMIT_MAX = '5000';
process.env.AUTH_RATE_LIMIT_MAX = '5000';
delete process.env.OPENAI_API_KEY;
// Empty (not deleted) so dotenv does not load a real DATABASE_URL from backend/.env.
process.env.DATABASE_URL = '';

const { default: app } = await import('../src/app.js');

const server = app.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

async function request(path, { method = 'GET', token, body, cookie, headers = {} } = {}) {
  const isForm = body instanceof FormData;
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(body !== undefined && !isForm ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* empty or non-JSON body */
  }
  return { status: res.status, data, headers: res.headers };
}

async function registerUser(label) {
  const email = `${label}-${randomUUID().slice(0, 8)}@example.com`;
  const password = 'StrongPass123';
  const response = await request('/auth/register', {
    method: 'POST',
    body: { email, password, displayName: `${label} user` },
  });
  assert.equal(response.status, 201);
  const setCookie = response.headers.getSetCookie?.()[0] ?? response.headers.get('set-cookie') ?? '';
  return {
    email,
    password,
    token: response.data.tokens.accessToken,
    cookie: setCookie.split(';')[0],
    user: response.data.user,
  };
}

async function createMemory(token, overrides = {}) {
  const response = await request('/memories', {
    method: 'POST',
    token,
    body: { title: 'Untitled memory', ...overrides },
  });
  assert.equal(response.status, 201, JSON.stringify(response.data));
  return response.data.memory;
}

async function uploadPng(token, memoryId, fileName = 'photo.png') {
  const form = new FormData();
  form.append('file', new Blob([PNG], { type: 'image/png' }), fileName);
  return request(`/memories/${memoryId}/media`, { method: 'POST', token, body: form });
}

test('account journey: register, login, profile update, logout and session rejection', async () => {
  const account = await registerUser('journey');

  const me = await request('/auth/me', { token: account.token });
  assert.equal(me.status, 200);
  assert.equal(me.data.user.email, account.email);
  assert.equal(me.data.user.emailVerified, false);

  const updated = await request('/auth/me', {
    method: 'PATCH',
    token: account.token,
    body: { displayName: 'Journey Updated' },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.data.user.displayName, 'Journey Updated');

  // A fresh login issues a usable access token.
  const login = await request('/auth/login', {
    method: 'POST',
    body: { email: account.email.toUpperCase(), password: account.password },
  });
  assert.equal(login.status, 200);
  assert.ok(login.data.tokens.accessToken);

  const wrongPassword = await request('/auth/login', {
    method: 'POST',
    body: { email: account.email, password: 'WrongPassword123' },
  });
  assert.equal(wrongPassword.status, 401);

  const logout = await request('/auth/logout', {
    method: 'POST',
    token: login.data.tokens.accessToken,
    cookie: login.headers.getSetCookie?.()[0]?.split(';')[0] ?? '',
    body: {},
  });
  assert.equal(logout.status, 204);

  // The logged-out refresh cookie can no longer mint new sessions.
  const refreshCookie = login.headers.getSetCookie?.()[0]?.split(';')[0] ?? '';
  const refresh = await request('/auth/refresh', {
    method: 'POST',
    cookie: refreshCookie,
    body: {},
  });
  assert.equal(refresh.status, 401);

  const anonymous = await request('/memories');
  assert.equal(anonymous.status, 401);
});

test('memory journey: create, read, update, list, favorite, category/tag and delete', async () => {
  const { token } = await registerUser('memory');

  const categoryResponse = await request('/categories', {
    method: 'POST',
    token,
    body: { name: 'Journeys', color: '#3b82f6' },
  });
  assert.equal(categoryResponse.status, 201);
  const category = categoryResponse.data.category;

  const tagResponse = await request('/tags', {
    method: 'POST',
    token,
    body: { name: 'summer' },
  });
  assert.equal(tagResponse.status, 201);
  const tag = tagResponse.data.tag;

  const created = await createMemory(token, {
    title: 'Lisbon trip',
    description: 'Sunset at the miradouro with friends.',
    date: '2024-07-12',
    location: 'Lisbon, Portugal',
    categoryId: category.id,
    tagIds: [tag.id],
  });
  assert.equal(created.title, 'Lisbon trip');
  assert.equal(created.categoryId, category.id);
  assert.deepEqual(created.tagIds, [tag.id]);

  const fetched = await request(`/memories/${created.id}`, { token });
  assert.equal(fetched.status, 200);
  assert.equal(fetched.data.memory.title, 'Lisbon trip');

  const patched = await request(`/memories/${created.id}`, {
    method: 'PATCH',
    token,
    body: { title: 'Lisbon trip — day 3', location: 'Alfama' },
  });
  assert.equal(patched.status, 200);
  assert.equal(patched.data.memory.title, 'Lisbon trip — day 3');
  assert.equal(patched.data.memory.location, 'Alfama');

  const favorite = await request(`/favorites/${created.id}`, { method: 'PUT', token });
  assert.equal(favorite.status, 200);
  assert.equal(favorite.data.memory.isFavorite, true);

  const favoriteList = await request('/favorites', { token });
  assert.equal(favoriteList.status, 200);
  assert.deepEqual(favoriteList.data.memories.map((m) => m.id), [created.id]);

  const list = await request('/memories?page=1&limit=10', { token });
  assert.equal(list.status, 200);
  assert.equal(list.data.total, 1);
  assert.equal(list.data.memories[0].isFavorite, true);

  // Unfavorite and delete.
  const unfavorite = await request(`/favorites/${created.id}`, { method: 'DELETE', token });
  assert.equal(unfavorite.status, 200);
  assert.equal(unfavorite.data.memory.isFavorite, false);

  const deleted = await request(`/memories/${created.id}`, { method: 'DELETE', token });
  assert.equal(deleted.status, 204);
  const missing = await request(`/memories/${created.id}`, { token });
  assert.equal(missing.status, 404);
});

test('media journey: upload, list, stream and delete a private file', async () => {
  const { token } = await registerUser('media');
  const memory = await createMemory(token, { title: 'With photo' });

  const upload = await uploadPng(token, memory.id, 'sunset.png');
  assert.equal(upload.status, 201);
  assert.equal(upload.data.media.mimeType, 'image/png');
  assert.equal(upload.data.media.fileName, 'sunset.png');

  const listed = await request(`/memories/${memory.id}/media`, { token });
  assert.equal(listed.status, 200);
  assert.equal(listed.data.media.length, 1);

  const streamed = await fetch(`${base}/memories/${memory.id}/media/${upload.data.media.id}/file`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(streamed.status, 200);
  assert.equal(streamed.headers.get('content-type'), 'image/png');
  assert.equal(streamed.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(Buffer.from(await streamed.arrayBuffer()), PNG);

  // A rejected upload (spoofed extension/signature) leaves the list untouched.
  const badForm = new FormData();
  badForm.append('file', new Blob([Buffer.from('not a png')], { type: 'image/png' }), 'fake.png');
  const rejected = await request(`/memories/${memory.id}/media`, {
    method: 'POST',
    token,
    body: badForm,
  });
  assert.equal(rejected.status, 400);

  const anonymous = await fetch(`${base}/memories/${memory.id}/media/${upload.data.media.id}/file`);
  assert.equal(anonymous.status, 401);

  const removed = await request(`/memories/${memory.id}/media/${upload.data.media.id}`, {
    method: 'DELETE',
    token,
  });
  assert.equal(removed.status, 204);

  const empty = await request(`/memories/${memory.id}/media`, { token });
  assert.equal(empty.data.media.length, 0);
});

test('search and timeline-navigation journey: keyword, filters, sorting and pages', async () => {
  const { token } = await registerUser('search');

  const travel = (
    await request('/categories', { method: 'POST', token, body: { name: 'Voyages' } })
  ).data.category;
  const family = (
    await request('/categories', { method: 'POST', token, body: { name: 'Family dinners' } })
  ).data.category;
  const beach = (await request('/tags', { method: 'POST', token, body: { name: 'beach' } }))
    .data.tag;

  const rome = await createMemory(token, {
    title: 'Rome holiday',
    description: 'Walking around the Colosseum.',
    date: '2023-08-10',
    categoryId: travel.id,
    tagIds: [beach.id],
  });
  const lisbon = await createMemory(token, {
    title: 'Lisbon holiday',
    description: 'Tram ride and pastel de nata.',
    date: '2024-07-12',
    categoryId: travel.id,
    tagIds: [beach.id],
  });
  const familyDinner = await createMemory(token, {
    title: 'Family dinner',
    description: 'Grandma’s birthday.',
    date: '2025-01-20',
    categoryId: family.id,
  });
  const undated = await createMemory(token, { title: 'Undated thought', description: 'No date yet.' });
  await uploadPng(token, lisbon.id, 'tram.png');

  // Keyword search across title/description.
  const keyword = await request('/search?q=holiday&mode=keyword', { token });
  assert.equal(keyword.status, 200);
  assert.deepEqual(new Set(keyword.data.results.map((m) => m.id)), new Set([rome.id, lisbon.id]));

  // Exact keyword that only appears in a description.
  const description = await request('/search?q=Colosseum&mode=keyword', { token });
  assert.equal(description.status, 200);
  assert.deepEqual(description.data.results.map((m) => m.id), [rome.id]);

  // Natural-language query + date intent (LM-257).
  const natural = await request('/search?q=Lisbon%20holiday%202024&mode=natural', { token });
  assert.equal(natural.status, 200);
  assert.equal(natural.data.results[0].id, lisbon.id);

  // Category, tag, media-type and date-range filters.
  const byCategory = await request(`/search?categoryId=${family.id}`, { token });
  assert.deepEqual(byCategory.data.results.map((m) => m.title), ['Family dinner']);

  const byTag = await request(`/search?tagIds=${beach.id}&sort=oldest`, { token });
  assert.deepEqual(byTag.data.results.map((m) => m.id), [rome.id, lisbon.id]);

  const withImage = await request('/search?mediaType=image', { token });
  assert.deepEqual(withImage.data.results.map((m) => m.id), [lisbon.id]);

  const withoutMedia = await request('/search?mediaType=none', { token });
  assert.equal(withoutMedia.data.results.every((m) => m.id !== lisbon.id), true);

  const dateRange = await request('/search?dateFrom=2024-01-01&dateTo=2024-12-31', { token });
  assert.deepEqual(dateRange.data.results.map((m) => m.id), [lisbon.id]);

  // Timeline-style navigation: chronological ordering and drill-down by year.
  const chronological = await request('/search?sort=oldest', { token });
  assert.deepEqual(
    chronological.data.results.map((m) => m.id),
    [rome.id, lisbon.id, familyDinner.id, undated.id],
  );

  const year2023 = await request('/search?dateFrom=2023-01-01&dateTo=2023-12-31&sort=oldest', {
    token,
  });
  assert.deepEqual(year2023.data.results.map((m) => m.id), [rome.id]);

  // Pagination is account-scoped and reports a stable total.
  const page1 = await request('/search?sort=oldest&page=1&limit=2', { token });
  const page2 = await request('/search?sort=oldest&page=2&limit=2', { token });
  assert.equal(page1.data.total, 4);
  assert.equal(page1.data.results.length, 2);
  assert.equal(page2.data.results.length, 2);
  assert.equal(new Set([...page1.data.results, ...page2.data.results].map((m) => m.id)).size, 4);

  // Validation still applies to invalid filter input.
  const invalid = await request('/search?dateFrom=2024-12-31&dateTo=2024-01-01', { token });
  assert.equal(invalid.status, 400);
});

test('AI assistant + statistics journey: grounded Q&A and real aggregates', async () => {
  const { token } = await registerUser('assistant');

  const category = (
    await request('/categories', {
      method: 'POST',
      token,
      body: { name: 'Trips', color: '#10b981' },
    })
  ).data.category;

  const lisbon = await createMemory(token, {
    title: 'Trip to Lisbon',
    description: 'We watched the sunset from the castle and ate pastel de nata.',
    date: '2024-06-15',
    location: 'Lisbon',
    categoryId: category.id,
  });
  const rome = await createMemory(token, {
    title: 'Trip to Rome',
    description: 'Visited the Colosseum and the Trevi Fountain.',
    date: '2024-09-20',
    location: 'Rome',
    categoryId: category.id,
  });
  await request(`/favorites/${lisbon.id}`, { method: 'PUT', token });
  const upload = await uploadPng(token, rome.id, 'colosseum.png');
  assert.equal(upload.status, 201);

  // Ask the assistant a question about a saved memory.
  const conversation = await request('/conversations', {
    method: 'POST',
    token,
    body: { title: 'Travel questions' },
  });
  assert.equal(conversation.status, 201);
  const conversationId = conversation.data.conversation.id;

  const sent = await request(`/conversations/${conversationId}/messages`, {
    method: 'POST',
    token,
    body: { content: 'Where did I watch the sunset in Lisbon?' },
  });
  assert.equal(sent.status, 201);
  assert.equal(sent.data.message.role, 'user');
  assert.equal(sent.data.reply.role, 'assistant');
  assert.equal(sent.data.reply.matched, true);
  assert.ok(sent.data.reply.content.length > 0);
  assert.ok(sent.data.reply.sources.length >= 1);
  assert.equal(sent.data.reply.sources[0].title, 'Trip to Lisbon');

  const thread = await request(`/conversations/${conversationId}/messages`, { token });
  assert.equal(thread.status, 200);
  assert.deepEqual(thread.data.messages.map((m) => m.role), ['user', 'assistant']);

  // A question with no supporting memory gets an explicit no-match reply.
  const unknown = await request(`/conversations/${conversationId}/messages`, {
    method: 'POST',
    token,
    body: { content: 'Did I ever visit Antarctica?' },
  });
  assert.equal(unknown.status, 201);
  assert.equal(unknown.data.reply.matched, false);
  assert.deepEqual(unknown.data.reply.sources, []);

  // Statistics reflect the same real records.
  const stats = await request('/statistics', { token });
  assert.equal(stats.status, 200);
  assert.equal(stats.data.totalMemories, 2);
  assert.equal(stats.data.totalMedia, 1);
  assert.equal(stats.data.favorites, 1);
  assert.equal(stats.data.uncategorized, 0);
  assert.deepEqual(stats.data.topCategories, [
    { id: category.id, name: 'Trips', color: '#10b981', count: 2 },
  ]);
  assert.deepEqual(stats.data.monthlyActivity, [
    { month: '2024-06', count: 1 },
    { month: '2024-09', count: 1 },
  ]);
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});
