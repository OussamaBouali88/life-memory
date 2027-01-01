import { calendarDaySchema } from '@life-memory/shared';

/**
 * Pure timeline helpers for the day view (LM-250).
 *
 * Calendar days are YYYY-MM-DD strings in UTC, mirroring the backend
 * (backend/src/lib/calendar-day.js). Formatting pins `timeZone: 'UTC'` so a
 * memory never drifts to another day for viewers in negative UTC offsets.
 */

const fullDayFormatter = new Intl.DateTimeFormat('en', {
  weekday: 'long',
  month: 'long',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});
const dateFormatter = new Intl.DateTimeFormat('en', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});
const dateTimeFormatter = new Intl.DateTimeFormat('en', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'UTC',
});

function parseDay(day) {
  return new Date(`${day}T00:00:00.000Z`);
}

/** Today's UTC calendar day, matching the backend's default anchor. */
export function todayCalendarDay(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

/** True for a real calendar day in YYYY-MM-DD form (rejects 2026-02-30). */
export function isCalendarDay(value) {
  return typeof value === 'string' && calendarDaySchema.safeParse(value).success;
}

/** Add (or subtract) whole UTC days to a YYYY-MM-DD day. */
export function addCalendarDays(day, amount) {
  if (!isCalendarDay(day) || !Number.isInteger(amount)) return day;
  const date = parseDay(day);
  date.setUTCDate(date.getUTCDate() + amount);
  const shifted = date.toISOString().slice(0, 10);
  return isCalendarDay(shifted) ? shifted : day;
}

function relativeDayPrefix(day, today) {
  if (!isCalendarDay(today)) return '';
  if (day === today) return 'Today';
  if (day === addCalendarDays(today, -1)) return 'Yesterday';
  if (day === addCalendarDays(today, 1)) return 'Tomorrow';
  return '';
}

/** Day heading, e.g. "Today · Thursday, March 5, 2026". */
export function formatDayLabel(day, today = '') {
  if (!isCalendarDay(day)) return '';
  const label = fullDayFormatter.format(parseDay(day));
  const relative = relativeDayPrefix(day, today);
  return relative ? `${relative} · ${label}` : label;
}

/**
 * Moment label for a timeline memory. Midnight UTC timestamps (date-only
 * memories) render as a date; timestamps with a time of day keep the time.
 */
export function formatMemoryMoment(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const dateOnly = date.getUTCHours() === 0 && date.getUTCMinutes() === 0;
  return (dateOnly ? dateFormatter : dateTimeFormatter).format(date);
}
