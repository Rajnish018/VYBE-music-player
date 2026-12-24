import { useEffect, useMemo, useState } from 'react';
import {
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom';

import Icon from '../../components/Icons';
import CoverImage from '../../components/CoverImage';
import TrackList from '../../components/TrackList';
import { tracksApi } from '../../api';
import { getAlbumLookupSelection, selectAlbumDetailTracks } from '../../utils/album';

import './Albums.css';

const ALBUM_DETAIL_CACHE_TTL_MS = 5 * 60 * 1000;
const ALBUM_DETAIL_CACHE_MAX = 40;
const albumDetailCache = new Map();

function readAlbumDetailCache(key) {
  if (!key) return null;
  const entry = albumDetailCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    albumDetailCache.delete(key);
    return null;
  }
  albumDetailCache.delete(key);
  albumDetailCache.set(key, entry);
  return entry.album;
}

function writeAlbumDetailCache(key, album) {
  if (!key || !album) return;
  if (albumDetailCache.size >= ALBUM_DETAIL_CACHE_MAX) {
    const oldest = albumDetailCache.keys().next().value;
    if (oldest !== undefined) albumDetailCache.delete(oldest);
  }
  albumDetailCache.set(key, {
    album,
    expiresAt: Date.now() + ALBUM_DETAIL_CACHE_TTL_MS,
  });
}

function getAlbumCover(tracks) {
  return (
    tracks.find(
      (track) => track?.thumbnailUrl,
    )?.thumbnailUrl || ''
  );
}

function formatTotalDuration(tracks) {
  const totalSeconds = tracks.reduce((sum, t) => sum + (Number(t?.duration) || 0), 0);
  if (!totalSeconds) return '';
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.round((totalSeconds % 3600) / 60);
  if (hours > 0) return `${hours} hr ${minutes} min`;
  return `${Math.max(1, minutes)} min`;
}

