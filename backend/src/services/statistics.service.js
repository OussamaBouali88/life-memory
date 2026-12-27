import { db } from '../db/store.js';

/**
 * Dashboard / statistics calculations from real account data (LM-271).
 *
 * Everything is scoped to `user.id`: no aggregate can include another account's
 * rows. Monthly activity uses a memory's `date` when present (when the moment
 * happened), falling back to `createdAt`. Categories are matched against the
 * user's own categories, so a stale or foreign category id is ignored.
 */

function monthKey(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

export async function getStatistics(user) {
  const [memories, categories] = await Promise.all([
    db.listMemoriesByUser(user.id),
    db.listCategoriesByUser(user.id),
  ]);

  const categoryById = new Map(categories.map((category) => [category.id, category]));
  const categoryCounts = new Map();
  const monthCounts = new Map();
  let favorites = 0;
  let media = 0;

  for (const memory of memories) {
    if (memory.isFavorite) favorites += 1;

    // LM-245 will introduce persisted media rows; count them when present.
    if (Array.isArray(memory.media)) media += memory.media.length;

    if (memory.categoryId && categoryById.has(memory.categoryId)) {
      categoryCounts.set(
        memory.categoryId,
        (categoryCounts.get(memory.categoryId) ?? 0) + 1,
      );
    }

    const key = monthKey(memory.date ?? memory.createdAt);
    if (key) monthCounts.set(key, (monthCounts.get(key) ?? 0) + 1);
  }

  const topCategories = [...categoryCounts.entries()]
    .map(([id, count]) => ({
      id,
      name: categoryById.get(id).name,
      color: categoryById.get(id).color ?? null,
      count,
    }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, 8);

  const categorized = [...categoryCounts.values()].reduce((sum, count) => sum + count, 0);

  return {
    totalMemories: memories.length,
    totalMedia: media,
    favorites,
    uncategorized: memories.length - categorized,
    topCategories,
    monthlyActivity: [...monthCounts.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, count]) => ({ month, count })),
  };
}
