import { randomUUID } from 'node:crypto';
import { sanitizeMultilineText, sanitizeSingleLineText } from '@life-memory/shared';
import { db } from '../db/store.js';
import { HttpError } from '../lib/http-error.js';
import { deleteStoredEmbedding, embedAndStoreMemory } from './embedding.service.js';
import { discardMemoryMedia } from './media.service.js';

const cleanSingleLine = (value) => sanitizeSingleLineText(value).trim();
const cleanMultiline = (value) => sanitizeMultilineText(value).trim();

/**
 * Embeddings are best-effort: memory CRUD must still work without a database
 * or AI key. Failures are logged by code only (never provider payloads).
 */
async function syncEmbedding(memory) {
  if (!memory) return;
  try {
    const result = await embedAndStoreMemory(memory);
    if (!result.stored && result.reason !== 'DATABASE_URL not configured') {
      console.warn(`[life-memory] embedding skipped: ${result.reason}`);
    }
  } catch (error) {
    console.warn(`[life-memory] embedding failed (${error?.code ?? error?.status ?? 'unknown'})`);
  }
}

async function removeEmbedding(memoryId, userId) {
  try {
    await deleteStoredEmbedding(memoryId, userId);
  } catch (error) {
    console.warn(`[life-memory] embedding cleanup failed (${error?.code ?? error?.status ?? 'unknown'})`);
  }
}

function toMemory(user, input) {
  const timestamp = new Date().toISOString();
  return {
    id: randomUUID(),
    userId: user.id,
    title: cleanSingleLine(input.title),
    description: cleanMultiline(input.description ?? ''),
    date: input.date ? new Date(input.date).toISOString() : null,
    location:
      typeof input.location === 'string'
        ? cleanSingleLine(input.location)
        : (input.location ?? null),
    categoryId: input.categoryId ?? null,
    tagIds: input.tagIds ?? [],
    isFavorite: input.isFavorite ?? false,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

/** Only copy fields the client actually sent, so PATCH stays a true partial update. */
function toPatch(input) {
  const patch = {};

  if (input.title !== undefined) patch.title = cleanSingleLine(input.title);
  if (input.description !== undefined) patch.description = cleanMultiline(input.description);
  if (input.date !== undefined) patch.date = input.date ? new Date(input.date).toISOString() : null;
  if (input.location !== undefined) {
    patch.location =
      typeof input.location === 'string'
        ? cleanSingleLine(input.location)
        : input.location;
  }
  if (input.categoryId !== undefined) patch.categoryId = input.categoryId;
  if (input.tagIds !== undefined) patch.tagIds = input.tagIds;
  if (input.isFavorite !== undefined) patch.isFavorite = input.isFavorite;

  return patch;
}

/**
 * A category or tag id is only usable if it belongs to the current user.
 * Without this check a crafted request could attach another account's ids and
 * create a cross-tenant link once Prisma replaces the JSON store.
 */
async function assertRelationsOwned(user, input) {
  if (input.categoryId !== undefined && input.categoryId !== null) {
    const category = await db.findCategoryForUser(input.categoryId, user.id);
    if (!category) {
      throw new HttpError(400, 'Category not found');
    }
  }

  if (input.tagIds !== undefined) {
    for (const tagId of input.tagIds) {
      const tag = await db.findTagForUser(tagId, user.id);
      if (!tag) {
        throw new HttpError(400, 'Tag not found');
      }
    }
  }
}

export async function createMemory(user, input) {
  await assertRelationsOwned(user, input);
  const memory = toMemory(user, input);
  const created = await db.createMemory(memory);
  await syncEmbedding(created);
  return created;
}

export async function listMemories(user, { page = 1, limit = 20 } = {}) {
  const all = await db.listMemoriesByUser(user.id);
  const start = (page - 1) * limit;
  return {
    memories: all.slice(start, start + limit),
    page,
    limit,
    total: all.length,
  };
}

export async function updateMemory(user, id, input) {
  await assertRelationsOwned(user, input);
  const patch = toPatch(input);
  const memory = await db.updateMemory(id, user.id, {
    ...patch,
    updatedAt: new Date().toISOString(),
  });
  if (!memory) {
    throw new HttpError(404, 'Memory not found');
  }

  await syncEmbedding(memory);
  return memory;
}

export async function deleteMemory(user, id) {
  const memory = await db.findMemoryForUser(id, user.id);
  if (!memory) {
    throw new HttpError(404, 'Memory not found');
  }

  await removeEmbedding(id, user.id);
  const deleted = await db.deleteMemory(id, user.id);
  if (!deleted) {
    throw new HttpError(404, 'Memory not found');
  }

  // Media rows were cascaded by the store; remove their private files too.
  await discardMemoryMedia(user.id, id);
  return { deleted: true };
}
