export function formatTime(value) {
  if (!Number.isFinite(value) || value < 0) {
    return '0:00';
  }

  const totalSeconds = Math.floor(value);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = String(totalSeconds % 60).padStart(2, '0');

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`;
  }

  return `${minutes}:${seconds}`;
}

export function getTrackCover(track) {
  return (
    track.thumbnailUrl ||
    track.cover ||
    ''
  );
}

export function normalizeTrack(track) {
  const hasMusicFiles =
    Array.isArray(track.musicFiles) && track.musicFiles.length > 0;
  const youtubeSource = Array.isArray(track.sources)
    ? track.sources.find(
        (entry) => entry?.provider === 'youtube' && entry?.sourceId,
      )
    : null;
  const derivedYoutubeId =
    track.youtubeId ||
    track.youtubeVideoId ||
    youtubeSource?.sourceId ||
    '';
  const derivedSource =
    track.source ||
    (!hasMusicFiles && derivedYoutubeId ? 'youtube' : '');

  return {
    id: track.id,

    title:
      track.title ||
      'Untitled Track',

    artist:
      track.artist ||
      'Unknown Artist',

    album:
      track.album ||
      track.albumRecord?.name ||
      'Single',

    albumId:
      track.albumId ||
      track.albumRecord?.id ||
      '',

    albumArtist:
      track.albumArtist ||
      track.albumRecord?.albumArtist ||
      '',

    albumRecord:
      track.albumRecord && typeof track.albumRecord === 'object'
        ? {
            id: track.albumRecord.id,
            name: track.albumRecord.name,
            albumArtist: track.albumRecord.albumArtist,
            type: track.albumRecord.type,
            releaseYear: track.albumRecord.releaseYear,
            releaseDate: track.albumRecord.releaseDate,
            thumbnailUrl: track.albumRecord.thumbnailUrl,
          }
        : undefined,

    releaseYear:
      track.releaseYear ??
      track.albumRecord?.releaseYear ??
      null,

    trackNumber:
      track.trackNumber ?? null,

    discNumber:
      track.discNumber ?? null,

    artistId:
      track.artistId ||
      (Array.isArray(track.artists) ? track.artists[0]?.artistId : '') ||
      '',

    artists:
      Array.isArray(track.artists) ? track.artists : undefined,

    duration:
      Number(track.duration) ||
      0,

    thumbnailUrl:
      getTrackCover(track),

    /*
     * Existing playable audio URL.
     *
     * Used by tracks that already have their
     * own backend/storage audio URL.
     */
    audioUrl:
      track.audioUrl,

    /*
     * Existing source URL.
     *
     * Keep this for library tracks and
     * other existing track data.
     */
    sourceUrl:
      track.sourceUrl ||
      youtubeSource?.sourceUrl,

    /*
     * YouTube video ID.
     *
     * Example:
     * q-RP99S_qK0
     */
    youtubeId:
      derivedYoutubeId,

    /*
     * Track source.
     *
     * Examples:
     * "youtube"
     * "mega"
     */
    source:
      derivedSource,

    sources:
      Array.isArray(track.sources) ? track.sources : undefined,

    musicFiles:
      Array.isArray(track.musicFiles) ? track.musicFiles : undefined,

    /*
     * Existing behavior preserved.
     */
    playable:
      track.playable !== false,
  };
}