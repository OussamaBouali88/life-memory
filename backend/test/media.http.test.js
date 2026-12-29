import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { access, mkdtemp, readdir, readFile, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import bcrypt from 'bcryptjs';

// Isolate the store and private media root before importing modules that read
// env at load time. Offline defaults keep the suite free of external services.
const dir = await mkdtemp(join(tmpdir(), 'lm-media-'));
const mediaRoot = join(dir, 'media');
process.env.STORE_FILE = join(dir, 'db.json');
process.env.MEDIA_STORAGE_DIR = mediaRoot;
process.env.JWT_SECRET = 'life-memory-media-test-secret-2026';
process.env.MAIL_TRANSPORT = 'console';
process.env.DEV_MAIL_LINKS = 'false';
process.env.AI_RETRIEVAL_MODE = 'lexical';
process.env.AI_RETRIEVAL_MIN_SIMILARITY = '0.15';
delete process.env.OPENAI_API_KEY;
// Empty (not deleted) so dotenv does not load a real DATABASE_URL from backend/.env.
process.env.DATABASE_URL = '';

const { db } = await import('../src/db/store.js');
const { downloadMedia } = await import('../src/controllers/media.controller.js');
const { signAccessToken } = await import('../src/lib/tokens.js');
const { MAX_MEDIA_BYTES } = await import('../src/lib/file-validation.js');
const { default: app } = await import('../src/app.js');

const server = app.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;

// Minimal valid signatures (the full format matrix lives in file-validation.test.js).
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(8)]);
const MP3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(6)]);

