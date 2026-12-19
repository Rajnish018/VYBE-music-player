export function normalizeAlbumPart(value) {
  return String(value || '')
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase();
}

export function getAlbumArtist(trackOrAlbum) {
  const albumArtist = String(trackOrAlbum?.albumRecord?.albumArtist || trackOrAlbum?.albumArtist || trackOrAlbum?.artist || '').trim();
  if (albumArtist) return albumArtist;
  const artistRelation = trackOrAlbum?.artists?.find?.((relation) => relation?.artist?.name);
  return String(artistRelation?.artist?.name || '').trim();
}

export function getAlbumArtistId(track) {
  const artistName = normalizeAlbumPart(getAlbumArtist(track));
  const relations = Array.isArray(track?.artists) ? track.artists : [];
  return relations.find((relation) => {
    const artist = relation?.artist;
    return artist && normalizeAlbumPart(artist.normalizedName || artist.name) === artistName;
  })?.artistId || '';
}

export function getAlbumIdentity(nameOrTrack, artist, artistId = '') {
  const isTrack = nameOrTrack && typeof nameOrTrack === 'object';
  const recommendation = isTrack && Object.prototype.hasOwnProperty.call(nameOrTrack, 'name');
  const name = isTrack ? (recommendation ? nameOrTrack.name : (nameOrTrack.albumRecord?.name || nameOrTrack.album)) : nameOrTrack;
  const albumArtist = isTrack ? (recommendation ? nameOrTrack.artist : getAlbumArtist(nameOrTrack)) : artist;
  const resolvedArtistIds = isTrack && recommendation && Array.isArray(nameOrTrack.artistIds)
    ? [...nameOrTrack.artistIds].sort()
    : [];
  const resolvedArtistId = isTrack
    ? (recommendation ? (nameOrTrack.albumId || nameOrTrack.artistId || resolvedArtistIds.join(',')) : (nameOrTrack.albumId || getAlbumArtistId(nameOrTrack)))
    : artistId;
  const normalizedArtist = normalizeAlbumPart(albumArtist);
  const releaseYear = isTrack ? (recommendation ? nameOrTrack.releaseYear : (nameOrTrack.albumRecord?.releaseYear || nameOrTrack.releaseYear)) : '';
  const releaseIdentity = releaseYear ? `::year:${Number(releaseYear)}` : '';
  return `${resolvedArtistId ? `artist-id:${resolvedArtistId}` : `artist:${normalizedArtist || 'unknown'}`}::album:${normalizeAlbumPart(name)}${releaseIdentity}`;
}

export function deduplicateAlbumRecommendations(albums) {
  const unique = new Map();
  (Array.isArray(albums) ? albums : []).forEach((album) => {
    const name = String(album?.name || album?.title || '').trim();
    if (!name) return;
    const identity = getAlbumIdentity(album);
    if (!unique.has(identity)) unique.set(identity, album);
  });
  return [...unique.values()];
}

export function buildAlbumRoute(name, artistId = '', albumId = '') {
  const path = `/albums/${encodeURIComponent(String(name || '').trim())}`;
  const params = new URLSearchParams();
  if (artistId) params.set('artistId', artistId);
  if (albumId) params.set('albumId', albumId);
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

export function getAlbumLookupSelection(routeState, searchParams) {
  return {
    albumId: routeState?.albumId || searchParams?.get('albumId') || '',
    artistId: routeState?.artistId || searchParams?.get('artistId') || '',
    albumArtist: routeState?.albumArtist || searchParams?.get('albumArtist') || '',
    releaseYear: routeState?.releaseYear || searchParams?.get('releaseYear') || '',
  };
}

/**
 * A stable Album.id makes the API's linked-track list authoritative. Legacy
 * title-only routes still need a title filter to avoid mixing same-name albums.
 */
export function selectAlbumDetailTracks(remoteAlbum, albumName, hasStableAlbumId) {
  const tracks = Array.isArray(remoteAlbum?.tracks) ? remoteAlbum.tracks : [];
  if (hasStableAlbumId) return tracks;
  const normalizedAlbumName = normalizeAlbumPart(albumName);
  return tracks.filter((track) => normalizeAlbumPart(track?.album) === normalizedAlbumName);
}
