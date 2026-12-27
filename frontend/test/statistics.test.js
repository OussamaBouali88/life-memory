import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMonth, statisticsPanel } from '../src/lib/statistics.js';

test('formatMonth formats UTC YYYY-MM buckets without timezone drift', () => {
  assert.equal(formatMonth('2024-05'), 'May 2024');
  assert.equal(formatMonth('2024-01'), 'Jan 2024');
  assert.equal(formatMonth('2025-12'), 'Dec 2025');
  assert.equal(formatMonth('not-a-month'), 'not-a-month');
});

test('statisticsPanel gives loading and error priority over the empty state', () => {
  assert.equal(statisticsPanel(true, '', null), 'loading');
  assert.equal(statisticsPanel(true, 'Request failed', null), 'loading');
  assert.equal(statisticsPanel(false, 'Request failed', null), 'error');
  assert.equal(statisticsPanel(false, 'Request failed', { totalMemories: 3 }), 'error');
  assert.equal(statisticsPanel(false, '', null), 'empty');
  assert.equal(statisticsPanel(false, '', { totalMemories: 0 }), 'empty');
  assert.equal(statisticsPanel(false, '', { totalMemories: 3 }), 'ready');
});