async function makeUser(label, { password } = {}) {
  return db.createUser({
    id: randomUUID(),
    email: `${label}-${Date.now()}-${randomUUID().slice(0, 8)}@example.com`,
    passwordHash: password ? await bcrypt.hash(password, 4) : 'test-hash',
    displayName: label,
    emailVerified: true,
    tokenVersion: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
}

async function request(path, { method = 'GET', token, body } = {}) {
  const isJson = body !== undefined && !(body instanceof FormData);
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(isJson ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body === undefined ? undefined : isJson ? JSON.stringify(body) : body,
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* empty or non-JSON body */
  }
  return { status: res.status, body: json };
}

async function createMemory(token, title = 'Memory') {
  const created = await request('/memories', { method: 'POST', token, body: { title } });
  assert.equal(created.status, 201);
  return created.body.memory;
}

async function uploadMedia(
  token,
  memoryId,
  { buffer = PNG, filename = 'photo.png', type = 'image/png', field = 'file' } = {},
) {
  const form = new FormData();
  form.append(field, new Blob([buffer], { type }), filename);
  const res = await fetch(`${base}/memories/${memoryId}/media`, {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: form,
  });
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* empty body */
  }
  return { status: res.status, body };
}

function download(token, memoryId, mediaId, headers = {}) {
  return fetch(`${base}/memories/${memoryId}/media/${mediaId}/file`, {
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
  });
}

/** Relative paths of files currently stored under the private media root. */
async function storedFiles(prefix = '') {
  let entries;
  try {
    entries = await readdir(mediaRoot, { recursive: true, withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath ?? entry.path, entry.name).slice(mediaRoot.length + 1))
    .map((path) => path.split('\\').join('/'))
    .filter((path) => path.startsWith(prefix))
    .sort();
}

function expectError(result, status, code) {
  assert.equal(result.status, status);
  assert.equal(result.body?.details?.code, code);
}

test('owner can upload, list and delete validated private media', async () => {
  const alice = await makeUser('alice');
  const token = signAccessToken(alice);
  const memory = await createMemory(token, 'Trip to Rome');

  // Client path components are stripped; the display name stays clean.
  const uploaded = await uploadMedia(token, memory.id, {
    filename: '../../Trip photo.png',
  });
  assert.equal(uploaded.status, 201);
  const media = uploaded.body.media;
  assert.equal(media.memoryId, memory.id);
  assert.equal(media.fileName, 'Trip photo.png');
  assert.equal(media.mimeType, 'image/png');
  assert.equal(media.sizeBytes, PNG.length);
  assert.ok(!Number.isNaN(Date.parse(media.createdAt)));
  // The file URL is the authenticated API route, not a public path.
  assert.equal(media.url, `/api/memories/${memory.id}/media/${media.id}/file`);
  assert.equal(media.storagePath, undefined);
  assert.equal(media.userId, undefined);
  assert.ok(!JSON.stringify(uploaded.body).includes(mediaRoot));

  // Stored under generated ids, never under the client file name.
  const files = await storedFiles(`${alice.id}/`);
  assert.equal(files.length, 1);
  assert.match(files[0], new RegExp(`^${alice.id}/${memory.id}/[0-9a-f-]{36}\\.png$`));
  assert.ok(!files[0].toLowerCase().includes('trip'));
  assert.deepEqual(await readFile(join(mediaRoot, files[0])), PNG);

  const list = await request(`/memories/${memory.id}/media`, { token });
  assert.equal(list.status, 200);
  assert.deepEqual(list.body, { media: [media] });

  const deleted = await request(`/memories/${memory.id}/media/${media.id}`, {
    method: 'DELETE',
    token,
  });
  assert.equal(deleted.status, 204);
  assert.deepEqual(await storedFiles(`${alice.id}/`), []);
  // The empty memory directory stays until the memory/account is deleted.
  await access(join(mediaRoot, alice.id, memory.id));

  const listAfter = await request(`/memories/${memory.id}/media`, { token });
  assert.deepEqual(listAfter.body, { media: [] });

  const deleteAgain = await request(`/memories/${memory.id}/media/${media.id}`, {
    method: 'DELETE',
    token,
  });
  assert.equal(deleteAgain.status, 404);
});

test('accented UTF-8 upload filenames are preserved verbatim', async () => {
  const user = await makeUser('utf8-names');
  const token = signAccessToken(user);
  const memory = await createMemory(token, 'Été');

  const names = ["l'été (1).png", 'photo-été.png'];
  for (const filename of names) {
    const uploaded = await uploadMedia(token, memory.id, { filename });
    assert.equal(uploaded.status, 201);
    assert.equal(uploaded.body.media.fileName, filename);
    const id = uploaded.body.media.id;
    const list = await request(`/memories/${memory.id}/media`, { token });
    assert.equal(list.status, 200);
    assert.equal(list.body.media.find((item) => item.id === id)?.fileName, filename);
  }

  const files = await storedFiles(`${user.id}/${memory.id}/`);
  assert.equal(files.length, 2);
  for (const path of files) {
    assert.match(path, new RegExp(`^${user.id}/${memory.id}/[0-9a-f-]{36}\\.png$`));
  }
});

test('image, video and audio uploads are accepted and served with their verified type', async () => {
  const user = await makeUser('kinds');
  const token = signAccessToken(user);
  const memory = await createMemory(token, 'Mixed media');

  const cases = [
    { buffer: JPEG, filename: 'beach.jpg', type: 'image/jpeg', extension: '.jpg' },
    { buffer: MP4, filename: 'clip.mp4', type: 'video/mp4', extension: '.mp4' },
    { buffer: MP3, filename: 'voice.mp3', type: 'audio/mpeg', extension: '.mp3' },
  ];

  for (const { buffer, filename, type } of cases) {
    const uploaded = await uploadMedia(token, memory.id, { buffer, filename, type });
    assert.equal(uploaded.status, 201);
    assert.equal(uploaded.body.media.fileName, filename);
    assert.equal(uploaded.body.media.mimeType, type);
    assert.equal(uploaded.body.media.sizeBytes, buffer.length);

    const file = await download(token, memory.id, uploaded.body.media.id);
    assert.equal(file.status, 200);
    assert.equal(file.headers.get('content-type'), type);
    assert.equal(Number(file.headers.get('content-length')), buffer.length);
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), buffer);
  }

  const files = await storedFiles(`${user.id}/${memory.id}/`);
  assert.equal(files.length, 3);
  for (const { extension } of cases) {
    assert.ok(files.some((path) => path.endsWith(extension)), `expected a stored ${extension} file`);
  }

  const list = await request(`/memories/${memory.id}/media`, { token });
  assert.equal(list.status, 200);
  assert.deepEqual(
    list.body.media.map((item) => item.fileName),
    cases.map((item) => item.filename),
  );
});

