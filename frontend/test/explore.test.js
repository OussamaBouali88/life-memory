import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  exploreYearRange,
  groupMemoriesByYear,
  pickRandomMemory,
} from '../src/lib/explore.js';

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

test('pickRandomMemory is deterministic with injected random', () => {
  const memories = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.equal(pickRandomMemory(memories, () => 0), memories[0]);
  assert.equal(pickRandomMemory(memories, () => 0.5), memories[1]);
  assert.equal(pickRandomMemory(memories, () => 0.9999), memories[2]);
  assert.equal(pickRandomMemory([], () => 0.5), null);
});

test('exploreYearRange builds a valid calendar range and rejects bad years', () => {
  assert.deepEqual(exploreYearRange(2024), {
    dateFrom: '2024-01-01',
    dateTo: '2024-12-31',
  });
  assert.equal(exploreYearRange('not-a-year'), null);
  assert.equal(exploreYearRange(2024.5), null);
});
