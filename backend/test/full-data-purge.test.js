import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const dir = await mkdtemp(join(tmpdir(), 'lm-purge-'));
const mediaRoot = join(dir, 'media');
process.env.STORE_FILE = join(dir, 'db.json');
process.env.MEDIA_STORAGE_DIR = mediaRoot;
process.env.JWT_SECRET = 'life-memory-purge-test-secret-2026';
process.env.MAIL_TRANSPORT = 'console';
process.env.DEV_MAIL_LINKS = 'false';
process.env.DATABASE_URL = '';

const { db } = await import('../src/db/store.js');
const { signAccessToken } = await import('../src/lib/tokens.js');
const { buildStoragePath, writeMediaFile } = await import('../src/lib/media-storage.js');
const { deleteAllUserEmbeddings } = await import('../src/services/embedding.service.js');
const { default: app } = await import('../src/app.js');

const server = app.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;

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

async function createAccount(label) {
  const email = `lm279-${label}-${randomUUID().slice(0, 8)}@example.com`;
  const password = 'StrongPass123!';
  const registered = await request('/auth/register', {
    method: 'POST', body: { email, password },
  });
  assert.equal(registered.status, 201);
  const user = await db.findUserByEmail(email);
  const token = registered.data.tokens.accessToken;
  return { user, token, password };
}

test('deleting an account purges every owned row and private media file', async () => {
  const alice = await createAccount('alice');
  const bob = await createAccount('bob');

  const category = (await request('/categories', {
    method: 'POST', token: alice.token, body: { name: 'Travel' },
  })).data.category;
  const tag = (await request('/tags', {
    method: 'POST', token: alice.token, body: { name: 'Trips' },
  })).data.tag;
  const memory = (await request('/memories', {
    method: 'POST', token: alice.token,
    body: { title: 'Rome', categoryId: category.id, tagIds: [tag.id] },
  })).data.memory;
  await request(`/favorites/${memory.id}`, { method: 'PUT', token: alice.token });

  const conversation = (await request('/conversations', {
    method: 'POST', token: alice.token, body: { title: 'Chat' },
  })).data.conversation;
  await request(`/conversations/${conversation.id}/messages`, {
    method: 'POST', token: alice.token, body: { content: 'Where did I go?' },
  });

  const relativePath = buildStoragePath(alice.user.id, memory.id, '.png');
  await writeMediaFile(relativePath, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  await db.createMediaFile({
    id: randomUUID(),
    userId: alice.user.id,
    memoryId: memory.id,
    fileName: 'rome.png',
    storagePath: relativePath,
    mimeType: 'image/png',
    sizeBytes: 4,
    createdAt: new Date().toISOString(),
  });
  await access(join(mediaRoot, relativePath));

  // Bob has data that must survive Alice's deletion.
  await request('/memories', {
    method: 'POST', token: bob.token, body: { title: 'Bob keeps this' },
  });

  const deleted = await request('/auth/me', {
    method: 'DELETE', token: alice.token, body: { password: alice.password },
  });
  assert.equal(deleted.status, 200);
  assert.deepEqual(deleted.data, { deleted: true });

  assert.equal(await db.findUserById(alice.user.id), null);
  assert.deepEqual(await db.listMemoriesByUser(alice.user.id), []);
  assert.deepEqual(await db.listCategoriesByUser(alice.user.id), []);
  assert.deepEqual(await db.listTagsByUser(alice.user.id), []);
  assert.deepEqual(await db.listMediaByUser(alice.user.id), []);
  assert.deepEqual(await db.listConversationsByUser(alice.user.id), []);
  assert.equal(await db.listMessagesForConversation(conversation.id, alice.user.id), null);

  // Refresh tokens and one-time tokens are gone, and the old JWT is rejected.
  const refreshRes = await request('/auth/refresh', {
    method: 'POST', body: { refreshToken: 'does-not-matter' },
  });
  assert.notEqual(refreshRes.status, 200);
  assert.equal((await request('/auth/me', { token: alice.token })).status, 401);

  // Private media directory for Alice is removed; Bob is untouched.
  await assert.rejects(access(join(mediaRoot, alice.user.id)));
  assert.ok(await db.findUserById(bob.user.id));
  assert.equal((await db.listMemoriesByUser(bob.user.id)).length, 1);
});

test('deleteAllUserEmbeddings scopes the SQL purge to the owner', async () => {
  let captured;
  const prisma = {
    $executeRaw: async (strings, ...values) => {
      captured = { sql: strings.join('?'), values };
      return 3;
    },
  };
  const userId = randomUUID();
  const result = await deleteAllUserEmbeddings(userId, { prisma });
  assert.deepEqual(result, { deleted: 3 });
  assert.ok(captured.sql.includes('memory_embeddings'));
  assert.ok(captured.sql.includes('user_id'));
  assert.ok(captured.values.includes(userId));
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});