test('owner can stream private media with safe headers and byte ranges', async () => {
  const alice = await makeUser('streamer');
  const token = signAccessToken(alice);
  const memory = await createMemory(token, 'Streaming');
  const uploaded = await uploadMedia(token, memory.id, { filename: 'Trip photo.png' });
  assert.equal(uploaded.status, 201);
  const media = uploaded.body.media;

  const file = await download(token, memory.id, media.id);
  assert.equal(file.status, 200);
  assert.equal(file.headers.get('content-type'), 'image/png');
  assert.equal(file.headers.get('cache-control'), 'private, no-store');
  assert.equal(file.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(
    file.headers.get('content-disposition'),
    `inline; filename="Trip photo.png"; filename*=UTF-8''Trip%20photo.png`,
  );
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), PNG);

  // Byte ranges let audio/video elements stream without loading everything.
  const partial = await download(token, memory.id, media.id, { Range: 'bytes=0-3' });
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get('content-range'), `bytes 0-3/${PNG.length}`);
  assert.deepEqual(Buffer.from(await partial.arrayBuffer()), PNG.subarray(0, 4));

  // Suffix range: the last 4 bytes.
  const suffix = await download(token, memory.id, media.id, { Range: 'bytes=-4' });
  assert.equal(suffix.status, 206);
  assert.equal(
    suffix.headers.get('content-range'),
    `bytes ${PNG.length - 4}-${PNG.length - 1}/${PNG.length}`,
  );
  assert.deepEqual(Buffer.from(await suffix.arrayBuffer()), PNG.subarray(-4));

  // Unsatisfiable range: 416 keeps the API JSON error shape.
  const unsatisfiable = await download(token, memory.id, media.id, {
    Range: `bytes=${PNG.length}-`,
  });
  assert.equal(unsatisfiable.status, 416);
  assert.equal(unsatisfiable.headers.get('content-range'), `bytes */${PNG.length}`);
  assert.match(unsatisfiable.headers.get('content-type'), /^application\/json/);
  assert.deepEqual(await unsatisfiable.json(), { error: 'Range Not Satisfiable' });

  const deleted = await request(`/memories/${memory.id}/media/${media.id}`, {
    method: 'DELETE',
    token,
  });
  assert.equal(deleted.status, 204);

  const gone = await download(token, memory.id, media.id);
  assert.equal(gone.status, 404);
  assert.deepEqual(await gone.json(), { error: 'Media not found' });
});

test('RFC 5987 filename* encodes apostrophe, parentheses and exclamation mark', async () => {
  const user = await makeUser('rfc5987');
  const token = signAccessToken(user);
  const memory = await createMemory(token, 'Filename encoding');
  const uploaded = await uploadMedia(token, memory.id, { filename: "l'ete (final)!.png" });
  assert.equal(uploaded.status, 201);

  const file = await download(token, memory.id, uploaded.body.media.id);
  assert.equal(file.status, 200);
  assert.equal(
    file.headers.get('content-disposition'),
    // `!` is a valid RFC 5987 attr-char, so only ' ( ) are percent-encoded.
    `inline; filename="l'ete (final)!.png"; filename*=UTF-8''l%27ete%20%28final%29!.png`,
  );
  await file.arrayBuffer();
});

test('a file removed between lookup and sendFile resolves to 404, not 500', async () => {
  const user = await makeUser('vanished');
  const token = signAccessToken(user);
  const memory = await createMemory(token, 'Vanished');
  const media = (await uploadMedia(token, memory.id)).body.media;

  // Invoke the controller with a response stub whose sendFile simulates the
  // file disappearing after locateMediaFile() stat'ed it.
  let passedNext;
  const headers = new Map();
  const responded = new Promise((resolve) => {
    const res = {
      headersSent: false,
      setHeader: (name, value) => headers.set(name.toLowerCase(), value),
      removeHeader: (name) => headers.delete(name.toLowerCase()),
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        resolve({ status: this.statusCode, body });
        return this;
      },
      sendFile(_path, callback) {
        callback(Object.assign(new Error('ENOENT: no such file'), { code: 'ENOENT' }));
      },
    };
    downloadMedia({ user, params: { memoryId: memory.id, mediaId: media.id } }, res, (error) => {
      passedNext = error;
    });
  });
  const result = await responded;
  assert.equal(result.status, 404);
  assert.deepEqual(result.body, { error: 'Media not found' });
  assert.equal(headers.get('content-type'), undefined);
  assert.equal(passedNext, undefined);
});

