import { randomUUID } from 'node:crypto';
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from '../config/env.js';
import { HttpError } from './http-error.js';

/**
 * Private media storage (LM-245 / LM-276).
 *
 * Uploaded files never live under a public static mount. They are stored under
 * a private root (MEDIA_STORAGE_DIR, default backend/data/media) with generated
 * UUID-based paths and are only read through an authenticated, owner-scoped API
 * route. The client-supplied file name is display metadata only.
 */
const here = dirname(fileURLToPath(import.meta.url));
const defaultRoot = resolve(here, '../../data/media');

const storageError = () => new HttpError(500, 'Media storage is unavailable');

/** Root directory that holds every uploaded media file. */
export function mediaStorageRoot() {
  return env.MEDIA_STORAGE_DIR ? resolve(env.MEDIA_STORAGE_DIR) : defaultRoot;
}

/**
 * Resolve a relative storage path inside the media root. Any path that would
 * escape the root (for example a tampered row containing `../`) is rejected
 * before the filesystem is touched.
 */
export function resolveMediaPath(relativePath, root = mediaStorageRoot()) {
  if (typeof relativePath !== 'string' || relativePath === '' || relativePath.includes('\0')) {
    throw storageError();
  }
  const base = resolve(root);
  const absolute = resolve(base, relativePath);
  if (!absolute.startsWith(base + sep)) {
    throw storageError();
  }
  return absolute;
}

/**
 * Build the server-side storage path for a new upload. The client file name is
 * never used: directory and file names are generated ids plus the allow-listed
 * extension returned by `validateMediaUpload`.
 */
export function buildStoragePath(userId, memoryId, extension) {
  return [userId, memoryId, `${randomUUID()}${extension}`].join('/');
}

export async function writeMediaFile(relativePath, buffer, root = mediaStorageRoot()) {
  const absolute = resolveMediaPath(relativePath, root);
  try {
    await mkdir(dirname(absolute), { recursive: true, mode: 0o700 });
    // `wx` refuses to overwrite an existing file even if a generated id
    // collides or a path were ever reused.
    await writeFile(absolute, buffer, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error instanceof HttpError) throw error;
    // A mid-write failure (e.g. ENOSPC) can leave a partial file with no DB
    // row; drop it best-effort. EEXIST created nothing, so keep that file.
    if (error?.code !== 'EEXIST') {
      await rm(absolute, { force: true }).catch(() => {});
    }
    throw storageError();
  }
  return absolute;
}

/** Return the absolute path of an existing stored file, or 404 when missing. */
export async function locateMediaFile(relativePath, root = mediaStorageRoot()) {
  const absolute = resolveMediaPath(relativePath, root);
  try {
    const info = await stat(absolute);
    if (!info.isFile()) throw new Error('not a file');
    return { absolutePath: absolute, sizeBytes: info.size };
  } catch {
    throw new HttpError(404, 'Media not found');
  }
}

export async function removeMediaFile(relativePath, root = mediaStorageRoot()) {
  const absolute = resolveMediaPath(relativePath, root);
  await rm(absolute, { force: true });
}

export async function removeMemoryMediaDirectory(userId, memoryId, root = mediaStorageRoot()) {
  const absolute = resolveMediaPath(`${userId}/${memoryId}`, root);
  await rm(absolute, { recursive: true, force: true });
}

export async function removeUserMediaDirectory(userId, root = mediaStorageRoot()) {
  const absolute = resolveMediaPath(`${userId}`, root);
  await rm(absolute, { recursive: true, force: true });
}
