import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addCalendarDays,
  dayOfMonth,
  formatBucketLabel,
  formatMemoryMoment,
  formatMonthDay,
  formatPeriodLabel,
  formatYearsAgo,
  isCalendarDay,
  parseTimelineJump,
  resolveTimelineParams,
  shiftTimelineDate,
  stepTimelinePeriod,
  todayCalendarDay,
} from '../src/lib/timeline.js';

test('calendar day helpers use UTC and reject impossible dates', () => {
  assert.equal(todayCalendarDay(new Date('2026-03-05T15:30:00.000Z')), '2026-03-05');
  // 23:30 in New York is already the next UTC day.
  assert.equal(todayCalendarDay(new Date('2026-03-05T23:30:00-05:00')), '2026-03-06');

  assert.equal(isCalendarDay('2024-02-29'), true);
  assert.equal(isCalendarDay('2025-02-29'), false);
  assert.equal(isCalendarDay('2026-02-30'), false);
  assert.equal(isCalendarDay('2026-13-01'), false);
  assert.equal(isCalendarDay('2025-1-1'), false);
  assert.equal(isCalendarDay('today'), false);
  assert.equal(isCalendarDay(''), false);
  assert.equal(isCalendarDay(null), false);
  assert.equal(isCalendarDay(undefined), false);

  assert.equal(dayOfMonth('2025-01-31'), 31);
  assert.equal(dayOfMonth('2024-02-29'), 29);
  assert.equal(dayOfMonth('bad'), 1);
});

test('addCalendarDays crosses month, year and leap-day boundaries', () => {
  assert.equal(addCalendarDays('2025-03-05', 1), '2025-03-06');
  assert.equal(addCalendarDays('2025-03-01', -1), '2025-02-28');
  assert.equal(addCalendarDays('2024-03-01', -1), '2024-02-29');
  assert.equal(addCalendarDays('2024-12-31', 1), '2025-01-01');
  assert.equal(addCalendarDays('2025-01-01', -1), '2024-12-31');
  assert.equal(addCalendarDays('2025-03-05', 0), '2025-03-05');

  // Invalid input is returned unchanged instead of producing NaN dates.
  assert.equal(addCalendarDays('2025-02-30', 1), '2025-02-30');
  assert.equal(addCalendarDays('2025-03-05', 1.5), '2025-03-05');
});

test('shiftTimelineDate moves by one unit of the active view', () => {
  assert.equal(shiftTimelineDate('day', '2025-03-05', 1), '2025-03-06');
  assert.equal(shiftTimelineDate('day', '2025-03-05', -1), '2025-03-04');

  assert.equal(shiftTimelineDate('week', '2025-03-05', 1), '2025-03-12');
  assert.equal(shiftTimelineDate('week', '2024-12-31', 1), '2025-01-07');
  assert.equal(shiftTimelineDate('week', '2025-01-01', -1), '2024-12-25');

  assert.equal(shiftTimelineDate('month', '2025-01-31', 1), '2025-02-28');
  assert.equal(shiftTimelineDate('month', '2024-01-31', 1), '2024-02-29');
  assert.equal(shiftTimelineDate('month', '2025-03-31', -1), '2025-02-28');
  assert.equal(shiftTimelineDate('month', '2024-03-31', -1), '2024-02-29');
  assert.equal(shiftTimelineDate('month', '2025-12-15', 1), '2026-01-15');
  assert.equal(shiftTimelineDate('month', '2025-01-15', -1), '2024-12-15');

  assert.equal(shiftTimelineDate('year', '2025-06-15', 1), '2026-06-15');
  assert.equal(shiftTimelineDate('year', '2025-06-15', -1), '2024-06-15');
  assert.equal(shiftTimelineDate('year', '2024-02-29', 1), '2025-02-28');
  assert.equal(shiftTimelineDate('year', '2024-02-29', -1), '2023-02-28');

  assert.equal(shiftTimelineDate('decade', '2025-06-15', 1), '2025-06-15');
});

