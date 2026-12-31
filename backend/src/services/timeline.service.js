import { db } from '../db/store.js';
import {
  endOfMonth,
  endOfWeek,
  listCalendarDays,
  memoryCalendarDay,
  startOfWeek,
  todayCalendarDay,
} from '../lib/calendar-day.js';
import { HttpError } from '../lib/http-error.js';

/**
 * Chronological timeline, year index and "On This Day" lookups (LM-250..LM-253).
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

/** Newest memory first within a bucket; ties break deterministically by id. */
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

/** The period covered by a view and the anchor day it contains. */
export function periodFor(view, anchorDay) {
  switch (view) {
    case 'day':
      return { start: anchorDay, end: anchorDay };
    case 'week':
      return { start: startOfWeek(anchorDay), end: endOfWeek(anchorDay) };
    case 'month':
      return { start: `${anchorDay.slice(0, 7)}-01`, end: endOfMonth(anchorDay) };
    case 'year':
      return { start: `${anchorDay.slice(0, 4)}-01-01`, end: `${anchorDay.slice(0, 4)}-12-31` };
    default:
      throw new HttpError(400, 'Invalid timeline view');
  }
}

/**
 * Buckets inside a period: one day for the day view, each day for week/month
 * views, and each month for the year view. Empty buckets are kept so the
 * client can draw the full period (week strip, month grid, year overview).
 */
function bucketDescriptors(view, period) {
  if (view === 'day') {
    return [{ key: period.start, start: period.start, end: period.start }];
  }

  if (view === 'week' || view === 'month') {
    return listCalendarDays(period.start, period.end).map((day) => ({
      key: day,
      start: day,
      end: day,
    }));
  }

  const year = period.start.slice(0, 4);
  return Array.from({ length: 12 }, (_, index) => {
    const month = String(index + 1).padStart(2, '0');
    const start = `${year}-${month}-01`;
    return { key: `${year}-${month}`, start, end: endOfMonth(start) };
  });
}

function bucketKeyFor(view, day) {
  return view === 'year' ? day.slice(0, 7) : day;
}

/**
 * GET /api/timeline — memories grouped into the requested period.
 * `date` anchors the period and defaults to today (UTC).
 */
export async function getTimeline(user, { view = 'day', date } = {}, { now = new Date() } = {}) {
  assertUser(user);

  const anchorDate = date ?? todayCalendarDay(now);
  const period = periodFor(view, anchorDate);
  const buckets = bucketDescriptors(view, period).map((descriptor) => ({
    ...descriptor,
    count: 0,
    memories: [],
  }));
  const byKey = new Map(buckets.map((bucket) => [bucket.key, bucket]));

  const memories = (await db.listMemoriesByUser(user.id)).filter(
    (memory) => memory && memory.userId === user.id,
  );

  for (const memory of memories) {
    const day = memoryCalendarDay(memory);
    if (!day || day < period.start || day > period.end) continue;
    const bucket = byKey.get(bucketKeyFor(view, day));
    if (!bucket) continue;
    bucket.memories.push(memory);
    bucket.count += 1;
  }

  let total = 0;
  for (const bucket of buckets) {
    bucket.memories.sort(compareMemories);
    bucket.memories = bucket.memories.map(toTimelineMemory);
    total += bucket.count;
  }

  return { view, date: anchorDate, period, buckets, total };
}

/** GET /api/timeline/years — years that contain at least one memory, newest first. */
export async function listTimelineYears(user) {
  assertUser(user);

  const memories = (await db.listMemoriesByUser(user.id)).filter(
    (memory) => memory && memory.userId === user.id,
  );
  const counts = new Map();

  for (const memory of memories) {
    const day = memoryCalendarDay(memory);
    if (!day) continue;
    const year = Number(day.slice(0, 4));
    if (!Number.isInteger(year)) continue;
    counts.set(year, (counts.get(year) ?? 0) + 1);
  }

  const years = [...counts.entries()]
    .sort(([a], [b]) => b - a)
    .map(([year, count]) => ({ year, count }));

  return { years };
}

/**
 * GET /api/on-this-day — memories whose month-day matches `date` (default
 * today) in an earlier year. Groups are ordered newest year first; memories
 * inside a group follow the same newest-first order as the timeline.
 */
export async function getOnThisDay(user, { date } = {}, { now = new Date() } = {}) {
  assertUser(user);

  const anchorDate = date ?? todayCalendarDay(now);
  const monthDay = anchorDate.slice(5);
  const anchorYear = Number(anchorDate.slice(0, 4));
  const memories = (await db.listMemoriesByUser(user.id)).filter(
    (memory) => memory && memory.userId === user.id,
  );

  const byYear = new Map();
  for (const memory of memories) {
    const day = memoryCalendarDay(memory);
    if (!day || day.slice(5) !== monthDay) continue;
    const year = Number(day.slice(0, 4));
    if (!Number.isInteger(year) || year >= anchorYear) continue;
    const list = byYear.get(year) ?? [];
    list.push(memory);
    byYear.set(year, list);
  }

  const groups = [...byYear.entries()]
    .sort(([a], [b]) => b - a)
    .map(([year, list]) => ({
      year,
      yearsAgo: anchorYear - year,
      memories: list.sort(compareMemories).map(toTimelineMemory),
    }));

  return {
    date: anchorDate,
    groups,
    total: groups.reduce((sum, group) => sum + group.memories.length, 0),
  };
}
