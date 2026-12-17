import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// Point the store at a throwaway file before importing the app (both read env
// at module load). Each test file runs in its own process under node:test.
const dir = await mkdtemp(join(tmpdir(), 'lm-isolation-http-'));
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
    email: `${label}-${Date.now()}-${randomUUID().slice(0, 8)}@example.com`,
    passwordHash: 'test-hash',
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

test('HTTP: GET /api/memories/:id is 200 for the owner and 404 for another account', async () => {
  const alice = await makeUser('alice');
  const bob = await makeUser('bob');
  const aliceToken = signAccessToken(alice);
  const bobToken = signAccessToken(bob);

  const created = await fetch(`${base}/memories`, {
    method: 'POST',
    headers: auth(aliceToken),
    body: JSON.stringify({ title: 'Private memory', description: 'Only Alice' }),
  });
  assert.equal(created.status, 201);
  const { memory } = await created.json();

  const own = await fetch(`${base}/memories/${memory.id}`, { headers: auth(aliceToken) });
  assert.equal(own.status, 200);
  assert.equal((await own.json()).memory.title, 'Private memory');

  // This locks in the guard on memory.routes.js. Without requireOwnership the
  // controller (which reads req.resource) would answer with no memory, so the
  // owner assertion above fails before we even reach Bob's 404 check.
  const foreign = await fetch(`${base}/memories/${memory.id}`, { headers: auth(bobToken) });
  assert.equal(foreign.status, 404);
  assert.deepEqual(await foreign.json(), { error: 'Not found' });

  const bobList = await fetch(`${base}/memories`, { headers: auth(bobToken) });
  assert.equal(bobList.status, 200);
  assert.equal((await bobList.json()).total, 0);

  const aliceList = await fetch(`${base}/memories`, { headers: auth(aliceToken) });
  assert.equal(aliceList.status, 200);
  assert.equal((await aliceList.json()).total, 1);
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});