test('invalid uploads are rejected before anything is written to storage', async () => {
  const user = await makeUser('invalid');
  const token = signAccessToken(user);
  const memory = await createMemory(token, 'Rejects');

  const cases = [
    [
      { buffer: Buffer.from('hello'), filename: 'notes.txt', type: 'text/plain' },
      415,
      'UNSUPPORTED_FILE_TYPE',
    ],
    [
      { buffer: Buffer.from('<svg onload="alert(1)"></svg>'), filename: 'x.svg', type: 'image/svg+xml' },
      415,
      'UNSUPPORTED_FILE_TYPE',
    ],
    [
      // Declared PNG, but the bytes are JPEG.
      { buffer: JPEG, filename: 'photo.png', type: 'image/png' },
      400,
      'SIGNATURE_MISMATCH',
    ],
    [
      // Extension does not belong to the declared MIME type.
      { buffer: PNG, filename: 'photo.jpg', type: 'image/png' },
      400,
      'EXTENSION_MISMATCH',
    ],
    [{ buffer: Buffer.alloc(0), filename: 'empty.png', type: 'image/png' }, 400, 'EMPTY_FILE'],
    [
      { buffer: PNG, filename: 'photo.png', type: 'image/png', field: 'avatar' },
      400,
      'UNEXPECTED_FILE',
    ],
  ];

  for (const [options, status, code] of cases) {
    expectError(await uploadMedia(token, memory.id, options), status, code);
  }

  // No file part at all: multipart with only fields, and a plain JSON request.
  const fieldsOnly = new FormData();
  fieldsOnly.append('note', 'no file here');
  const missingFile = await request(`/memories/${memory.id}/media`, {
    method: 'POST',
    token,
    body: fieldsOnly,
  });
  expectError(missingFile, 400, 'FILE_REQUIRED');

  const jsonBody = await request(`/memories/${memory.id}/media`, {
    method: 'POST',
    token,
    body: { fileName: 'photo.png' },
  });
  expectError(jsonBody, 400, 'FILE_REQUIRED');

  // Two files in one request exceed the single-file limit.
  const twoFiles = new FormData();
  twoFiles.append('file', new Blob([PNG], { type: 'image/png' }), 'one.png');
  twoFiles.append('file', new Blob([PNG], { type: 'image/png' }), 'two.png');
  const tooMany = await request(`/memories/${memory.id}/media`, {
    method: 'POST',
    token,
    body: twoFiles,
  });
  expectError(tooMany, 400, 'TOO_MANY_FILES');

  // Broken multipart framing (declared boundary never appears).
  const malformed = await fetch(`${base}/memories/${memory.id}/media`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'multipart/form-data; boundary=missing-boundary',
    },
    body: 'not a multipart body',
  });
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.json()).details?.code, 'INVALID_MULTIPART');

  const list = await request(`/memories/${memory.id}/media`, { token });
  assert.equal(list.status, 200);
  assert.deepEqual(list.body, { media: [] });
  assert.deepEqual(await storedFiles(`${user.id}/`), []);
});

test('uploads larger than the configured cap are rejected with 413 and nothing is stored', async () => {
  const user = await makeUser('oversize');
  const token = signAccessToken(user);
  const memory = await createMemory(token, 'Too big');

  const oversized = await uploadMedia(token, memory.id, {
    buffer: Buffer.alloc(MAX_MEDIA_BYTES + 1),
    filename: 'huge.png',
    type: 'image/png',
  });
  expectError(oversized, 413, 'FILE_TOO_LARGE');
  assert.equal(oversized.body.details.maxBytes, MAX_MEDIA_BYTES);

  const list = await request(`/memories/${memory.id}/media`, { token });
  assert.deepEqual(list.body, { media: [] });
  assert.deepEqual(await storedFiles(`${user.id}/`), []);
});

