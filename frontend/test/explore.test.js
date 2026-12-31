import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  exploreYearRange,
  formatYearsAgo,
  groupMemoriesByYear,
  onThisDay,
  pickRandomMemory,
  pickRediscoveries,
} from '../src/lib/explore.js';

const now = new Date('2026-06-15T12:00:00.000Z');

test('onThisDay surfaces same-day memories from earlier years only', () => {
  const memories = [
    { id: 'this-year', date: '2026-06-15T00:00:00.000Z' },
    { id: 'last-year', date: '2025-06-15T00:00:00.000Z' },
    { id: 'older', date: '2021-06-15T00:00:00.000Z' },
    { id: 'other-day', date: '2024-06-14T00:00:00.000Z' },
    { id: 'future', date: '2027-06-15T00:00:00.000Z' },
    { id: 'undated', date: null },
  ];

  const result = onThisDay(memories, now);
  assert.deepEqual(result.map((item) => item.id), ['older', 'last-year']);
  assert.deepEqual(result.map((item) => item.yearsAgo), [5, 1]);
  assert.equal('yearsAgo' in memories[0], false, 'input memories are not mutated');
  assert.deepEqual(onThisDay(null, now), []);
});

test('groupMemoriesByYear orders years and memories newest first and skips undated rows', () => {
  const groups = groupMemoriesByYear([
    { id: 'a', date: '2023-03-01T00:00:00.000Z' },
    { id: 'b', date: '2024-12-31T00:00:00.000Z' },
    { id: 'c', date: '2024-01-01T00:00:00.000Z' },
    { id: 'd', date: null },
  ]);

  assert.deepEqual(
    groups.map((group) => [group.year, group.memories.map((m) => m.id)]),
    [
      [2024, ['b', 'c']],
      [2023, ['a']],
    ],
  );
  assert.deepEqual(groupMemoriesByYear(undefined), []);
});

test('pickRandomMemory and pickRediscoveries are deterministic with injected random', () => {
  const memories = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.equal(pickRandomMemory(memories, () => 0), memories[0]);
  assert.equal(pickRandomMemory(memories, () => 0.5), memories[1]);
  assert.equal(pickRandomMemory(memories, () => 0.9999), memories[2]);
  assert.equal(pickRandomMemory([], () => 0.5), null);

  const picks = pickRediscoveries(memories, 2, () => 0);
  assert.equal(picks.length, 2);
  assert.equal(new Set(picks.map((m) => m.id)).size, 2);
  assert.deepEqual(pickRediscoveries(memories, 0), []);
  assert.deepEqual(pickRediscoveries([], 3), []);
});

test('exploreYearRange builds a valid calendar range and rejects bad years', () => {
  assert.deepEqual(exploreYearRange(2024), {
    dateFrom: '2024-01-01',
    dateTo: '2024-12-31',
  });
  assert.equal(exploreYearRange('not-a-year'), null);
  assert.equal(exploreYearRange(2024.5), null);
});

test('formatYearsAgo labels singular and plural correctly', () => {
  assert.equal(formatYearsAgo(1), '1 year ago');
  assert.equal(formatYearsAgo(4), '4 years ago');
  assert.equal(formatYearsAgo(0), 'earlier');
});
