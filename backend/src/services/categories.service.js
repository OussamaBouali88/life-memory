import { randomUUID } from 'node:crypto';
import { sanitizeSingleLineText } from '@life-memory/shared';
import { db } from '../db/store.js';
import { HttpError } from '../lib/http-error.js';

const now = () => new Date().toISOString();
const cleanName = (value) => sanitizeSingleLineText(value).trim();

export async function listCategories(user, { page = 1, limit = 20 } = {}) {
  const all = await db.listCategoriesByUser(user.id);
  const start = (page - 1) * limit;
  return {
    categories: all.slice(start, start + limit),
    page,
    limit,
    total: all.length,
  };
}

export async function createCategory(user, input) {
  const timestamp = now();
  const category = await db.createCategory({
    id: randomUUID(),
    userId: user.id,
    name: cleanName(input.name),
    color: input.color ?? null,
    isDefault: false,
    createdAt: timestamp,
    updatedAt: timestamp,
  });
  if (!category) {
    throw new HttpError(409, 'A category with that name already exists');
  }

  return category;
}

export async function updateCategory(user, id, input) {
  const patch = { ...input, updatedAt: now() };
  if (typeof patch.name === 'string') patch.name = cleanName(patch.name);
  const category = await db.updateCategoryForUser(id, user.id, patch);
  if (category?.conflict) {
    throw new HttpError(409, 'A category with that name already exists');
  }
  if (!category) {
    throw new HttpError(404, 'Category not found');
  }

  return category;
}

export async function deleteCategory(user, id) {
  const deleted = await db.deleteCategoryForUser(id, user.id);
  if (!deleted) {
    throw new HttpError(404, 'Category not found');
  }

  return { deleted: true };
}
