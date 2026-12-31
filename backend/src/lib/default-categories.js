import { randomUUID } from 'node:crypto';
import { db } from '../db/store.js';

/**
 * Default categories seeded for every new account (LM-247).
 *
 * Kept in one place so registration and the backfill script agree. Colours are
 * optional hints for the UI; users can rename or delete these rows like any
 * other category.
 */
export const DEFAULT_CATEGORIES = [
  { name: 'Personal', color: '#6366f1' },
  { name: 'Family', color: '#f43f5e' },
  { name: 'Friends', color: '#ec4899' },
  { name: 'Travel', color: '#0ea5e9' },
  { name: 'Education', color: '#8b5cf6' },
  { name: 'Work', color: '#14b8a6' },
  { name: 'Ideas', color: '#f59e0b' },
  { name: 'Goals', color: '#22c55e' },
  { name: 'Important Events', color: '#ef4444' },
];

/**
 * Idempotently seed every default category the user does not already have.
 * Called on registration and available to the backfill script for existing
 * accounts. Returns the number of rows created.
 */
export async function seedDefaultCategories(userId) {
  const existing = await db.listCategoriesByUser(userId);
  const names = new Set(existing.map((category) => category.name.toLowerCase()));
  const timestamp = new Date().toISOString();
  let created = 0;

  for (const { name, color } of DEFAULT_CATEGORIES) {
    if (names.has(name.toLowerCase())) continue;
    const result = await db.createCategory({
      id: randomUUID(),
      userId,
      name,
      color,
      isDefault: true,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    if (result) created += 1;
  }

  return created;
}
