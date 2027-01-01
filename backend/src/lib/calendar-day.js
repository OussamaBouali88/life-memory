/**
 * UTC calendar-day helpers for the timeline (LM-250).
 *
 * Every day is a YYYY-MM-DD string computed in UTC, matching how memories are
 * stored (date-only input becomes UTC midnight) and how search/statistics
 * bucket dates.
 */

/** UTC calendar day (YYYY-MM-DD) of an ISO timestamp or Date; null when invalid. */
export function toCalendarDay(value) {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

/** Today's UTC calendar day. */
export function todayCalendarDay(now = new Date()) {
  return toCalendarDay(now);
}

/**
 * Day a memory is filed under in the timeline: the day the moment happened
 * (`date`) or, for undated memories, the day the memory was saved (`createdAt`).
 */
export function memoryCalendarDay(memory) {
  if (!memory) return null;
  return toCalendarDay(memory.date ?? memory.createdAt);
}
