import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applyOptimisticFavoriteToggle,
  revertOptimisticFavoriteToggle,
  formatAdminSongCount,
} from './optimisticUpdates.js';

test('applyOptimisticFavoriteToggle adds and removes favorites immediately without duplicates', () => {
  const initial = [{ id: 'a', title: 'Alpha' }];

  const added = applyOptimisticFavoriteToggle({
    currentFavorites: initial,
    trackId: 'b',
    fallbackTrack: { id: 'b', title: 'Beta' },
    shouldBeFavorite: true,
  });
  assert.deepEqual(added.map((t) => t.id), ['b', 'a']);

  const deduped = applyOptimisticFavoriteToggle({
    currentFavorites: added,
    trackId: 'b',
    fallbackTrack: { id: 'b', title: 'Beta' },
    shouldBeFavorite: true,
  });
  assert.equal(deduped.length, 2);

  const removed = applyOptimisticFavoriteToggle({
    currentFavorites: added,
    trackId: 'a',
    shouldBeFavorite: false,
  });
  assert.deepEqual(removed.map((t) => t.id), ['b']);
});

test('revertOptimisticFavoriteToggle preserves concurrent toggles on other tracks', () => {
  // User had [a, b], toggled b off (optimistically [a]), then toggled c on ([c, a]).
  // Now removing b fails — b must return WITHOUT wiping out c!
  const current = [
    { id: 'c', title: 'Gamma' },
    { id: 'a', title: 'Alpha' },
  ];

  const reverted = revertOptimisticFavoriteToggle({
    currentFavorites: current,
    trackId: 'b',
    wasFavorite: true,
    previousTrack: { id: 'b', title: 'Beta' },
    previousIndex: 1,
  });
  assert.deepEqual(reverted.map((t) => t.id), ['c', 'b', 'a']);
});

test('formatAdminSongCount hides partial counts before initial load and shows exact total after', () => {
  assert.deepEqual(
    formatAdminSongCount({ hasLoaded: false, total: 10 }),
    { headerCount: '—', toolbarRatio: 'Loading…' },
  );

  assert.deepEqual(
    formatAdminSongCount({ hasLoaded: true, total: 212, filteredTotal: 212, hasSearch: false }),
    { headerCount: '212', toolbarRatio: '212' },
  );

  assert.deepEqual(
    formatAdminSongCount({ hasLoaded: true, total: 212, filteredTotal: 7, hasSearch: true }),
    { headerCount: '212', toolbarRatio: '7 / 212' },
  );
});
