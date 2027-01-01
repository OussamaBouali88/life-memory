import { db } from '../db/store.js';
import { memoryCalendarDay, todayCalendarDay } from '../lib/calendar-day.js';
import { HttpError } from '../lib/http-error.js';

/**
 * Chronological day timeline (LM-250).
 *
 * Every query starts from db.listMemoriesByUser(user.id) and re-checks the
 * owner on each row, so a foreign or stale row can never appear in another
 * account's timeline. Days are UTC calendar days (see lib/calendar-day.js).
 */

function assertUser(user) {
  if (!user?.id || typeof user.id !== 'string' || !user.id.trim()) {
    throw new HttpError(401, 'Authentication required');
  }
}

function timestampOf(value) {
  const time = Date.parse(value ?? '');
  return Number.isNaN(time) ? 0 : time;
}

/** Newest memory first within the day; ties break deterministically by id. */
function compareMemories(a, b) {
  const byMoment = timestampOf(b.date ?? b.createdAt) - timestampOf(a.date ?? a.createdAt);
  if (byMoment !== 0) return byMoment;
  const byCreated = timestampOf(b.createdAt) - timestampOf(a.createdAt);
  if (byCreated !== 0) return byCreated;
  return String(a.id).localeCompare(String(b.id));
}

/** Stable response shape, matching the fields returned by /api/memories. */
function toTimelineMemory(memory) {
  return {
    id: memory.id,
    userId: memory.userId,
    title: memory.title,
    description: memory.description ?? '',
    date: memory.date ?? null,
    location: memory.location ?? null,
    categoryId: memory.categoryId ?? null,
    tagIds: Array.isArray(memory.tagIds) ? memory.tagIds : [],
    isFavorite: Boolean(memory.isFavorite),
    createdAt: memory.createdAt,
    updatedAt: memory.updatedAt,
  };
}

/**
 * GET /api/timeline — memories saved on the requested UTC calendar day.
 * `date` anchors the day and defaults to today (UTC).
 */
export async function getTimeline(user, { date } = {}, { now = new Date() } = {}) {
  assertUser(user);

  const anchorDate = date ?? todayCalendarDay(now);
  const memories = (await db.listMemoriesByUser(user.id)).filter(
    (memory) => memory && memory.userId === user.id && memoryCalendarDay(memory) === anchorDate,
  );
  memories.sort(compareMemories);
  const items = memories.map(toTimelineMemory);

  return {
    date: anchorDate,
    period: { start: anchorDate, end: anchorDate },
    buckets: [
      {
        key: anchorDate,
        start: anchorDate,
        end: anchorDate,
        count: items.length,
        memories: items,
      },
    ],
    total: items.length,
  };
}