test('foreign uploads are rejected before the multipart parser runs', async () => {
  const alice = await makeUser('alice');
  const bob = await makeUser('bob');
  const aliceToken = signAccessToken(alice);
  const bobToken = signAccessToken(bob);
  const memory = await createMemory(aliceToken, 'Private memory');

  const rawUpload = (token) =>
    fetch(`${base}/memories/${memory.id}/media`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'multipart/form-data; boundary=broken',
      },
      body: 'not a valid multipart body',
    });

  const foreign = await rawUpload(bobToken);
  assert.equal(foreign.status, 404);
  assert.deepEqual(await foreign.json(), { error: 'Memory not found' });

  // The owner still reaches the parser and gets the malformed-upload error.
  const owner = await rawUpload(aliceToken);
  assert.equal(owner.status, 400);
  assert.equal((await owner.json()).details.code, 'INVALID_MULTIPART');
});

test('media is owner-scoped: another account cannot list, upload or delete it', async () => {
  const alice = await makeUser('alice-owner');
  const bob = await makeUser('bob-other');
  const aliceToken = signAccessToken(alice);
  const bobToken = signAccessToken(bob);
  const aliceMemory = await createMemory(aliceToken, 'Alice private');
  const bobMemory = await createMemory(bobToken, 'Bob private');

  const uploaded = await uploadMedia(aliceToken, aliceMemory.id);
  assert.equal(uploaded.status, 201);
  const media = uploaded.body.media;

  const foreignList = await request(`/memories/${aliceMemory.id}/media`, { token: bobToken });
  assert.equal(foreignList.status, 404);
  assert.deepEqual(foreignList.body, { error: 'Memory not found' });

  const foreignUpload = await uploadMedia(bobToken, aliceMemory.id);
  assert.equal(foreignUpload.status, 404);
  assert.deepEqual(foreignUpload.body, { error: 'Memory not found' });

  // Wrong memory id (own memory, foreign media, foreign memory id).
  for (const memoryId of [aliceMemory.id, bobMemory.id]) {
    const deleted = await request(`/memories/${memoryId}/media/${media.id}`, {
      method: 'DELETE',
      token: bobToken,
    });
    assert.equal(deleted.status, 404);
    assert.deepEqual(deleted.body, { error: 'Media not found' });
  }

  const bobList = await request(`/memories/${bobMemory.id}/media`, { token: bobToken });
  assert.deepEqual(bobList.body, { media: [] });

  // Alice's media and file survived every foreign attempt.
  const aliceList = await request(`/memories/${aliceMemory.id}/media`, { token: aliceToken });
  assert.deepEqual(aliceList.body, { media: [media] });
  assert.equal((await storedFiles(`${alice.id}/`)).length, 1);

  const aliceStats = await request('/statistics', { token: aliceToken });
  const bobStats = await request('/statistics', { token: bobToken });
  assert.equal(aliceStats.body.totalMedia, 1);
  assert.equal(bobStats.body.totalMedia, 0);

  // Alice also cannot reach Bob's memory.
  const reverseUpload = await uploadMedia(aliceToken, bobMemory.id);
  assert.equal(reverseUpload.status, 404);
});

test('private file route is owner-scoped across accounts and memories', async () => {
  const alice = await makeUser('alice-file');
  const bob = await makeUser('bob-file');
  const aliceToken = signAccessToken(alice);
  const bobToken = signAccessToken(bob);
  const aliceMemory = await createMemory(aliceToken, 'Alice file');
  const bobMemory = await createMemory(bobToken, 'Bob file');
  const media = (await uploadMedia(aliceToken, aliceMemory.id)).body.media;

  // Bob cannot read Alice's media using either memory id.
  for (const memoryId of [aliceMemory.id, bobMemory.id]) {
    const foreign = await download(bobToken, memoryId, media.id);
    assert.equal(foreign.status, 404);
    assert.deepEqual(await foreign.json(), { error: 'Media not found' });
  }

  // Alice cannot read her media under Bob's memory id, but can under her own.
  const wrongMemory = await download(aliceToken, bobMemory.id, media.id);
  assert.equal(wrongMemory.status, 404);
  assert.deepEqual(await wrongMemory.json(), { error: 'Media not found' });

  const own = await download(aliceToken, aliceMemory.id, media.id);
  assert.equal(own.status, 200);
  assert.deepEqual(Buffer.from(await own.arrayBuffer()), PNG);
  assert.equal((await storedFiles(`${alice.id}/`)).length, 1);
});

