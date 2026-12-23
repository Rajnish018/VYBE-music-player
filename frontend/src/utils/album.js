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

const GENERIC_PLACEHOLDER_ALBUMS = new Set([
  '',
  'single',
  'youtube',
  'unknown album',
  'unknown',
]);

export function isGenericSingleAlbum(name) {
  return GENERIC_PLACEHOLDER_ALBUMS.has(normalizeAlbumPart(name));
}

export function isAppearsOnForArtist(tracks = [], artistId = '', artistNormalizedName = '') {
  if (!Array.isArray(tracks) || tracks.length === 0) return false;
  const cleanId = String(artistId || '').trim();
  const cleanNorm = normalizeAlbumPart(artistNormalizedName);

  let matchedCredit = false;
  let hasPrimaryCredit = false;

  for (const track of tracks) {
    const relations = Array.isArray(track?.artists) ? track.artists : [];
    const match = relations.find((rel) => {
      if (cleanId && (rel?.artistId === cleanId || rel?.artist?.id === cleanId)) return true;
      const relNorm = normalizeAlbumPart(rel?.artist?.normalizedName || rel?.artist?.name);
      return Boolean(cleanNorm && relNorm === cleanNorm);
    });
    if (match) {
      matchedCredit = true;
      const role = String(match?.role || 'PRIMARY').toUpperCase();
      if (role === 'PRIMARY') {
        hasPrimaryCredit = true;
        break;
      }
    }
  }

  return matchedCredit && !hasPrimaryCredit;
}

export function classifyRelease({
  name,
  albumId,
  albumRecord,
  tracks = [],
  artistId = '',
  artistNormalizedName = '',
}) {
  const appearsOn = isAppearsOnForArtist(tracks, artistId, artistNormalizedName);
  const explicitType = String(albumRecord?.type || '').toUpperCase();
  const isStandalone = !albumId || isGenericSingleAlbum(name);
  const trackCount = Array.isArray(tracks) ? tracks.length : 0;
  const totalDuration = (Array.isArray(tracks) ? tracks : []).reduce(
    (sum, track) => sum + (Number(track?.duration) || 0),
    0,
  );

  let label = 'Album';
  let bucket = 'albums';

  if (explicitType === 'SINGLE' || isStandalone) {
    label = 'Single';
    bucket = 'singles';
  } else if (explicitType === 'EP') {
    label = 'EP';
    bucket = 'singles';
  } else if (explicitType === 'COMPILATION') {
    label = 'Compilation';
    bucket = 'albums';
  } else if (trackCount >= 7 || totalDuration >= 1800) {
    label = 'Album';
    bucket = 'albums';
  } else if (trackCount >= 3) {
    label = 'EP';
    bucket = 'singles';
  } else {
    label = 'Single';
    bucket = 'singles';
  }

  if (appearsOn) {
    bucket = 'appearsOn';
  }

  return { label, bucket, appearsOn, isStandalone };
}

