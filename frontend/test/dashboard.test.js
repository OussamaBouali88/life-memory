import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  activityWindow,
  buildDashboardStats,
  dashboardPanel,
  recentMemories,
  topCategories,
} from '../src/lib/dashboard.js';

test('dashboardPanel gives loading and error priority over data', () => {
  assert.equal(dashboardPanel({ loading: true, error: '', stats: null }), 'loading');
  assert.equal(dashboardPanel({ loading: true, error: 'Failed', stats: { totalMemories: 2 } }), 'loading');
  assert.equal(dashboardPanel({ loading: false, error: 'Failed', stats: { totalMemories: 2 } }), 'error');
  assert.equal(dashboardPanel({ loading: false, error: '', stats: null }), 'empty');
  assert.equal(dashboardPanel({ loading: false, error: '', stats: { totalMemories: 0 } }), 'ready');
});

test('buildDashboardStats reflects real statistics and defaults missing fields to zero', () => {
  assert.deepEqual(
    buildDashboardStats({
      totalMemories: 4,
      favorites: 2,
      totalMedia: 1,
      monthlyActivity: [{ month: '2024-05', count: 2 }, { month: '2024-06', count: 1 }],
    }).map(({ key, value }) => [key, value]),
    [
      ['memories', 4],
      ['favorites', 2],
      ['media', 1],
      ['activeMonths', 2],
    ],
  );

  assert.deepEqual(
    buildDashboardStats({}).map(({ value }) => value),
    [0, 0, 0, 0],
  );
  assert.deepEqual(
    buildDashboardStats(null).map(({ value }) => value),
    [0, 0, 0, 0],
  );
});

test('recentMemories sorts by createdAt descending and caps the list', () => {
  const memories = [
    { id: 'a', title: 'Oldest', createdAt: '2024-01-01T00:00:00.000Z' },
    { id: 'b', title: 'Newest', createdAt: '2024-03-01T00:00:00.000Z' },
    { id: 'c', title: 'Middle', createdAt: '2024-02-01T00:00:00.000Z' },
  ];

  assert.deepEqual(recentMemories(memories, 2).map((m) => m.id), ['b', 'c']);
  assert.deepEqual(recentMemories(memories).map((m) => m.id), ['b', 'c', 'a']);
  assert.deepEqual(recentMemories(null), []);
  assert.deepEqual(recentMemories(memories, 0), []);
});

test('activityWindow keeps the latest months in chronological order', () => {
  const months = ['2024-01', '2024-02', '2024-03', '2024-04', '2024-05', '2024-06', '2024-07'].map(
    (month) => ({ month, count: 1 }),
  );
  assert.deepEqual(activityWindow(months, 3).map((item) => item.month), ['2024-05', '2024-06', '2024-07']);
  assert.deepEqual(activityWindow(null), []);
});

test('topCategories caps the list and tolerates missing data', () => {
  const stats = {
    topCategories: ['A', 'B', 'C', 'D', 'E'].map((name) => ({ name, count: 1 })),
  };
  assert.deepEqual(topCategories(stats, 2).map((c) => c.name), ['A', 'B']);
  assert.deepEqual(topCategories(null), []);
});
