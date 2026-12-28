import { randomUUID } from 'node:crypto';
import { sanitizeSingleLineText } from '@life-memory/shared';
import { db } from '../db/store.js';
import { HttpError } from '../lib/http-error.js';

const now = () => new Date().toISOString();
const cleanName = (value) => sanitizeSingleLineText(value).trim();

export async function listTags(user, { page = 1, limit = 20 } = {}) {
  const all = await db.listTagsByUser(user.id);
  const start = (page - 1) * limit;
  return {
    tags: all.slice(start, start + limit),
    page,
    limit,
    total: all.length,
  };
}

export async function createTag(user, input) {
  const timestamp = now();
  // tagSchema rejects `color` outright, so nothing is silently dropped.
  const tag = await db.createTag({
    id: randomUUID(),
    userId: user.id,
    name: cleanName(input.name),
    createdAt: timestamp,
    updatedAt: timestamp,
  });
  if (!tag) {
    throw new HttpError(409, 'A tag with that name already exists');
  }

  return tag;
}

export async function updateTag(user, id, input) {
  const patch = { updatedAt: now() };
  if (input.name !== undefined) patch.name = cleanName(input.name);

  const tag = await db.updateTagForUser(id, user.id, patch);
  if (tag?.conflict) {
    throw new HttpError(409, 'A tag with that name already exists');
  }
  if (!tag) {
    throw new HttpError(404, 'Tag not found');
  }

  return tag;
}

export async function deleteTag(user, id) {
  const deleted = await db.deleteTagForUser(id, user.id);
  if (!deleted) {
    throw new HttpError(404, 'Tag not found');
  }

  return { deleted: true };
}
