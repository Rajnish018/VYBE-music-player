import { test } from 'vitest';
import assert from 'node:assert/strict';
import { buildAlbumRoute, deduplicateAlbumRecommendations, getAlbumIdentity, getAlbumLookupSelection, selectAlbumDetailTracks } from '../src/utils/album.js';

test('canonical album route omits albumArtist and preserves artist disambiguation', () => {
  assert.equal(buildAlbumRoute('Awarapan 2'), '/albums/Awarapan%202');
  assert.equal(buildAlbumRoute('Awarapan 2', 'artist-uuid'), '/albums/Awarapan%202?artistId=artist-uuid');
});

test('artist album links retain both legacy artist and stable album identifiers', () => {
  assert.equal(
    buildAlbumRoute('Cocktail 2', '31b90aa6f5bd53484f7164babdf5197d', 'album-id'),
    '/albums/Cocktail%202?artistId=31b90aa6f5bd53484f7164babdf5197d&albumId=album-id',
  );
});

test('album identity separates artists while normalizing title and artist whitespace/case', () => {
  assert.equal(getAlbumIdentity('  AWARAPAN   2 ', ' MITHOON '), getAlbumIdentity('Awarapan 2', 'Mithoon'));
  assert.notEqual(getAlbumIdentity('Awarapan 2', 'Mithoon'), getAlbumIdentity('Awarapan 2', 'Pritam'));
});

test('album identity uses linked artist IDs when available', () => {
  const first = { album: 'Same title', albumArtist: 'Artist', artists: [{ artistId: 'artist-1', artist: { name: 'Artist' } }] };
  const second = { ...first, artists: [{ artistId: 'artist-2', artist: { name: 'Artist' } }] };
  assert.notEqual(getAlbumIdentity(first), getAlbumIdentity(second));
});

test('album browsing groups tracks by persisted Album.id instead of per-track performers', () => {
  const first = { albumId: 'album-1', album: 'Awarapan 2', artist: 'Mithoon' };
  const second = { albumId: 'album-1', album: 'Awarapan 2', artist: 'Saaj Bhatt' };
  assert.equal(getAlbumIdentity(first), getAlbumIdentity(second));
});

test('recommendation URL is canonical and identical titles by different artists remain distinct', () => {
  assert.equal(buildAlbumRoute('Awarapan 2'), '/albums/Awarapan%202');
  const albums = deduplicateAlbumRecommendations([
    { name: 'Awarapan 2', artist: 'Mithoon', artistId: 'artist-1', releaseYear: 2025 },
    { name: ' Awarapan   2 ', artist: 'Mithoon', artistId: 'artist-1', releaseYear: 2025 },
    { name: 'Awarapan 2', artist: 'Saaj Bhatt', artistId: 'artist-2', releaseYear: 2026 },
  ]);
  assert.equal(albums.length, 2);
});

test('same artist and title from different release years remain distinct recommendations', () => {
  const albums = deduplicateAlbumRecommendations([
    { name: 'Same album', artist: 'Artist', artistId: 'artist-1', releaseYear: 2025 },
    { name: 'Same album', artist: 'Artist', artistId: 'artist-1', releaseYear: 2026 },
  ]);
  assert.equal(albums.length, 2);
});

test('album detail prefers route state and retains compatibility with old query links', () => {
  const oldLink = new URLSearchParams('artistId=legacy-id&albumArtist=Legacy+Artist');
  assert.deepEqual(getAlbumLookupSelection(null, oldLink), {
    albumId: '', artistId: 'legacy-id', albumArtist: 'Legacy Artist', releaseYear: '',
  });
  assert.deepEqual(getAlbumLookupSelection({ albumId: 'album-id', artistId: 'selected-id', releaseYear: 2026 }, oldLink), {
    albumId: 'album-id', artistId: 'selected-id', albumArtist: 'Legacy Artist', releaseYear: 2026,
  });
});

test('stable Album.id detail trusts its linked tracks even when track album labels vary', () => {
  const tracks = [
    { id: 'one', album: 'Musafir Cafe' },
    { id: 'two', album: 'Musafir Cafe (Songs from the Netflix Series)' },
  ];
  assert.deepEqual(selectAlbumDetailTracks({ tracks }, 'Musafir Cafe', true), tracks);
});

test('legacy title-only detail still filters tracks for same-name album protection', () => {
  const tracks = [
    { id: 'one', album: 'Musafir Cafe' },
    { id: 'other-release', album: 'Musafir Cafe Unplugged' },
  ];
  assert.deepEqual(selectAlbumDetailTracks({ tracks }, 'Musafir Cafe', false), [tracks[0]]);
});
