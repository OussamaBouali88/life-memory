import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { HttpError } from '../src/lib/http-error.js';
import { assertOwned, requireOwnership } from '../src/middleware/requireOwnership.js';

const dir = await mkdtemp(join(tmpdir(), 'lm-isolation-'));
process.env.STORE_FILE = join(dir, 'db.json');
const { db } = await import('../src/db/store.js');

const OWNER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

function mockRequest(user, params = {}) {
  return { user, params };
}

function mockResponse() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

async function seedUser(id) {
  return db.createUser({
    id,
    email: `${id}@example.com`,
    passwordHash: 'test',
    displayName: 'Test',
    emailVerified: true,
    tokenVersion: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
}

test('requireOwnership attaches an owned resource', async () => {
  const row = { id: 'mem-1', userId: OWNER };
  const guard = requireOwnership(async (id, userId) =>
    id === 'mem-1' && userId === OWNER ? row : null,
  );
  const req = mockRequest({ id: OWNER }, { id: 'mem-1' });
  const res = mockResponse();
  let forwarded;

  await guard(req, res, (error) => {
    forwarded = error;
  });

  assert.equal(forwarded, undefined);
  assert.equal(req.resource, row);
});

test('requireOwnership returns 404 for missing or foreign resources', async () => {
  const guard = requireOwnership(async () => null);

  for (const [user, id] of [
    [{ id: OTHER }, 'mem-1'],
    [{ id: OWNER }, 'does-not-exist'],
  ]) {
    const req = mockRequest(user, { id });
    const res = mockResponse();
    let called = false;
    await guard(req, res, () => {
      called = true;
    });
    assert.equal(res.statusCode, 404);
    assert.deepEqual(res.body, { error: 'Not found' });
    assert.equal(called, false);
    assert.equal(req.resource, undefined);
  }
});

test('requireOwnership rejects a foreign row even from an unscoped loader', async () => {
  // Defense in depth: if someone wires a loader that ignores userId, the guard
  // still refuses to expose another account's row.
  const guard = requireOwnership(async () => ({ id: 'mem-1', userId: OTHER }));
  const req = mockRequest({ id: OWNER }, { id: 'mem-1' });
  const res = mockResponse();
  let forwarded;

  await guard(req, res, (error) => {
    forwarded = error;
  });

  assert.ok(forwarded instanceof HttpError);
  assert.equal(forwarded.status, 404);
  assert.equal(req.resource, undefined);
});

test('requireOwnership requires an authenticated caller', async () => {
  const guard = requireOwnership(async () => ({ id: 'mem-1' }));
  let error;
  await guard(mockRequest(null, { id: 'mem-1' }), mockResponse(), (e) => {
    error = e;
  });
  assert.ok(error instanceof HttpError);
  assert.equal(error.status, 401);
});

test('assertOwned rejects a row owned by someone else', () => {
  const row = { id: 'mem-1', userId: OWNER };
  assert.equal(assertOwned(row, OWNER), row);
  assert.throws(
    () => assertOwned(row, OTHER),
    (error) =>
      error instanceof HttpError &&
      error.status === 404 &&
      error.message === 'Not found' &&
      error.details === undefined,
  );
});

test('store read is scoped by user, so a foreign id returns null', async () => {
  await seedUser(OWNER);
  await seedUser(OTHER);
  const mine = await db.createMemory({
    id: randomUUID(),
    userId: OWNER,
    title: 'Mine',
    description: '',
    date: null,
    location: null,
    categoryId: null,
    tagIds: [],
    isFavorite: false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });

  assert.equal((await db.findMemoryForUser(mine.id, OWNER)).title, 'Mine');
  assert.equal(await db.findMemoryForUser(mine.id, OTHER), null);
  assert.equal(await db.findMemoryForUser('no-such-id', OWNER), null);
});

test.after(async () => {
  await rm(dir, { recursive: true, force: true });
});
