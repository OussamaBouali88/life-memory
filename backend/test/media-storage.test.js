import assert from 'node:assert/strict';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const dir = await mkdtemp(join(tmpdir(), 'lm-media-storage-'));
process.env.MEDIA_STORAGE_DIR = join(dir, 'media');

const {
  buildStoragePath,
  locateMediaFile,
  mediaStorageRoot,
  removeMediaFile,
  resolveMediaPath,
  writeMediaFile,
} = await import('../src/lib/media-storage.js');

const storageError = (error) =>
  error?.status === 500 && error?.message === 'Media storage is unavailable';

test('storage paths resolve only inside the configured root', () => {
  const root = join(dir, 'root');
  assert.equal(resolveMediaPath('a/b.png', root), resolve(root, 'a/b.png'));
  assert.equal(mediaStorageRoot(), resolve(join(dir, 'media')));

  // Absolute paths and traversal segments must never escape the root.
  const outside = resolve('/', 'etc', 'passwd');
  const escapeAttempts = [
    '../outside.png',
    'a/../../outside.png',
    outside,
    '',
    null,
    undefined,
    'bad\0.png',
  ];
  for (const relativePath of escapeAttempts) {
    assert.throws(
      () => resolveMediaPath(relativePath, root),
      storageError,
      `expected ${JSON.stringify(relativePath)} to be rejected`,
    );
  }
});

test('generated storage names use ids and an allow-listed extension only', () => {
  const first = buildStoragePath('user-1', 'memory-1', '.png');
  const second = buildStoragePath('user-1', 'memory-1', '.png');
  assert.match(first, /^user-1\/memory-1\/[0-9a-f-]{36}\.png$/);
  assert.notEqual(first, second);
});

test('write and remove round-trip inside the root', async () => {
  const root = join(dir, 'roundtrip');
  const relative = buildStoragePath('user-1', 'memory-1', '.png');

  const written = await writeMediaFile(relative, Buffer.from('image-bytes'), root);
  assert.equal(written, resolve(root, relative));
  assert.deepEqual(await readFile(written), Buffer.from('image-bytes'));

  // The `wx` flag refuses to overwrite an existing file.
  await assert.rejects(writeMediaFile(relative, Buffer.from('other'), root), storageError);

  await removeMediaFile(relative, root);
  await assert.rejects(access(written));

  // Traversal paths are refused before touching the filesystem.
  await assert.rejects(writeMediaFile('../escape.png', Buffer.from('x'), root), storageError);
  await assert.rejects(removeMediaFile('../escape.png', root), storageError);
});

test('locateMediaFile returns the read path or 404 without escaping the root', async () => {
  const root = join(dir, 'locate');
  const relative = buildStoragePath('user-1', 'memory-1', '.png');
  const written = await writeMediaFile(relative, Buffer.from('image-bytes'), root);

  const located = await locateMediaFile(relative, root);
  assert.equal(located.absolutePath, written);
  assert.equal(located.sizeBytes, 11);

  await removeMediaFile(relative, root);
  await assert.rejects(
    locateMediaFile(relative, root),
    (error) => error.status === 404 && error.message === 'Media not found',
  );
  await assert.rejects(locateMediaFile('../escape.png', root), storageError);
});

test.after(async () => {
  await rm(dir, { recursive: true, force: true });
});
