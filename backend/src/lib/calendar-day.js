const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Calendar-day helpers for the timeline (LM-250..LM-253).
 *
 * Every day is a YYYY-MM-DD string computed in UTC, matching how memories are
 * stored (date-only input becomes UTC midnight) and how search/statistics
 * bucket dates. Doing arithmetic on UTC midnights avoids DST shifts and keeps
 * week/month/year boundaries deterministic across server timezones.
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

function parseCalendarDay(day) {
  return new Date(`${day}T00:00:00.000Z`);
}

/** Add (or subtract) whole UTC days to a YYYY-MM-DD calendar day. */
export function addCalendarDays(day, amount) {
  if (!DAY_PATTERN.test(day)) return null;
  const date = parseCalendarDay(day);
  if (Number.isNaN(date.getTime())) return null;
  date.setUTCDate(date.getUTCDate() + amount);
  return toCalendarDay(date);
}

/** Monday that starts the ISO week containing `day`. */
export function startOfWeek(day) {
  const date = parseCalendarDay(day);
  const offset = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - offset);
  return toCalendarDay(date);
}

/** Sunday that ends the ISO week containing `day`. */
export function endOfWeek(day) {
  return addCalendarDays(startOfWeek(day), 6);
}

export function startOfMonth(day) {
  return `${day.slice(0, 7)}-01`;
}

export function endOfMonth(day) {
  const date = parseCalendarDay(day);
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + 1);
  date.setUTCDate(0);
  return toCalendarDay(date);
}

export function startOfYear(day) {
  return `${day.slice(0, 4)}-01-01`;
}

export function endOfYear(day) {
  return `${day.slice(0, 4)}-12-31`;
}

/** Inclusive list of YYYY-MM-DD days from `start` to `end`. */
export function listCalendarDays(start, end) {
  const days = [];
  let current = start;
  while (current <= end) {
    days.push(current);
    if (current === end) break;
    current = addCalendarDays(current, 1);
  }
  return days;
}
