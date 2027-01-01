import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  fetchAllPages,
  filterMemories,
  hasMedia,
  memoryDateKey,
  normalizeDateInput,
  pageCount,
  sortMemories,
  toMemoryPatch,
  validateMemoryForm,
} from '../src/lib/memories.js';

test('validateMemoryForm uses the shared schema and maps field errors', () => {
  const valid = validateMemoryForm({
    title: '  Sunrise at the coast  ',
    description: 'A calm morning\nwith friends',
    date: '2025-08-12',
    location: '  Essaouira  ',
    categoryId: null,
    tagIds: ['00000000-0000-4000-8000-000000000001'],
    isFavorite: true,
  });
  assert.equal(valid.status, 'valid');
  assert.equal(valid.value.title, 'Sunrise at the coast');
  assert.equal(valid.value.location, 'Essaouira');
  assert.equal(valid.value.isFavorite, true);

  const empty = validateMemoryForm({ title: '   ', date: '' });
  assert.equal(empty.status, 'invalid');
  assert.ok(empty.errors.title);
  assert.equal(empty.errors.date, undefined);

  const tooManyTags = validateMemoryForm({
    title: 'Many tags',
    tagIds: Array.from({ length: 21 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`),
  });
  assert.equal(tooManyTags.status, 'invalid');
  assert.ok(tooManyTags.errors.tagIds);

  const markup = validateMemoryForm({ title: '<script>alert(1)</script>Safe title' });
  assert.equal(markup.status, 'valid');
  assert.equal(markup.value.title, 'Safe title');
});

test('normalizeDateInput and memoryDateKey handle empty and invalid dates', () => {
  assert.equal(normalizeDateInput(''), null);
  assert.equal(normalizeDateInput('   '), null);
  assert.equal(normalizeDateInput(null), null);
  assert.equal(normalizeDateInput('2025-08-12'), '2025-08-12');
  assert.equal(memoryDateKey('2025-08-12T10:00:00.000Z'), '2025-08-12');
  assert.equal(memoryDateKey(''), '');
  assert.equal(memoryDateKey(null), '');
  assert.equal(memoryDateKey('not-a-date'), '');
});

test('toMemoryPatch keeps null category/date for clearing fields', () => {
  assert.deepEqual(toMemoryPatch({ title: 'Edited', categoryId: '', date: null }), {
    title: 'Edited',
    categoryId: null,
    date: null,
  });
});

test('hasMedia and filterMemories cover text, category, tag, favorites and dates', () => {
  const memories = [
    {
      id: 'm1',
      title: 'Sunrise at the coast',
      description: 'Essaouira morning',
      location: 'Essaouira',
      date: '2025-08-12T10:00:00.000Z',
      categoryId: 'c1',
      tagIds: ['t1'],
      isFavorite: true,
      media: [{ id: 'media-1' }],
    },
    {
      id: 'm2',
      title: 'Dinner with family',
      description: '',
      location: 'Home',
      date: '2024-12-21T18:00:00.000Z',
      categoryId: 'c2',
      tagIds: ['t2'],
      isFavorite: false,
    },
  ];

  assert.equal(hasMedia(memories[0]), true);
  assert.equal(hasMedia(memories[1]), false);
  assert.equal(filterMemories(memories, { query: 'ESSAOUIRA' }).length, 1);
  assert.equal(filterMemories(memories, { categoryId: 'c2' })[0].id, 'm2');
  assert.equal(filterMemories(memories, { tagId: 't1' })[0].id, 'm1');
  assert.equal(filterMemories(memories, { favoritesOnly: true }).length, 1);
  assert.equal(filterMemories(memories, { dateFrom: '2025-01-01' }).length, 1);
  assert.equal(filterMemories(memories, { dateTo: '2024-12-31' }).length, 1);
  assert.equal(filterMemories(memories, { media: 'with' }).length, 1);
  assert.equal(filterMemories(memories, { media: 'without' }).length, 1);
});

test('sortMemories orders by newest, oldest, title and favorites without mutating', () => {
  const memories = [
    { id: 'a', title: 'Bravo', date: '2024-01-01T00:00:00.000Z', isFavorite: false },
    { id: 'b', title: 'Alpha', date: '2025-01-01T00:00:00.000Z', isFavorite: true },
    { id: 'c', title: 'Charlie', date: null, isFavorite: false },
  ];

  assert.deepEqual(sortMemories(memories, 'newest').map((m) => m.id), ['b', 'a', 'c']);
  assert.deepEqual(sortMemories(memories, 'oldest').map((m) => m.id), ['a', 'b', 'c']);
  assert.deepEqual(sortMemories(memories, 'title').map((m) => m.id), ['b', 'a', 'c']);
  assert.deepEqual(sortMemories(memories, 'favorites').map((m) => m.id), ['b', 'a', 'c']);
  assert.equal(memories[0].id, 'a');
});

test('pageCount and fetchAllPages read every page of a large memory list', async () => {
  assert.equal(pageCount(0), 1);
  assert.equal(pageCount(100), 1);
  assert.equal(pageCount(101), 2);
  assert.equal(pageCount(230), 3);

  const calls = [];
  const get = async (path, config) => {
    calls.push({ path, ...config.params });
    const page = config.params.page;
    const items =
      page === 1
        ? Array.from({ length: 100 }, (_, i) => ({ id: `m${i}` }))
        : [{ id: 'm100' }, { id: 'm101' }];
    return { data: { memories: items, total: 102 } };
  };

  const memories = await fetchAllPages(get, '/api/memories', 'memories');
  assert.equal(memories.length, 102);
  assert.deepEqual(calls, [
    { path: '/api/memories', page: 1, limit: 100 },
    { path: '/api/memories', page: 2, limit: 100 },
  ]);
});