function AlbumDetail({
  token,
  activeTrack,
  isPlaying,
  onPlay,
  onTogglePlayback,
  favoriteIds = new Set(),
  onToggleFavorite,
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const { albumKey } = useParams();
  const [searchParams] = useSearchParams();

  const decodedAlbumKey = decodeURIComponent(
    albumKey || '',
  );
  // Prefer selection metadata carried by recommendation cards so the canonical
  // /albums/<name> URL stays clean. Keep query parsing for existing links.
  const { albumId, artistId, albumArtist, releaseYear } = getAlbumLookupSelection(location.state, searchParams);
  const cacheKey = useMemo(
    () => `${token || ''}|${decodedAlbumKey}|${albumId || ''}|${artistId || ''}|${albumArtist || ''}|${releaseYear || ''}`,
    [token, decodedAlbumKey, albumId, artistId, albumArtist, releaseYear],
  );

  const [remoteAlbum, setRemoteAlbum] = useState(() => readAlbumDetailCache(cacheKey));
  const [albumLoading, setAlbumLoading] = useState(() => !readAlbumDetailCache(cacheKey));
  const [albumError, setAlbumError] = useState('');

  useEffect(() => {
    let cancelled = false;
    const cached = readAlbumDetailCache(cacheKey);
    if (cached) {
      setRemoteAlbum(cached);
      setAlbumLoading(false);
      setAlbumError('');
      return () => { cancelled = true; };
    }

    setRemoteAlbum(null);
    setAlbumLoading(true);
    setAlbumError('');
    tracksApi.getAlbum(decodedAlbumKey, token, artistId, undefined, albumArtist, releaseYear, albumId)
      .then((data) => {
        if (cancelled) return;
        const nextAlbum = data?.album || null;
        if (nextAlbum) writeAlbumDetailCache(cacheKey, nextAlbum);
        setRemoteAlbum(nextAlbum);
      })
      .catch((error) => {
        if (!cancelled) setAlbumError(error?.message || 'Unable to load this album.');
      })
      .finally(() => !cancelled && setAlbumLoading(false));
    return () => { cancelled = true; };
  }, [cacheKey, decodedAlbumKey, token, albumId, artistId, albumArtist, releaseYear]);

  /*
   * Build the album strictly from the authoritative catalog response so the
   * tracklist never flashes a partial library subset before loading all songs.
   */
  const album = useMemo(() => {
    if (!remoteAlbum) {
      return null;
    }
    const hasAuthoritativeAlbum = Boolean(albumId || remoteAlbum?.id);
    const albumTracks = selectAlbumDetailTracks(remoteAlbum, decodedAlbumKey, hasAuthoritativeAlbum);

    if (!albumTracks.length) {
      return null;
    }

    const first = albumTracks[0];
    const storedAlbum = remoteAlbum || first?.albumRecord || null;

    const albumName =
      storedAlbum?.name?.trim() ||
      first?.album?.trim() ||
      'Unknown Album';

    const artists = [
      ...new Set(
        albumTracks
          .map(
            (track) =>
              track?.artist?.trim() ||
              track?.albumArtist?.trim(),
          )
          .filter(Boolean),
      ),
    ];

    const artist =
      artists.length === 0
        ? 'Unknown Artist'
        : artists.length === 1
          ? artists[0]
          : 'Various Artists';

    /*
     * Keep album songs in proper disc/track order.
     */
    const sortedTracks = [...albumTracks].sort(
      (a, b) => {
        const discA =
          Number(a?.discNumber) || 0;

        const discB =
          Number(b?.discNumber) || 0;

        const trackA =
          Number(a?.trackNumber) || 0;

        const trackB =
          Number(b?.trackNumber) || 0;

        return (
          discA - discB ||
          trackA - trackB ||
          String(
            a?.title || '',
          ).localeCompare(
            String(
              b?.title || '',
            ),
          )
        );
      },
    );

    const artistMap = new Map();
    sortedTracks.forEach((track) => {
      const rels = Array.isArray(track?.artists) ? track.artists : [];
      rels.forEach((rel) => {
        const name = String(rel?.artist?.name || '').trim();
        const key = String(rel?.artist?.normalizedName || name).trim();
        if (name && key && !artistMap.has(key.toLowerCase())) {
          artistMap.set(key.toLowerCase(), { name, key, id: rel?.artistId || rel?.artist?.id || '' });
        }
      });
    });

    const explicitType = String(storedAlbum?.type || '').toUpperCase();
    const totalDuration = sortedTracks.reduce((sum, t) => sum + (Number(t?.duration) || 0), 0);
    const typeLabel = explicitType === 'SINGLE'
      ? 'Single'
      : explicitType === 'EP'
        ? 'EP'
        : explicitType === 'COMPILATION'
          ? 'Compilation'
          : sortedTracks.length >= 7 || totalDuration >= 1800
            ? 'Album'
            : sortedTracks.length >= 3
              ? 'EP'
              : 'Single';

    const displayArtist = (artists.length > 1 ? 'Various Artists' : '') || storedAlbum?.albumArtist || artist;
    const primaryArtistLinks = [...artistMap.values()];
    const matchedSingleLink = displayArtist !== 'Various Artists' && displayArtist !== 'Unknown Artist'
      ? primaryArtistLinks.find((item) => item.name.toLowerCase() === String(displayArtist).trim().toLowerCase()) ||
        (primaryArtistLinks.length === 1 ? primaryArtistLinks[0] : { name: displayArtist, key: displayArtist, id: '' })
      : null;

    return {
      name: albumName,
      artist: displayArtist,
      artistLink: matchedSingleLink,
      typeLabel,
      year: storedAlbum?.releaseYear || first?.releaseYear || '',
      durationLabel: formatTotalDuration(sortedTracks),
      cover: storedAlbum?.thumbnailUrl || getAlbumCover(
        sortedTracks,
      ),
      tracks: sortedTracks,
    };
  }, [
    remoteAlbum,
    decodedAlbumKey,
    albumId,
  ]);

  if (albumLoading && !album) {
    return (
      <section className="albums-page" aria-busy="true" aria-label="Loading album">
        <header className="album-hero album-skeleton-hero">
          <div className="album-hero-cover album-skeleton-block" />
          <div className="album-hero-info album-skeleton-copy">
            <div className="album-skeleton-line is-eyebrow" />
            <div className="album-skeleton-line is-title" />
            <div className="album-skeleton-line is-artist" />
            <div className="album-skeleton-line is-meta" />
            <div className="album-skeleton-button" />
          </div>
        </header>
        <div className="album-skeleton-list" aria-hidden="true">
          {Array.from({ length: 5 }, (_, idx) => (
            <div className="album-skeleton-row" key={idx}>
              <span className="album-skeleton-line is-num" />
              <span className="album-skeleton-line is-row-title" />
              <span className="album-skeleton-line is-row-dur" />
            </div>
          ))}
        </div>
      </section>
    );
  }

  /*
   * Album not found.
   */
  if (!album) {
    return (
      <section className="albums-page">
        <div className="albums-empty">
          <Icon name="music" />

          <h2>
            Album not found
          </h2>

          <p>{albumError || 'This album is no longer available.'}</p>

          <button
            type="button"
            className="album-back"
            onClick={() =>
              navigate('/albums')
            }
          >
            <span>‹</span>
            Back to albums
          </button>
        </div>
      </section>
    );
  }

  /*
   * Check whether the current player
   * track belongs to THIS album.
   */
  const activeAlbumTrack =
    album.tracks.some(
      (track) =>
        String(track?.id) ===
        String(activeTrack?.id),
    );

  /*
   * True only if a track from this album
   * is currently playing.
   */
  const albumIsPlaying =
    activeAlbumTrack &&
    isPlaying;

  /*
   * Play a specific album track.
   *
   * IMPORTANT:
   * The complete album is passed as
   * the queue.
   */
  function handlePlayTrack(
    trackId,
    albumTracks = album.tracks,
  ) {
    if (
      typeof onPlay !==
      'function'
    ) {
      return;
    }

    const track =
      albumTracks.find(
        (item) =>
          String(item?.id) ===
          String(trackId),
      );

    if (!track) {
      return;
    }

    onPlay(
      track,
      albumTracks,
    );
  }

  /*
   * Play/pause the album.
   */
  function handlePlayAlbum() {
    if (!album.tracks.length) {
      return;
    }

    /*
     * If a song from this album is
     * currently playing, pause it.
     */
    if (albumIsPlaying) {
      if (
        typeof onTogglePlayback ===
        'function'
      ) {
        onTogglePlayback();
      }

      return;
    }

    /*
     * Otherwise start from the
     * first album track.
     */
    handlePlayTrack(
      album.tracks[0].id,
      album.tracks,
    );
  }

  return (
    <section className="albums-page">
      {/* =========================
          ALBUM HERO
          ========================= */}
      <header className="album-hero">
        <div className="album-hero-cover">
          {album.cover ? (
            <CoverImage
              src={album.cover}
              token={token}
            />
          ) : (
            <div className="album-cover-placeholder">
              <Icon name="music" />
            </div>
          )}
        </div>

        <div className="album-hero-info">
          <span className="albums-eyebrow">
            {album.typeLabel || 'Album'}
          </span>

          <h1>
            {album.name}
          </h1>

          <p className="album-artist">
            {album.artistLink?.key ? (
              <button
                type="button"
                className="album-artist-link"
                onClick={() => navigate(`/artists/${encodeURIComponent(album.artistLink.key)}`)}
              >
                {album.artist}
              </button>
            ) : (
              album.artist
            )}
          </p>

          <div className="album-meta">
            {album.year ? (
              <span>
                {album.year}
              </span>
            ) : null}

            <span>
              {album.tracks.length}{' '}
              {album.tracks.length === 1
                ? 'song'
                : 'songs'}
            </span>

            {album.durationLabel ? (
              <span>
                {album.durationLabel}
              </span>
            ) : null}
          </div>

          {/* =========================
              PLAY ALBUM
              ========================= */}
          {album.tracks.length > 0 ? (
            <button
              type="button"
              className="album-play-button"
              onClick={
                handlePlayAlbum
              }
            >
              <Icon
                name={
                  albumIsPlaying
                    ? 'pause'
                    : 'play'
                }
              />

              {albumIsPlaying
                ? 'Pause'
                : 'Play album'}
            </button>
          ) : null}
        </div>
      </header>

      {/* =========================
          TRACKLIST
          ========================= */}
      
        <div className="album-songs-heading">
          <div>
            <span className="albums-eyebrow">
              Tracklist
            </span>

            <h2>
              Songs
            </h2>
          </div>

          <span>
            {album.tracks.length}
          </span>
        </div>

        <TrackList
          tracks={album.tracks}
          queueTracks={album.tracks}
          activeTrack={activeTrack}
          isPlaying={isPlaying}
          favoriteIds={
            favoriteIds
          }
          onSelectTrack={
            handlePlayTrack
          }
          onToggleFavorite={
            onToggleFavorite
          }
          token={token}
          emptyTitle="No songs"
          emptyCopy="This album does not contain any songs."
        />

    </section>
  );
}

export default AlbumDetail;
