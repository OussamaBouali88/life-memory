import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ALLOWED_MEDIA_TYPES,
  MAX_MEDIA_BYTES,
  validateMediaUpload,
} from '../src/lib/file-validation.js';
import { HttpError } from '../src/lib/http-error.js';

const ascii = (value) => Buffer.from(value, 'latin1');
const bytes = (...values) => Buffer.from(values);

const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10);
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d);
const WEBP = Buffer.concat([ascii('RIFF'), bytes(0, 0, 0, 0), ascii('WEBP'), ascii('VP8 ')]);
const GIF = Buffer.concat([ascii('GIF89a'), bytes(1, 0, 1, 0)]);
const MP4 = Buffer.concat([bytes(0, 0, 0, 0x18), ascii('ftypisom'), bytes(0, 0, 0, 0)]);
const WEBM = bytes(0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x00, 0x00, 0x00);
const MP3_ID3 = Buffer.concat([ascii('ID3'), bytes(0x04, 0x00, 0x00, 0x00, 0x00, 0x00)]);
const MP3_FRAME = bytes(0xff, 0xfb, 0x90, 0x64);
const WAV = Buffer.concat([
  ascii('RIFF'),
  bytes(0x24, 0x00, 0x00, 0x00),
  ascii('WAVE'),
  ascii('fmt '),
]);
const OGG = Buffer.concat([ascii('OggS'), bytes(0, 0x02, 0, 0, 0, 0)]);
const M4A = Buffer.concat([bytes(0, 0, 0, 0x20), ascii('ftypM4A '), bytes(0, 0, 0, 0)]);

function upload(overrides = {}) {
  return {
    originalname: 'photo.png',
    mimetype: 'image/png',
    size: PNG.length,
    buffer: PNG,
    ...overrides,
  };
}

function fileError(status, code) {
  return (error) =>
    error instanceof HttpError && error.status === status && error.details?.code === code;
}

test('every allow-listed media type is accepted when name, MIME and bytes agree', () => {
  assert.ok(MAX_MEDIA_BYTES >= 25 * 1024 * 1024);

  const cases = [
    ['photo.jpg', 'image/jpeg', JPEG, '.jpg'],
    ['photo.jpeg', 'image/jpeg', JPEG, '.jpeg'],
    ['photo.png', 'image/png', PNG, '.png'],
    ['photo.webp', 'image/webp', WEBP, '.webp'],
    ['animation.gif', 'image/gif', GIF, '.gif'],
    ['clip.mp4', 'video/mp4', MP4, '.mp4'],
    ['clip.mov', 'video/quicktime', MP4, '.mov'],
    ['clip.webm', 'video/webm', WEBM, '.webm'],
    ['song.mp3', 'audio/mpeg', MP3_ID3, '.mp3'],
    ['song-frame.mp3', 'audio/mpeg', MP3_FRAME, '.mp3'],
    ['recording.wav', 'audio/wav', WAV, '.wav'],
    ['memo.ogg', 'audio/ogg', OGG, '.ogg'],
    ['voice.m4a', 'audio/mp4', M4A, '.m4a'],
  ];

  for (const [filename, mimetype, buffer, extension] of cases) {
    const result = validateMediaUpload({
      originalname: filename,
      mimetype,
      size: buffer.length,
      buffer,
    });
    assert.deepEqual(result, {
      fileName: filename,
      mimeType: mimetype,
      extension,
      sizeBytes: buffer.length,
    });
  }

  assert.deepEqual(
    Object.keys(ALLOWED_MEDIA_TYPES).sort(),
    [...new Set(cases.map(([, mimetype]) => mimetype))].sort(),
  );
});

test('MIME types and extensions are normalized before matching', () => {
  const result = validateMediaUpload({
    originalname: '  HOLIDAY.JPG  ',
    mimetype: 'Image/JPEG; charset=binary',
    buffer: JPEG,
  });
  assert.deepEqual(result, {
    fileName: 'HOLIDAY.JPG',
    mimeType: 'image/jpeg',
    extension: '.jpg',
    sizeBytes: JPEG.length,
  });
});

test('returned display names cannot carry directory traversal components', () => {
  assert.equal(
    validateMediaUpload(upload({ originalname: 'C:\\Users\\someone\\Pictures\\holiday.png' }))
      .fileName,
    'holiday.png',
  );
  assert.equal(
    validateMediaUpload(upload({ originalname: '../../etc/passwd.png' })).fileName,
    'passwd.png',
  );
  assert.equal(validateMediaUpload(upload({ originalname: 'folder/photo.png' })).fileName, 'photo.png');
});

