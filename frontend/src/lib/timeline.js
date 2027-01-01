import { TIMELINE_VIEWS, calendarDaySchema } from '@life-memory/shared';

/**
 * Pure timeline helpers for the day, week, month and year views (LM-250..LM-252).
 *
 * Calendar days are YYYY-MM-DD strings in UTC, mirroring the backend
 * (backend/src/lib/calendar-day.js). Formatting pins `timeZone: 'UTC'` so a
 * memory never drifts to another day for viewers in negative UTC offsets.
 */

const YEAR_PATTERN = /^\d{4}$/;
const MIN_JUMP_YEAR = 1000;
const MAX_JUMP_YEAR = 9999;

const fullDayFormatter = new Intl.DateTimeFormat('en', {
  weekday: 'long',
  month: 'long',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});
const monthYearFormatter = new Intl.DateTimeFormat('en', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const shortDayFormatter = new Intl.DateTimeFormat('en', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});
const shortMonthDayFormatter = new Intl.DateTimeFormat('en', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});
const monthDayFormatter = new Intl.DateTimeFormat('en', {
  month: 'long',
  day: 'numeric',
  timeZone: 'UTC',
});
const monthNameFormatter = new Intl.DateTimeFormat('en', {
  month: 'long',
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

/** Day of the month (1-31) of a YYYY-MM-DD calendar day. */
export function dayOfMonth(day) {
  return isCalendarDay(day) ? Number(day.slice(8, 10)) : 1;
}

/** Add (or subtract) whole UTC days to a YYYY-MM-DD day. */
export function addCalendarDays(day, amount) {
  if (!isCalendarDay(day) || !Number.isInteger(amount)) return day;
  const date = parseDay(day);
  date.setUTCDate(date.getUTCDate() + amount);
  const shifted = date.toISOString().slice(0, 10);
  return isCalendarDay(shifted) ? shifted : day;
}

function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year, month) {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

function normalizeAnchorDay(anchorDay, day) {
  return Number.isInteger(anchorDay) && anchorDay >= 1 && anchorDay <= 31
    ? anchorDay
    : dayOfMonth(day);
}

/**
 * Shift a calendar day by whole months using an explicit day-of-month anchor,
 * clamping to the target month (Mar 31 + 1 month -> Apr 30, Feb 29 + 1 year ->
 * Feb 28). Keeping the anchor separate from the clamped result is what stops
 * Jan 31 -> Feb 28 -> Mar 28 drift.
 */
function shiftCalendarMonths(day, amount, anchorDay) {
  const [year, month] = day.split('-').map(Number);
  const totalMonths = year * 12 + (month - 1) + amount;
  const targetYear = Math.floor(totalMonths / 12);
  if (targetYear < 0 || targetYear > 9999) return day;
  const targetMonth = totalMonths - targetYear * 12 + 1;
  const targetDay = Math.min(anchorDay, daysInMonth(targetYear, targetMonth));
  return `${String(targetYear).padStart(4, '0')}-${String(targetMonth).padStart(2, '0')}-${String(targetDay).padStart(2, '0')}`;
}

/**
 * Shift a calendar day by one unit of the active view, keeping the anchor day
 * when stepping months or years.
 */
export function shiftTimelineDate(view, day, amount, anchorDay = dayOfMonth(day)) {
  if (!isCalendarDay(day) || !Number.isInteger(amount)) return day;
  const preferredDay = normalizeAnchorDay(anchorDay, day);
  switch (view) {
    case 'day':
      return addCalendarDays(day, amount);
    case 'week':
      return addCalendarDays(day, amount * 7);
    case 'month':
      return shiftCalendarMonths(day, amount, preferredDay);
    case 'year':
      return shiftCalendarMonths(day, amount * 12, preferredDay);
    default:
      return day;
  }
}

/**
 * Step the active view and return the next `{ date, anchorDay }`.
 *
 * Month/year steps keep the preferred day-of-month so landing in a shorter
 * month (Jan 31 -> Feb 28) does not make the following step drift (Mar 28).
 * Day/week steps reset the anchor to the day actually reached.
 */
export function stepTimelinePeriod(view, day, amount, anchorDay = dayOfMonth(day)) {
  if (!isCalendarDay(day) || !Number.isInteger(amount)) {
    return { date: day, anchorDay: dayOfMonth(day) };
  }
  const preferredDay = normalizeAnchorDay(anchorDay, day);
  const nextDate = shiftTimelineDate(view, day, amount, preferredDay);
  if (view === 'month' || view === 'year') {
    return { date: nextDate, anchorDay: preferredDay };
  }
  return { date: nextDate, anchorDay: dayOfMonth(nextDate) };
}

function relativeDayPrefix(day, today) {
  if (!isCalendarDay(today)) return '';
  if (day === today) return 'Today';
  if (day === addCalendarDays(today, -1)) return 'Yesterday';
  if (day === addCalendarDays(today, 1)) return 'Tomorrow';
  return '';
}

function formatWeekRange(start, end) {
  const [startYear, startMonth] = start.split('-').map(Number);
  const [endYear, endMonth, endDay] = end.split('-').map(Number);
  const startLabel = shortMonthDayFormatter.format(parseDay(start));
  const endLabel = shortMonthDayFormatter.format(parseDay(end));
  if (startYear === endYear) {
    if (startMonth === endMonth) return `${startLabel} – ${endDay}, ${startYear}`;
    return `${startLabel} – ${endLabel}, ${startYear}`;
  }
  return `${startLabel}, ${startYear} – ${endLabel}, ${endYear}`;
}

/**
 * Period heading for the active view, e.g. "Today · Thursday, March 5, 2026"
 * for the day view or "March 2025" for the month view.
 */
export function formatPeriodLabel(view, day, today = '') {
  if (!isCalendarDay(day)) return '';
  if (view === 'day') {
    const label = fullDayFormatter.format(parseDay(day));
    const relative = relativeDayPrefix(day, today);
    return relative ? `${relative} · ${label}` : label;
  }
  if (view === 'week') {
    const offset = (parseDay(day).getUTCDay() + 6) % 7;
    const start = addCalendarDays(day, -offset);
    return formatWeekRange(start, addCalendarDays(start, 6));
  }
  if (view === 'month') return monthYearFormatter.format(parseDay(day));
  if (view === 'year') return day.slice(0, 4);
  return '';
}

/** Short heading for a non-empty timeline bucket. */
export function formatBucketLabel(view, bucket) {
  const start = bucket?.start;
  if (!isCalendarDay(start)) return '';
  const date = parseDay(start);
  if (view === 'year') return monthNameFormatter.format(date);
  if (view === 'week' || view === 'month') return shortDayFormatter.format(date);
  if (view === 'day') return fullDayFormatter.format(date);
  return '';
}

/** "March 5" for the "On this day" subtitle (LM-253). */
export function formatMonthDay(day) {
  return isCalendarDay(day) ? monthDayFormatter.format(parseDay(day)) : '';
}

/** "1 year ago" / "3 years ago" for On This Day groups (LM-253). */
export function formatYearsAgo(yearsAgo) {
  if (!Number.isInteger(yearsAgo) || yearsAgo < 1) return '';
  return yearsAgo === 1 ? '1 year ago' : `${yearsAgo} years ago`;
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

/**
 * Resolve the Timeline page state from the URL (?view=&date=&anchorDay=).
 * Unknown or malformed values fall back to the day view anchored on `today`,
 * so a hand-edited URL never sends invalid params to the API.
 *
 * `anchorDay` carries the preferred day-of-month across month/year steps that
 * clamped to a shorter month (Feb 28 with anchorDay=31), so the following
 * step lands on Mar 31 rather than drifting to Mar 28.
 */
export function resolveTimelineParams(searchParams, today = todayCalendarDay()) {
  const fallbackToday = isCalendarDay(today) ? today : todayCalendarDay();
  const rawView = searchParams?.get?.('view');
  const rawDate = searchParams?.get?.('date');
  const view = TIMELINE_VIEWS.includes(rawView) ? rawView : 'day';
  const date = isCalendarDay(rawDate) ? rawDate : fallbackToday;

  const actualDay = dayOfMonth(date);
  const rawAnchorDay = searchParams?.get?.('anchorDay');
  let anchorDay = actualDay;
  if ((view === 'month' || view === 'year') && /^\d{1,2}$/.test(rawAnchorDay ?? '')) {
    const parsedAnchor = Number(rawAnchorDay);
    if (parsedAnchor >= actualDay && parsedAnchor <= 31) anchorDay = parsedAnchor;
  }

  return { view, date, anchorDay };
}

/**
 * Parse the "Jump to date or year" input (LM-252).
 * - A full date keeps the current view and anchors on that day.
 * - A bare year switches to the year view on January 1 of that year.
 */
export function parseTimelineJump(raw, currentView = 'day') {
  const value = String(raw ?? '').trim();
  if (!value) {
    return { status: 'invalid', error: 'Enter a date (YYYY-MM-DD) or a year (YYYY).' };
  }

  if (YEAR_PATTERN.test(value)) {
    const year = Number(value);
    if (year < MIN_JUMP_YEAR || year > MAX_JUMP_YEAR) {
      return { status: 'invalid', error: 'Enter a year between 1000 and 9999.' };
    }
    return { status: 'valid', view: 'year', date: `${value}-01-01` };
  }

  const year = Number(value.slice(0, 4));
  if (!isCalendarDay(value) || year < MIN_JUMP_YEAR || year > MAX_JUMP_YEAR) {
    return { status: 'invalid', error: 'Enter a real date like 2025-03-05, or a year like 2025.' };
  }
  return {
    status: 'valid',
    view: TIMELINE_VIEWS.includes(currentView) ? currentView : 'day',
    date: value,
  };
}
