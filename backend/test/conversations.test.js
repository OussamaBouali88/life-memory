import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const dir = await mkdtemp(join(tmpdir(), 'lm-conversations-'));
process.env.STORE_FILE = join(dir, 'db.json');

const { db } = await import('../src/db/store.js');
const { signAccessToken } = await import('../src/lib/tokens.js');
const { default: app } = await import('../src/app.js');

const server = app.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;

async function makeUser(label) {
  return db.createUser({
    id: randomUUID(),
    email: `${label}-${randomUUID().slice(0, 8)}@example.com`,
    passwordHash: 'test',
    displayName: label,
    emailVerified: true,
    tokenVersion: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
}

function auth(token) {
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
}

async function request(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: auth(token),
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  return { status: res.status, data };
}

test('conversations are created and listed only for their owner', async () => {
  const alice = await makeUser('alice');
  const bob = await makeUser('bob');
  const aliceToken = signAccessToken(alice);
  const bobToken = signAccessToken(bob);

  const created = await request('/conversations', {
    method: 'POST', token: aliceToken, body: { title: 'Trip planning' },
  });
  assert.equal(created.status, 201);
  assert.equal(created.data.conversation.title, 'Trip planning');
  assert.equal(created.data.conversation.userId, alice.id);

  const aliceList = await request('/conversations', { token: aliceToken });
  assert.equal(aliceList.status, 200);
  assert.equal(aliceList.data.conversations.length, 1);

  const bobList = await request('/conversations', { token: bobToken });
  assert.equal(bobList.status, 200);
  assert.deepEqual(bobList.data.conversations, []);
});

test('messages persist in order and are scoped to the owning conversation', async () => {
  const alice = await makeUser('alice');
  const bob = await makeUser('bob');
  const aliceToken = signAccessToken(alice);
  const bobToken = signAccessToken(bob);
  const { data } = await request('/conversations', {
    method: 'POST', token: aliceToken, body: {},
  });
  const id = data.conversation.id;

  for (const content of ['Where did I go in 2024?', 'Rome and Lisbon']) {
    const sent = await request(`/conversations/${id}/messages`, {
      method: 'POST', token: aliceToken, body: { content },
    });
    assert.equal(sent.status, 201);
    assert.equal(sent.data.message.role, 'user');
    assert.equal(sent.data.message.userId, alice.id);
  }

  const own = await request(`/conversations/${id}/messages`, { token: aliceToken });
  assert.equal(own.status, 200);
  // LM-265 adds an assistant reply after every user message.
  assert.deepEqual(
    own.data.messages.filter((m) => m.role === 'user').map((m) => m.content),
    ['Where did I go in 2024?', 'Rome and Lisbon'],
  );
  assert.equal(own.data.messages.filter((m) => m.role === 'assistant').length, 2);

  const foreignRead = await request(`/conversations/${id}/messages`, { token: bobToken });
  assert.equal(foreignRead.status, 404);
  const foreignWrite = await request(`/conversations/${id}/messages`, {
    method: 'POST', token: bobToken, body: { content: 'Let me in' },
  });
  assert.equal(foreignWrite.status, 404);
  const bobMessages = await db.listMessagesForConversation(id, bob.id);
  assert.equal(bobMessages, null);
});

test('invalid payloads and unknown conversations are rejected', async () => {
  const alice = await makeUser('alice');
  const token = signAccessToken(alice);

  const empty = await request('/conversations', {
    method: 'POST', token, body: { title: '' },
  });
  assert.equal(empty.status, 400);

  const blankMessage = await request(`/conversations/${randomUUID()}/messages`, {
    method: 'POST', token, body: { content: '   ' },
  });
  assert.equal(blankMessage.status, 400);

  const missing = await request(`/conversations/${randomUUID()}/messages`, { token });
  assert.equal(missing.status, 404);
});

test('messages over the retrieval limit are rejected before persistence', async () => {
  const alice = await makeUser('alice');
  const token = signAccessToken(alice);
  const { data } = await request('/conversations', { method: 'POST', token, body: {} });
  const id = data.conversation.id;

  const rejected = await request(`/conversations/${id}/messages`, {
    method: 'POST',
    token,
    body: { content: 'a'.repeat(2001) },
  });
  assert.equal(rejected.status, 400);

  const messages = await request(`/conversations/${id}/messages`, { token });
  assert.equal(messages.status, 200);
  assert.deepEqual(messages.data.messages, []);
});

test('deleting an account removes its conversations and messages', async () => {
  const alice = await makeUser('alice');
  const token = signAccessToken(alice);
  const { data } = await request('/conversations', { method: 'POST', token, body: {} });
  await request(`/conversations/${data.conversation.id}/messages`, {
    method: 'POST', token, body: { content: 'remember this' },
  });

  assert.ok((await db.listConversationsByUser(alice.id)).length > 0);
  await db.deleteUser(alice.id);

  assert.deepEqual(await db.listConversationsByUser(alice.id), []);
  const allMessages = await db.listMessagesForConversation(data.conversation.id, alice.id);
  assert.equal(allMessages, null);
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});
