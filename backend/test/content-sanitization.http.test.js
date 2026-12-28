import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const dir = await mkdtemp(join(tmpdir(), 'lm-sanitization-'));
process.env.STORE_FILE = join(dir, 'db.json');
process.env.JWT_SECRET = 'life-memory-sanitization-test-secret-2026';
process.env.MAIL_TRANSPORT = 'console';
process.env.DEV_MAIL_LINKS = 'false';
process.env.DATABASE_URL = '';
process.env.AI_RETRIEVAL_MODE = 'lexical';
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
  return {
    status: response.status,
    headers: response.headers,
    body: text ? JSON.parse(text) : undefined,
  };
}

test('memory title, description, notes and location are sanitized on create, read and update', async () => {
  const user = await makeUser('memory-owner');
  const token = signAccessToken(user);

  const created = await call('/memories', {
    method: 'POST',
    token,
    body: {
      title: '<script>alert("xss")</script>Summer <b>Trip</b>',
      description:
        '<img src=x onerror=alert(1)>Day 1\n<script>steal()</script>Swim &amp; fun',
      location: '<svg onload=alert(1)>Lisbon\u0000',
    },
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.memory.title, 'Summer Trip');
  assert.equal(created.body.memory.description, 'Day 1\nSwim & fun');
  assert.equal(created.body.memory.location, 'Lisbon');
  assert.doesNotMatch(JSON.stringify(created.body), /<script|<img|<svg|onerror|onload/i);

  const id = created.body.memory.id;
  const fetched = await call(`/memories/${id}`, { token });
  assert.equal(fetched.status, 200);
  assert.equal(fetched.body.memory.title, 'Summer Trip');
  assert.equal(fetched.body.memory.description, 'Day 1\nSwim & fun');
  assert.equal(fetched.body.memory.location, 'Lisbon');

  const listed = await call('/memories', { token });
  assert.equal(listed.status, 200);
  assert.equal(listed.body.memories[0].title, 'Summer Trip');

  const updated = await call(`/memories/${id}`, {
    method: 'PATCH',
    token,
    body: {
      title: '<iframe src="https://evil.example"></iframe>Updated',
      description: '&#60;b&#62;Bold&#60;/b&#62; & more',
    },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.memory.title, 'Updated');
  assert.equal(updated.body.memory.description, 'Bold & more');

  for (const [method, target, body] of [
    ['POST', '/memories', { title: '<script></script>' }],
    ['POST', '/memories', { title: '<b></b>' }],
    ['PATCH', `/memories/${id}`, { title: '<iframe></iframe>' }],
  ]) {
    const rejected = await call(target, { method, token, body });
    assert.equal(rejected.status, 400, JSON.stringify(body));
    assert.equal(rejected.body.error, 'Validation failed');
  }

  const stored = await db.findMemoryForUser(id, user.id);
  assert.equal(stored.title, 'Updated');
  assert.equal(stored.description, 'Bold & more');
});

test('category, tag, conversation and message text is sanitized at the API boundary', async () => {
  const user = await makeUser('content-owner');
  const token = signAccessToken(user);

  const category = await call('/categories', {
    method: 'POST',
    token,
    body: { name: '<b>Work</b>', color: '#3b82f6' },
  });
  assert.equal(category.status, 201);
  assert.equal(category.body.category.name, 'Work');

  const categoryUpdate = await call(`/categories/${category.body.category.id}`, {
    method: 'PATCH',
    token,
    body: { name: '<i>Travel</i>' },
  });
  assert.equal(categoryUpdate.status, 200);
  assert.equal(categoryUpdate.body.category.name, 'Travel');

  const tag = await call('/tags', {
    method: 'POST',
    token,
    body: { name: '<u>urgent</u>' },
  });
  assert.equal(tag.status, 201);
  assert.equal(tag.body.tag.name, 'urgent');

  const tagUpdate = await call(`/tags/${tag.body.tag.id}`, {
    method: 'PATCH',
    token,
    body: { name: '<s>done</s>' },
  });
  assert.equal(tagUpdate.status, 200);
  assert.equal(tagUpdate.body.tag.name, 'done');

  const conversation = await call('/conversations', {
    method: 'POST',
    token,
    body: { title: 'Chat <script>alert(1)</script>about trip' },
  });
  assert.equal(conversation.status, 201);
  assert.equal(conversation.body.conversation.title, 'Chat about trip');

  const conversationId = conversation.body.conversation.id;
  const sent = await call(`/conversations/${conversationId}/messages`, {
    method: 'POST',
    token,
    body: { content: '<b>Hello</b>\n<script>bad()</script>World' },
  });
  assert.equal(sent.status, 201);
  assert.equal(sent.body.message.content, 'Hello\nWorld');

  const messages = await call(`/conversations/${conversationId}/messages`, { token });
  assert.equal(messages.status, 200);
  const userMessages = messages.body.messages.filter((message) => message.role === 'user');
  assert.equal(userMessages.length, 1);
  assert.equal(userMessages[0].content, 'Hello\nWorld');

  const rejectedConversation = await call('/conversations', {
    method: 'POST',
    token,
    body: { title: '<script></script>' },
  });
  assert.equal(rejectedConversation.status, 400);

  const rejectedMessage = await call(`/conversations/${conversationId}/messages`, {
    method: 'POST',
    token,
    body: { content: '<b></b>' },
  });
  assert.equal(rejectedMessage.status, 400);
});

test('profile display names are sanitized and responses carry safe JSON headers', async () => {
  const user = await makeUser('profile-owner');
  const token = signAccessToken(user);

  const updated = await call('/auth/me', {
    method: 'PATCH',
    token,
    body: { displayName: '<script>alert(1)</script>Alice' },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.user.displayName, 'Alice');
  assert.equal((await db.findUserById(user.id)).displayName, 'Alice');

  const rejected = await call('/auth/me', {
    method: 'PATCH',
    token,
    body: { displayName: '<b>A</b>' },
  });
  assert.equal(rejected.status, 400);
  assert.equal(rejected.body.error, 'Validation failed');

  const health = await fetch(`${base}/health`);
  assert.equal(health.status, 200);
  assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(
    health.headers.get('content-security-policy'),
    "default-src 'none'; frame-ancestors 'none'",
  );
  assert.match(health.headers.get('content-type') ?? '', /application\/json/i);
});

test('multiply-encoded markup is rejected and never stored as empty content', async () => {
  const user = await makeUser('encoded-owner');
  const token = signAccessToken(user);
  const payload = '&amp;#60;script&amp;#62;alert(1)&amp;#60;/script&amp;#62;';
  const memoriesBefore = (await db.listMemoriesByUser(user.id)).length;
  const categoriesBefore = (await db.listCategoriesByUser(user.id)).length;
  const tagsBefore = (await db.listTagsByUser(user.id)).length;

  for (const [target, body] of [
    ['/memories', { title: payload }],
    ['/categories', { name: payload, color: '#3b82f6' }],
    ['/tags', { name: payload }],
    ['/auth/me', { displayName: payload }],
    ['/conversations', { title: payload }],
  ]) {
    const method = target === '/auth/me' ? 'PATCH' : 'POST';
    const rejected = await call(target, { method, token, body });
    assert.equal(rejected.status, 400, `${method} ${target}`);
    assert.equal(rejected.body.error, 'Validation failed', `${method} ${target}`);
  }

  const conversation = await call('/conversations', { method: 'POST', token, body: {} });
  assert.equal(conversation.status, 201);
  const rejectedMessage = await call(`/conversations/${conversation.body.conversation.id}/messages`, {
    method: 'POST',
    token,
    body: { content: payload },
  });
  assert.equal(rejectedMessage.status, 400);
  assert.equal(rejectedMessage.body.error, 'Validation failed');

  assert.equal((await db.listMemoriesByUser(user.id)).length, memoriesBefore);
  assert.equal((await db.listCategoriesByUser(user.id)).length, categoriesBefore);
  assert.equal((await db.listTagsByUser(user.id)).length, tagsBefore);
  assert.equal((await db.findUserById(user.id)).displayName, 'encoded-owner');
  const messages = await call(`/conversations/${conversation.body.conversation.id}/messages`, {
    token,
  });
  assert.equal(messages.status, 200);
  assert.equal(messages.body.messages.length, 0);
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});
