import { randomUUID } from 'node:crypto';
import { db } from '../db/store.js';
import { HttpError } from '../lib/http-error.js';

function toMemory(user, input) {
  const timestamp = new Date().toISOString();
  return {
    id: randomUUID(),
    userId: user.id,
    title: input.title,
    description: input.description ?? '',
    date: input.date ? new Date(input.date).toISOString() : null,
    location: input.location ?? null,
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

  if (input.title !== undefined) patch.title = input.title;
  if (input.description !== undefined) patch.description = input.description;
  if (input.date !== undefined) patch.date = input.date ? new Date(input.date).toISOString() : null;
  if (input.location !== undefined) patch.location = input.location;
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
  return db.createMemory(memory);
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

  return memory;
}

export async function deleteMemory(user, id) {
  const deleted = await db.deleteMemory(id, user.id);
  if (!deleted) {
    throw new HttpError(404, 'Memory not found');
  }

  return { deleted: true };
}
