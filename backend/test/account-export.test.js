import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const dir = await mkdtemp(join(tmpdir(), 'lm-export-'));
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
    passwordHash: 'secret-hash-must-not-be-exported',
    displayName: label,
    emailVerified: true,
    aiTrainingConsent: false,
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
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* non-JSON */ }
  return { status: res.status, headers: res.headers, data, text };
}

test('export returns all of the caller’s personal data and nothing from other accounts', async () => {
  const alice = await makeUser('alice');
  const bob = await makeUser('bob');
  const aliceToken = signAccessToken(alice);
  const bobToken = signAccessToken(bob);

  const category = (await request('/categories', {
    method: 'POST', token: aliceToken, body: { name: 'Travel' },
  })).data.category;
  const tag = (await request('/tags', {
    method: 'POST', token: aliceToken, body: { name: 'Trips' },
  })).data.tag;
  const memory = (await request('/memories', {
    method: 'POST', token: aliceToken,
    body: { title: 'Rome', description: 'Colosseum', categoryId: category.id, tagIds: [tag.id] },
  })).data.memory;
  const conversation = (await request('/conversations', {
    method: 'POST', token: aliceToken, body: { title: 'Planning' },
  })).data.conversation;
  const message = (await request(`/conversations/${conversation.id}/messages`, {
    method: 'POST', token: aliceToken, body: { content: 'Where did I go?' },
  })).data.message;
  await db.createMediaFile({
    id: randomUUID(),
    userId: alice.id,
    memoryId: memory.id,
    fileName: 'rome.jpg',
    storagePath: '/private/storage/alice/rome.jpg',
    mimeType: 'image/jpeg',
    sizeBytes: 1234,
    createdAt: new Date().toISOString(),
  });

  // Bob's data must not leak into Alice's export.
  await request('/memories', {
    method: 'POST', token: bobToken, body: { title: 'Bobs secret' },
  });

  const response = await request('/privacy/export', { token: aliceToken });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /application\/json/);
  assert.match(response.headers.get('content-disposition'), /attachment; filename="life-memory-export-\d{4}-\d{2}-\d{2}\.json"/);
  assert.equal(response.headers.get('cache-control'), 'no-store');

  const exported = response.data;
  assert.equal(exported.formatVersion, 1);
  assert.equal(exported.user.id, alice.id);
  assert.equal(exported.memories.length, 1);
  assert.equal(exported.memories[0].title, 'Rome');
  assert.equal(exported.categories.length, 1);
  assert.equal(exported.tags.length, 1);
  assert.equal(exported.mediaFiles.length, 1);
  assert.equal(exported.mediaFiles[0].fileName, 'rome.jpg');
  assert.equal(exported.conversations.length, 1);
  assert.equal(exported.conversations[0].messages[0].content, message.content);

  const serialized = response.text;
  assert.ok(!serialized.includes('secret-hash-must-not-be-exported'));
  assert.ok(!serialized.includes('/private/storage/'));
  assert.ok(!serialized.includes('Bobs secret'));
  assert.ok(!serialized.includes('refreshToken'));
  assert.ok(!serialized.includes('passwordHash'));

  // Empty account still gets a valid document.
  const carol = await makeUser('carol');
  const empty = await request('/privacy/export', { token: signAccessToken(carol) });
  assert.equal(empty.status, 200);
  assert.equal(empty.data.user.id, carol.id);
  assert.deepEqual(empty.data.memories, []);
  assert.deepEqual(empty.data.categories, []);
  assert.deepEqual(empty.data.conversations, []);

  const anon = await fetch(base + '/privacy/export');
  assert.equal(anon.status, 401);
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});