test('month and year stepping preserves the anchor day across shorter months', () => {
  // Two-step month navigation from Jan 31 must land on Mar 31, not Mar 28.
  let cursor = { date: '2025-01-31', anchorDay: dayOfMonth('2025-01-31') };
  cursor = stepTimelinePeriod('month', cursor.date, 1, cursor.anchorDay);
  assert.deepEqual(cursor, { date: '2025-02-28', anchorDay: 31 });
  cursor = stepTimelinePeriod('month', cursor.date, 1, cursor.anchorDay);
  assert.deepEqual(cursor, { date: '2025-03-31', anchorDay: 31 });

  // Stepping back recovers Jan 31 from Feb 28 as well.
  cursor = stepTimelinePeriod('month', '2025-03-31', -1, 31);
  assert.deepEqual(cursor, { date: '2025-02-28', anchorDay: 31 });
  cursor = stepTimelinePeriod('month', cursor.date, -1, cursor.anchorDay);
  assert.deepEqual(cursor, { date: '2025-01-31', anchorDay: 31 });

  // Day and week stepping reset the anchor to the day that was actually reached.
  assert.deepEqual(stepTimelinePeriod('day', '2025-01-31', 1, 31), {
    date: '2025-02-01',
    anchorDay: 1,
  });
  assert.deepEqual(stepTimelinePeriod('week', '2025-01-31', 1, 31), {
    date: '2025-02-07',
    anchorDay: 7,
  });

  // Leap day survives year steps once the calendar reaches the next leap year.
  let leap = { date: '2024-02-29', anchorDay: 29 };
  leap = stepTimelinePeriod('year', leap.date, 1, leap.anchorDay);
  assert.deepEqual(leap, { date: '2025-02-28', anchorDay: 29 });
  leap = stepTimelinePeriod('year', leap.date, 3, leap.anchorDay);
  assert.deepEqual(leap, { date: '2028-02-29', anchorDay: 29 });
});

test('formatPeriodLabel describes the anchored period', () => {
  assert.equal(
    formatPeriodLabel('day', '2026-03-05', '2026-03-05'),
    'Today · Thursday, March 5, 2026',
  );
  assert.equal(
    formatPeriodLabel('day', '2026-03-04', '2026-03-05'),
    'Yesterday · Wednesday, March 4, 2026',
  );
  assert.equal(
    formatPeriodLabel('day', '2026-03-06', '2026-03-05'),
    'Tomorrow · Friday, March 6, 2026',
  );
  assert.equal(
    formatPeriodLabel('day', '2025-03-05', '2026-03-05'),
    'Wednesday, March 5, 2025',
  );

  // A week is anchored Monday to Sunday, whatever day of it is supplied.
  assert.equal(formatPeriodLabel('week', '2025-03-05'), 'Mar 3 – 9, 2025');
  assert.equal(formatPeriodLabel('week', '2025-03-09'), 'Mar 3 – 9, 2025');
  assert.equal(formatPeriodLabel('week', '2025-03-31'), 'Mar 31 – Apr 6, 2025');
  assert.equal(formatPeriodLabel('week', '2024-12-31'), 'Dec 30, 2024 – Jan 5, 2025');

  assert.equal(formatPeriodLabel('month', '2025-03-05'), 'March 2025');
  assert.equal(formatPeriodLabel('year', '2025-03-05'), '2025');
  assert.equal(formatPeriodLabel('day', 'not-a-date', '2026-03-05'), '');
  assert.equal(formatPeriodLabel('decade', '2025-03-05'), '');
});

test('formatBucketLabel labels non-empty timeline buckets', () => {
  assert.equal(formatBucketLabel('week', { start: '2025-03-03' }), 'Mon, Mar 3');
  assert.equal(formatBucketLabel('month', { start: '2025-03-05' }), 'Wed, Mar 5');
  assert.equal(formatBucketLabel('year', { start: '2025-03-01' }), 'March');
  assert.equal(formatBucketLabel('day', { start: '2025-03-05' }), 'Wednesday, March 5, 2025');
  assert.equal(formatBucketLabel('month', null), '');
});

test('formatMonthDay, formatYearsAgo and formatMemoryMoment format UTC labels', () => {
  assert.equal(formatMonthDay('2026-03-05'), 'March 5');
  assert.equal(formatMonthDay('bad'), '');

  assert.equal(formatYearsAgo(1), '1 year ago');
  assert.equal(formatYearsAgo(3), '3 years ago');
  assert.equal(formatYearsAgo(0), '');
  assert.equal(formatYearsAgo(1.5), '');

  assert.equal(formatMemoryMoment('2025-03-05T00:00:00.000Z'), 'Mar 5, 2025');
  assert.equal(formatMemoryMoment('2025-03-05'), 'Mar 5, 2025');
  assert.match(formatMemoryMoment('2025-03-05T18:30:00.000Z'), /^Mar 5, 2025, 6:30\sPM$/);
  assert.equal(formatMemoryMoment(null), '');
  assert.equal(formatMemoryMoment('not-a-date'), '');
});