test('missing, empty or inconsistent file payloads are rejected', () => {
  assert.throws(() => validateMediaUpload(null), fileError(400, 'FILE_REQUIRED'));
  assert.throws(() => validateMediaUpload(undefined), fileError(400, 'FILE_REQUIRED'));
  assert.throws(
    () => validateMediaUpload(upload({ buffer: 'not-a-buffer' })),
    fileError(400, 'INVALID_FILE_CONTENT'),
  );
  assert.throws(
    () => validateMediaUpload(upload({ buffer: Buffer.alloc(0), size: 0 })),
    fileError(400, 'EMPTY_FILE'),
  );
  assert.throws(
    () => validateMediaUpload(upload({ size: 1 })),
    fileError(400, 'INVALID_FILE_SIZE'),
  );
  assert.throws(
    () => validateMediaUpload(upload({ size: -1 })),
    fileError(400, 'INVALID_FILE_SIZE'),
  );
});

test('invalid upload file names are rejected', () => {
  for (const originalname of [
    '',
    '   ',
    '.',
    '..',
    'folder/',
    'bad\u0000name.png',
    'line\nbreak.png',
    `${'a'.repeat(252)}.png`,
    undefined,
    123,
  ]) {
    assert.throws(
      () => validateMediaUpload(upload({ originalname })),
      fileError(400, 'INVALID_FILE_NAME'),
      `expected ${JSON.stringify(originalname)} to be rejected`,
    );
  }

  // 255 characters is the display-name limit; unicode names count per code unit.
  assert.equal(
    validateMediaUpload(upload({ originalname: `${'a'.repeat(251)}.png` })).fileName,
    `${'a'.repeat(251)}.png`,
  );
  assert.equal(
    validateMediaUpload(upload({ originalname: 'été-photo.png' })).fileName,
    'été-photo.png',
  );
});

test('unsupported MIME types are rejected, including executable and SVG content', () => {
  for (const [originalname, mimetype, buffer] of [
    ['malware.exe', 'application/x-msdownload', ascii('MZ fake executable')],
    ['document.pdf', 'application/pdf', ascii('%PDF-1.7 fake')],
    ['vector.svg', 'image/svg+xml', ascii('<svg onload="alert(1)"></svg>')],
    ['photo.png', undefined, PNG],
    ['photo.png', '', PNG],
  ]) {
    assert.throws(
      () => validateMediaUpload({ originalname, mimetype, buffer, size: buffer.length }),
      fileError(415, 'UNSUPPORTED_FILE_TYPE'),
    );
  }
});

test('extension and content signatures cannot disagree with the declared type', () => {
  // Extension does not belong to the declared MIME type.
  assert.throws(
    () => validateMediaUpload(upload({ originalname: 'photo.jpg' })),
    fileError(400, 'EXTENSION_MISMATCH'),
  );
  assert.throws(
    () => validateMediaUpload(upload({ originalname: 'photo' })),
    fileError(400, 'EXTENSION_MISMATCH'),
  );
  assert.throws(
    () => validateMediaUpload(upload({ originalname: '.png' })),
    fileError(400, 'EXTENSION_MISMATCH'),
  );

  // Extension and MIME type match, but the bytes are a different format.
  const spoofedPng = ascii('<script>alert("not a png")</script>');
  assert.throws(
    () =>
      validateMediaUpload(
        upload({
          originalname: 'photo.png',
          buffer: spoofedPng,
          size: spoofedPng.length,
        }),
      ),
    fileError(400, 'SIGNATURE_MISMATCH'),
  );
  assert.throws(
    () =>
      validateMediaUpload(
        upload({ originalname: 'photo.jpg', mimetype: 'image/jpeg' }),
      ),
    fileError(400, 'SIGNATURE_MISMATCH'),
  );

  // RIFF containers must match their inner form (WAV bytes cannot pass as WebP).
  assert.throws(
    () =>
      validateMediaUpload(
        upload({
          originalname: 'photo.webp',
          mimetype: 'image/webp',
          buffer: WAV,
          size: WAV.length,
        }),
      ),
    fileError(400, 'SIGNATURE_MISMATCH'),
  );
});

test('oversized files are rejected against the default or a tighter limit', () => {
  assert.throws(
    () => validateMediaUpload(upload(), { maxBytes: PNG.length - 1 }),
    (error) =>
      error instanceof HttpError &&
      error.status === 413 &&
      error.details?.code === 'FILE_TOO_LARGE' &&
      error.details.maxBytes === PNG.length - 1,
  );

  assert.deepEqual(validateMediaUpload(upload(), { maxBytes: PNG.length }).sizeBytes, PNG.length);

  // A declared size above the cap cannot hide behind a small buffer.
  assert.throws(
    () => validateMediaUpload(upload({ size: MAX_MEDIA_BYTES + 1 })),
    fileError(400, 'INVALID_FILE_SIZE'),
  );

  assert.throws(() => validateMediaUpload(upload(), { maxBytes: 0 }), RangeError);
  assert.throws(() => validateMediaUpload(upload(), { maxBytes: '1024' }), RangeError);
});
