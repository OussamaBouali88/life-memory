import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addMediaFiles,
  ALLOWED_MEDIA_TYPES,
  fetchMediaMemoryIds,
  extensionOf,
  fetchMediaUrl,
  formatMediaSize,
  MAX_MEDIA_BYTES,
  mediaKind,
  uploadMediaFile,
  validateMediaFile,
} from '../src/lib/media.js';

const fakeFile = (name, type, size = 128, lastModified = 1) => ({
  name,
  type,
  size,
  lastModified,
});

test('validateMediaFile matches the backend allow-list and size limit', () => {
  assert.equal(validateMediaFile(fakeFile('Trip Photo.JPG', 'image/jpeg')).status, 'valid');
  assert.equal(validateMediaFile(fakeFile('clip.mp4', 'video/mp4')).status, 'valid');
  assert.equal(validateMediaFile(fakeFile('voice.m4a', 'audio/mp4')).status, 'valid');

  assert.equal(validateMediaFile(null).status, 'invalid');
  assert.match(
    validateMediaFile(fakeFile('notes.pdf', 'application/pdf')).error,
    /unsupported file type/,
  );
  assert.match(
    validateMediaFile(fakeFile('photo.png', 'image/jpeg')).error,
    /extension does not match/,
  );
  assert.match(validateMediaFile(fakeFile('empty.png', 'image/png', 0)).error, /empty/);
  assert.match(
    validateMediaFile(fakeFile('huge.png', 'image/png', MAX_MEDIA_BYTES + 1)).error,
    /50 MB/,
  );
  assert.deepEqual(Object.keys(ALLOWED_MEDIA_TYPES).length, 11);
});

test('addMediaFiles skips duplicates and collects per-file errors', () => {
  const first = fakeFile('a.png', 'image/png', 10, 1);
  const duplicate = fakeFile('a.png', 'image/png', 10, 1);
  const second = fakeFile('b.jpg', 'image/jpeg', 20, 2);
  const bad = fakeFile('c.exe', 'application/x-msdownload', 30, 3);

  const result = addMediaFiles([], [first, duplicate, second, bad]);
  assert.deepEqual(result.files.map((file) => file.name), ['a.png', 'b.jpg']);
  assert.equal(result.errors.length, 1);

  const again = addMediaFiles(result.files, [first]);
  assert.equal(again.files.length, 2);
  assert.equal(again.errors.length, 0);
});

test('extensionOf, mediaKind and formatMediaSize describe attachments', () => {
  assert.equal(extensionOf('Trip.PNG'), '.png');
  assert.equal(extensionOf('noextension'), '');
  assert.equal(mediaKind({ mimeType: 'image/png' }), 'image');
  assert.equal(mediaKind({ mimeType: 'video/webm' }), 'video');
  assert.equal(mediaKind({ mimeType: 'audio/mpeg' }), 'audio');
  assert.equal(mediaKind({ mimeType: 'application/octet-stream' }), 'file');
  assert.equal(formatMediaSize(512), '512 B');
  assert.equal(formatMediaSize(2048), '2.0 KB');
  assert.equal(formatMediaSize(2 * 1024 * 1024), '2.0 MB');
});

test('media upload and download requests opt out of the default client timeout', async () => {
  const calls = [];
  const api = {
    post: async (path, form, config) => {
      calls.push({ method: 'post', path, config });
      return { data: { media: { id: 'media-1' } } };
    },
    get: async (path, config) => {
      calls.push({ method: 'get', path, config });
      return { data: new Blob(['x']) };
    },
  };

  const file = new File(['x'], 'photo.png', { type: 'image/png' });
  const uploaded = await uploadMediaFile(api, 'memory-1', file);
  assert.equal(uploaded.id, 'media-1');

  const url = await fetchMediaUrl(api, '/api/memories/memory-1/media/media-1/file');
  assert.ok(url.startsWith('blob:'));
  URL.revokeObjectURL(url);

  assert.equal(calls[0].config.timeout, 0);
  assert.equal(calls[1].config.timeout, 0);
  assert.equal(calls[1].config.responseType, 'blob');
});

test('fetchMediaMemoryIds walks every page of each media group', async () => {
  const calls = [];
  const api = {
    get: async (path, config) => {
      calls.push({ path, ...config.params });
      const { mediaType, page } = config.params;
      if (mediaType === 'image' && page === 2) {
        return { data: { total: 51, results: [{ id: 'm51' }] } };
      }
      if (mediaType === 'audio') return { data: { total: 0, results: [] } };
      return { data: { total: mediaType === 'image' ? 51 : 1, results: [{ id: `m-${mediaType}` }] } };
    },
  };

  const ids = await fetchMediaMemoryIds(api);
  assert.deepEqual([...ids], ['m-image', 'm51', 'm-video']);
  assert.equal(calls.length, 4);
});