test('formatMemoryMoment keeps the UTC day in negative-offset timezones', async () => {
  const original = process.env.TZ;
  process.env.TZ = 'America/New_York';
  try {
    const fresh = await import(`../src/lib/timeline.js?tz=${Date.now()}`);
    const local = new Intl.DateTimeFormat('en', { dateStyle: 'medium' });
    // Prove the process timezone is active: local time would show the previous day.
    assert.equal(local.format(new Date('2025-08-12T00:00:00.000Z')), 'Aug 11, 2025');
    assert.equal(fresh.formatMemoryMoment('2025-08-12T00:00:00.000Z'), 'Aug 12, 2025');
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});

test('resolveTimelineParams reads valid URL params and falls back safely', () => {
  const today = '2026-03-05';

  assert.deepEqual(resolveTimelineParams(new URLSearchParams(), today), {
    view: 'day',
    date: today,
    anchorDay: 5,
  });
  assert.deepEqual(
    resolveTimelineParams(new URLSearchParams('view=month&date=2024-02-29'), today),
    { view: 'month', date: '2024-02-29', anchorDay: 29 },
  );
  assert.deepEqual(
    resolveTimelineParams(new URLSearchParams('view=decade&date=2025-02-30'), today),
    { view: 'day', date: today, anchorDay: 5 },
  );
  assert.deepEqual(
    resolveTimelineParams(new URLSearchParams('view=year&date=2024-02-30'), today),
    { view: 'year', date: today, anchorDay: 5 },
  );
  assert.deepEqual(
    resolveTimelineParams(new URLSearchParams('view=week&date=not-a-date'), today),
    { view: 'week', date: today, anchorDay: 5 },
  );
});

test('resolveTimelineParams keeps a preserved anchor day only when it is valid', () => {
  const today = '2026-03-05';

  assert.deepEqual(
    resolveTimelineParams(new URLSearchParams('view=month&date=2025-02-28&anchorDay=31'), today),
    { view: 'month', date: '2025-02-28', anchorDay: 31 },
  );
  assert.deepEqual(
    resolveTimelineParams(new URLSearchParams('view=year&date=2025-02-28&anchorDay=31'), today),
    { view: 'year', date: '2025-02-28', anchorDay: 31 },
  );

  // An anchor smaller than the current day, out of range, or non-numeric is ignored.
  for (const raw of ['12', '0', '32', '31x', '']) {
    const params = new URLSearchParams(`view=month&date=2025-02-28&anchorDay=${raw}`);
    assert.deepEqual(
      resolveTimelineParams(params, today),
      { view: 'month', date: '2025-02-28', anchorDay: 28 },
      `anchorDay=${raw}`,
    );
  }

  // Day/week views reset the anchor to the day actually selected.
  assert.deepEqual(
    resolveTimelineParams(new URLSearchParams('view=day&date=2025-01-15&anchorDay=31'), today),
    { view: 'day', date: '2025-01-15', anchorDay: 15 },
  );
});

test('parseTimelineJump jumps to a date in the current view or a year in year view', () => {
  assert.deepEqual(parseTimelineJump('2025-03-05', 'week'), {
    status: 'valid',
    view: 'week',
    date: '2025-03-05',
  });
  assert.deepEqual(parseTimelineJump('  2024-02-29  ', 'month'), {
    status: 'valid',
    view: 'month',
    date: '2024-02-29',
  });
  assert.deepEqual(parseTimelineJump('2023', 'day'), {
    status: 'valid',
    view: 'year',
    date: '2023-01-01',
  });
  assert.deepEqual(parseTimelineJump('2026-03-05', 'year'), {
    status: 'valid',
    view: 'year',
    date: '2026-03-05',
  });
  assert.deepEqual(parseTimelineJump('2025-03-05', 'unknown'), {
    status: 'valid',
    view: 'day',
    date: '2025-03-05',
  });

  for (const invalid of ['', '   ', '2025-02-30', '2025-13-01', '05/03/2025', 'abc', '999', '0999', '0999-01-01']) {
    const result = parseTimelineJump(invalid, 'day');
    assert.equal(result.status, 'invalid', `expected "${invalid}" to be rejected`);
    assert.ok(result.error.length > 0);
  }
});
