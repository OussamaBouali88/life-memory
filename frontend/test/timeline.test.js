import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addCalendarDays,
  formatDayLabel,
  formatMemoryMoment,
  isCalendarDay,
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

test('formatDayLabel describes the day with relative labels', () => {
  assert.equal(
    formatDayLabel('2026-03-05', '2026-03-05'),
    'Today · Thursday, March 5, 2026',
  );
  assert.equal(
    formatDayLabel('2026-03-04', '2026-03-05'),
    'Yesterday · Wednesday, March 4, 2026',
  );
  assert.equal(
    formatDayLabel('2026-03-06', '2026-03-05'),
    'Tomorrow · Friday, March 6, 2026',
  );
  assert.equal(formatDayLabel('2025-03-05', '2026-03-05'), 'Wednesday, March 5, 2025');
  assert.equal(formatDayLabel('2025-03-05', 'not-a-date'), 'Wednesday, March 5, 2025');
  assert.equal(formatDayLabel('not-a-date', '2026-03-05'), '');
});

test('formatMemoryMoment formats UTC labels', () => {
  assert.equal(formatMemoryMoment('2025-03-05T00:00:00.000Z'), 'Mar 5, 2025');
  assert.equal(formatMemoryMoment('2025-03-05'), 'Mar 5, 2025');
  assert.match(formatMemoryMoment('2025-03-05T18:30:00.000Z'), /^Mar 5, 2025, 6:30\sPM$/);
  assert.equal(formatMemoryMoment(null), '');
  assert.equal(formatMemoryMoment('not-a-date'), '');
});
