import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applyFavoriteResponse,
  favoriteCounts,
  favoriteRequest,
} from '../src/lib/favorites.js';

test('favoriteRequest uses PUT to add and DELETE to remove', () => {
  assert.deepEqual(favoriteRequest('abc-123', false), {
    method: 'put',
    url: '/api/favorites/abc-123',
  });
  assert.deepEqual(favoriteRequest('abc-123', true), {
    method: 'delete',
    url: '/api/favorites/abc-123',
  });
});

test('applyFavoriteResponse trusts the server flag and preserves other fields', () => {
  const memory = { id: 'm1', title: 'Coast', isFavorite: false, tagIds: ['t1'] };
  const added = applyFavoriteResponse(memory, { isFavorite: true, updatedAt: '2026-01-01T00:00:00Z' });
  assert.equal(added.isFavorite, true);
  assert.equal(added.title, 'Coast');
  assert.deepEqual(added.tagIds, ['t1']);
  assert.equal(added.updatedAt, '2026-01-01T00:00:00Z');

  const removed = applyFavoriteResponse(added, { isFavorite: false });
  assert.equal(removed.isFavorite, false);
  assert.equal(removed.updatedAt, '2026-01-01T00:00:00Z');

  // Fallback when a response omits the flag.
  assert.equal(applyFavoriteResponse(memory, {}).isFavorite, true);
});

test('favoriteCounts summarizes favorites across memories', () => {
  assert.deepEqual(favoriteCounts([]), { favorites: 0, total: 0 });
  assert.deepEqual(
    favoriteCounts([{ isFavorite: true }, { isFavorite: false }, { isFavorite: true }]),
    { favorites: 2, total: 3 },
  );
});
