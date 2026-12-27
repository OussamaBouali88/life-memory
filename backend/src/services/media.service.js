import { randomUUID } from 'node:crypto';
import { db } from '../db/store.js';
import { validateMediaUpload } from '../lib/file-validation.js';
import { HttpError } from '../lib/http-error.js';
import {
  buildStoragePath,
  locateMediaFile,
  removeMediaFile,
  removeMemoryMediaDirectory,
  removeUserMediaDirectory,
  writeMediaFile,
} from '../lib/media-storage.js';

/**
 * Memory media (LM-245) and private access (LM-276).
 *
 * Uploads are validated from their bytes before anything is written; files are
 * stored under generated server-side names and are never exposed as a public
 * static path. Every read and write is scoped to the authenticated owner via
 * `userId` + `memoryId`, and missing and foreign rows both produce the same 404.
 */

/** Shape an owned media row for API responses without its storage path. */
function presentMedia(file) {
  return {
    id: file.id,
    memoryId: file.memoryId,
    fileName: file.fileName,
    mimeType: file.mimeType,
    sizeBytes: Number(file.sizeBytes),
    createdAt: file.createdAt,
    // Authenticated route; clients must send the Bearer access token.
    url: `/api/memories/${file.memoryId}/media/${file.id}/file`,
  };
}

async function ignoreStorageError(operation) {
  try {
    await operation();
  } catch (error) {
    // Log a code only: storage paths and file names stay out of logs.
    console.warn(`[life-memory] media storage cleanup failed (${error?.code ?? error?.status ?? 'unknown'})`);
  }
}

async function requireOwnedMemory(user, memoryId) {
  const memory = await db.findMemoryForUser(memoryId, user.id);
  if (!memory) {
    throw new HttpError(404, 'Memory not found');
  }
  return memory;
}

export async function listMedia(user, memoryId) {
  await requireOwnedMemory(user, memoryId);
  const files = await db.listMediaByMemory(memoryId, user.id);
  return files.map(presentMedia);
}

export async function uploadMedia(user, memoryId, file) {
  await requireOwnedMemory(user, memoryId);

  // Throws HttpError (400/413/415) before any bytes reach the filesystem.
  const validated = validateMediaUpload(file);
  const storagePath = buildStoragePath(user.id, memoryId, validated.extension);
  const record = {
    id: randomUUID(),
    userId: user.id,
    memoryId,
    fileName: validated.fileName,
    storagePath,
    mimeType: validated.mimeType,
    sizeBytes: validated.sizeBytes,
    createdAt: new Date().toISOString(),
  };

  await writeMediaFile(storagePath, file.buffer);

  let created;
  try {
    created = await db.createMediaFile(record);
  } catch (error) {
    await ignoreStorageError(() => removeMediaFile(storagePath));
    throw error;
  }
  if (!created) {
    // The memory disappeared between the ownership check and the insert.
    await ignoreStorageError(() => removeMediaFile(storagePath));
    throw new HttpError(404, 'Memory not found');
  }

  return presentMedia(created);
}

/** Resolve one owned media row and its private file path for streaming. */
export async function getMediaFile(user, memoryId, mediaId) {
  const file = await db.findMediaFileForUser(mediaId, memoryId, user.id);
  if (!file) {
    throw new HttpError(404, 'Media not found');
  }

  const { absolutePath } = await locateMediaFile(file.storagePath);
  return { media: file, absolutePath };
}

export async function deleteMedia(user, memoryId, mediaId) {
  const removed = await db.deleteMediaFile(mediaId, memoryId, user.id);
  if (!removed) {
    throw new HttpError(404, 'Media not found');
  }

  await ignoreStorageError(() => removeMediaFile(removed.storagePath));

  // Keep the tenant directory tidy: once a memory has no media rows left, its
  // empty directory is removed as well.
  const remaining = await db.listMediaByMemory(memoryId, user.id);
  if (remaining.length === 0) {
    await ignoreStorageError(() => removeMemoryMediaDirectory(user.id, memoryId));
  }

  return removed;
}

/** Remove every stored media file for a memory that was just deleted. */
export async function discardMemoryMedia(userId, memoryId) {
  await ignoreStorageError(() => removeMemoryMediaDirectory(userId, memoryId));
}

/** Remove every stored media file for an account that was just deleted. */
export async function discardUserMedia(userId) {
  await ignoreStorageError(() => removeUserMediaDirectory(userId));
}
