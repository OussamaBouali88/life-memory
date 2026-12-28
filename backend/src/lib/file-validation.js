import { HttpError } from './http-error.js';

/**
 * Media upload validation (LM-282).
 *
 * Multipart uploads are untrusted until all three signals agree:
 * the declared MIME type is allow-listed, the filename extension matches that
 * type, and the leading bytes carry the matching magic signature. Callers must
 * also cap the request body before Multer buffers it; this module repeats the
 * size check as defense in depth.
 *
 * LM-245 wires this into the upload route before any bytes are written to disk
 * or the store. Storage must use a generated name and treat the returned
 * `fileName` as display metadata only.
 */
export const MAX_MEDIA_BYTES = 50 * 1024 * 1024;

const startsWith = (buffer, bytes) =>
  buffer.length >= bytes.length && bytes.every((byte, index) => buffer[index] === byte);

const asciiAt = (buffer, start, value) =>
  buffer.length >= start + value.length &&
  buffer.toString('latin1', start, start + value.length) === value;

function isMp3(buffer) {
  if (buffer.length >= 3 && asciiAt(buffer, 0, 'ID3')) return true;
  if (buffer.length < 2) return false;
  const [first, second] = buffer;
  // MPEG audio frame sync (11 set bits) with a non-zero layer field. Requiring
  // the layer excludes AAC ADTS frames, which share the sync bits.
  return first === 0xff && (second & 0xe0) === 0xe0 && (second & 0x06) !== 0;
}

function isIsoMedia(buffer) {
  // MP4, QuickTime and M4A all start with a `ftyp` box after the 4-byte size.
  return buffer.length >= 12 && asciiAt(buffer, 4, 'ftyp');
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];

/** Allow-list of supported media: MIME type -> extensions + content check. */
export const ALLOWED_MEDIA_TYPES = Object.freeze({
  'image/jpeg': {
    extensions: ['.jpg', '.jpeg'],
    matches: (buffer) => startsWith(buffer, JPEG_SIGNATURE),
  },
  'image/png': {
    extensions: ['.png'],
    matches: (buffer) => startsWith(buffer, PNG_SIGNATURE),
  },
  'image/webp': {
    extensions: ['.webp'],
    matches: (buffer) =>
      buffer.length >= 12 && asciiAt(buffer, 0, 'RIFF') && asciiAt(buffer, 8, 'WEBP'),
  },
  'image/gif': {
    extensions: ['.gif'],
    matches: (buffer) => asciiAt(buffer, 0, 'GIF87a') || asciiAt(buffer, 0, 'GIF89a'),
  },
  'video/mp4': {
    extensions: ['.mp4'],
    matches: isIsoMedia,
  },
  'video/quicktime': {
    extensions: ['.mov'],
    matches: isIsoMedia,
  },
  'video/webm': {
    extensions: ['.webm'],
    matches: (buffer) => startsWith(buffer, [0x1a, 0x45, 0xdf, 0xa3]),
  },
  'audio/mpeg': {
    extensions: ['.mp3'],
    matches: isMp3,
  },
  'audio/wav': {
    extensions: ['.wav'],
    matches: (buffer) =>
      buffer.length >= 12 && asciiAt(buffer, 0, 'RIFF') && asciiAt(buffer, 8, 'WAVE'),
  },
  'audio/ogg': {
    extensions: ['.ogg'],
    matches: (buffer) => asciiAt(buffer, 0, 'OggS'),
  },
  'audio/mp4': {
    extensions: ['.m4a'],
    matches: isIsoMedia,
  },
});

const reject = (status, message, code) => {
  throw new HttpError(status, message, { code });
};

/** Strip any client-supplied directory component before returning a display name. */
function sanitizeFileName(originalname) {
  if (typeof originalname !== 'string') {
    reject(400, 'File name is invalid', 'INVALID_FILE_NAME');
  }

  const trimmed = originalname.trim();
  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    reject(400, 'File name is invalid', 'INVALID_FILE_NAME');
  }

  const fileName = trimmed.split(/[\\/]/).pop();
  if (!fileName || fileName === '.' || fileName === '..' || fileName.length > 255) {
    reject(400, 'File name is invalid', 'INVALID_FILE_NAME');
  }

  return fileName;
}

function normalizeMimeType(mimetype) {
  if (typeof mimetype !== 'string') {
    reject(415, 'Unsupported file type', 'UNSUPPORTED_FILE_TYPE');
  }
  return mimetype.split(';', 1)[0].trim().toLowerCase();
}

function extensionOf(fileName) {
  const dot = fileName.lastIndexOf('.');
  return dot > 0 ? fileName.slice(dot).toLowerCase() : '';
}

/**
 * Validate an uploaded file before storage.
 *
 * @param {{ originalname?: string, mimetype?: string, size?: number, buffer?: Buffer }} file
 * @param {{ maxBytes?: number }} [options]
 * @returns {{ fileName: string, mimeType: string, extension: string, sizeBytes: number }}
 */
export function validateMediaUpload(file, { maxBytes = MAX_MEDIA_BYTES } = {}) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw new RangeError('maxBytes must be a positive safe integer');
  }
  if (!file || typeof file !== 'object') {
    reject(400, 'File is required', 'FILE_REQUIRED');
  }

  const fileName = sanitizeFileName(file.originalname);
  const mimeType = normalizeMimeType(file.mimetype);
  const { buffer } = file;

  if (!Buffer.isBuffer(buffer)) {
    reject(400, 'File content is missing', 'INVALID_FILE_CONTENT');
  }
  if (buffer.length === 0) {
    reject(400, 'File is empty', 'EMPTY_FILE');
  }
  if (file.size !== undefined && (!Number.isSafeInteger(file.size) || file.size !== buffer.length)) {
    reject(400, 'File size does not match its content', 'INVALID_FILE_SIZE');
  }
  if (buffer.length > maxBytes) {
    throw new HttpError(413, 'File exceeds the maximum allowed size', { code: 'FILE_TOO_LARGE', maxBytes });
  }

  const rule = ALLOWED_MEDIA_TYPES[mimeType];
  if (!rule) {
    reject(415, 'Unsupported file type', 'UNSUPPORTED_FILE_TYPE');
  }

  const extension = extensionOf(fileName);
  if (!rule.extensions.includes(extension)) {
    reject(400, 'File extension does not match its type', 'EXTENSION_MISMATCH');
  }
  if (!rule.matches(buffer)) {
    reject(400, 'File content does not match its type', 'SIGNATURE_MISMATCH');
  }

  return { fileName, mimeType, extension, sizeBytes: buffer.length };
}