test('media is scoped to its memory and cascades when memories are deleted', async () => {
  const user = await makeUser('cascade');
  const token = signAccessToken(user);
  const first = await createMemory(token, 'First');
  const second = await createMemory(token, 'Second');

  const firstPng = (await uploadMedia(token, first.id)).body.media;
  const firstJpg = (
    await uploadMedia(token, first.id, { buffer: JPEG, filename: 'b.jpg', type: 'image/jpeg' })
  ).body.media;
  const secondPng = (await uploadMedia(token, second.id)).body.media;

  assert.equal((await storedFiles(`${user.id}/${first.id}/`)).length, 2);
  assert.equal((await storedFiles(`${user.id}/${second.id}/`)).length, 1);

  // A media id is only valid under the memory it belongs to.
  const wrongMemoryFile = await download(token, second.id, firstPng.id);
  assert.equal(wrongMemoryFile.status, 404);
  const wrongMemoryDelete = await request(`/memories/${second.id}/media/${firstPng.id}`, {
    method: 'DELETE',
    token,
  });
  assert.equal(wrongMemoryDelete.status, 404);
  assert.equal((await storedFiles(`${user.id}/${first.id}/`)).length, 2);

  const before = await request('/statistics', { token });
  assert.equal(before.body.totalMedia, 3);

  const deletedFirst = await request(`/memories/${first.id}`, { method: 'DELETE', token });
  assert.equal(deletedFirst.status, 204);

  // Rows and private directory for the deleted memory are gone; the other stays.
  assert.deepEqual(await storedFiles(`${user.id}/${first.id}/`), []);
  assert.equal((await storedFiles(`${user.id}/${second.id}/`)).length, 1);
  await assert.rejects(access(join(mediaRoot, user.id, first.id)));
  assert.equal((await request(`/memories/${first.id}/media`, { token })).status, 404);
  assert.equal((await download(token, first.id, firstJpg.id)).status, 404);
  assert.deepEqual(
    (await request(`/memories/${second.id}/media`, { token })).body.media.map((item) => item.id),
    [secondPng.id],
  );
  assert.equal((await request('/statistics', { token })).body.totalMedia, 1);

  const deletedSecond = await request(`/memories/${second.id}`, { method: 'DELETE', token });
  assert.equal(deletedSecond.status, 204);
  assert.deepEqual(await storedFiles(`${user.id}/`), []);
  await assert.rejects(access(join(mediaRoot, user.id, second.id)));
  assert.equal((await request('/statistics', { token })).body.totalMedia, 0);
});

test('deleting an account removes its private media files and rows', async () => {
  const password = 'Str0ngPass!2026';
  const user = await makeUser('goodbye', { password });
  const token = signAccessToken(user);
  const memory = await createMemory(token, 'Soon gone');
  const uploaded = await uploadMedia(token, memory.id);
  assert.equal(uploaded.status, 201);
  assert.equal((await storedFiles(`${user.id}/`)).length, 1);

  const deleted = await request('/auth/me', { method: 'DELETE', token, body: { password } });
  assert.equal(deleted.status, 200);
  assert.deepEqual(deleted.body, { deleted: true });

  assert.equal(await db.findUserById(user.id), null);
  assert.equal(await db.countMediaByUser(user.id), 0);
  assert.deepEqual(await storedFiles(`${user.id}/`), []);
  await assert.rejects(access(join(mediaRoot, user.id)));
});

test('a media row whose file is missing reports 404 and can still be deleted', async () => {
  const user = await makeUser('missing-file');
  const token = signAccessToken(user);
  const memory = await createMemory(token, 'Missing file');
  const media = (await uploadMedia(token, memory.id)).body.media;

  const [stored] = await storedFiles(`${user.id}/`);
  await unlink(join(mediaRoot, stored));

  const file = await download(token, memory.id, media.id);
  assert.equal(file.status, 404);
  assert.deepEqual(await file.json(), { error: 'Media not found' });

  const deleted = await request(`/memories/${memory.id}/media/${media.id}`, {
    method: 'DELETE',
    token,
  });
  assert.equal(deleted.status, 204);
  const list = await request(`/memories/${memory.id}/media`, { token });
  assert.deepEqual(list.body, { media: [] });
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});
