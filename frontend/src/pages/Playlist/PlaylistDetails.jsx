import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import {
  ArrowLeft,
  Check,
  ListMusic,
  LoaderCircle,
  Music2,
  Play,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';

import { playlistsApi } from '../../api';
import CoverImage from '../../components/CoverImage';
import PageHeader from '../../components/PageHeader';
import TrackList from '../../components/TrackList';
import { useFeedback } from '../../components/FeedbackProvider';
import { useAppStore } from '../../store/appStore';

import './Playlists.css';

/* =========================================================
   HELPERS
========================================================= */

function getPlaylistId(playlist) {
  return playlist?.id ?? playlist?.playlistId;
}

function getPlaylistName(playlist) {
  return playlist?.name ?? playlist?.title ?? 'Untitled playlist';
}

function getTrackThumbnailUrl(track) {
  if (!track || typeof track !== 'object') {
    return '';
  }

  const candidates = [
    track.thumbnailUrl,
    track.coverUrl,
    track.artworkUrl,
    track.imageUrl,
    track.cover,
    track.artwork,
    track.album?.thumbnailUrl,
    track.album?.coverUrl,
    track.album?.imageUrl,
    track.album?.artworkUrl,
    track.album?.cover,
    track.album?.artwork,
    track.metadata?.thumbnailUrl,
    track.metadata?.coverUrl,
  ];

  return (
    candidates.find(
      (value) =>
        typeof value === 'string' && value.trim(),
    )?.trim() ?? ''
  );
}

function getPlaylistTracks(playlist) {
  const entries =
    playlist?.tracks ??
    playlist?.playlistTracks ??
    playlist?.songs ??
    playlist?.items ??
    [];

  if (!Array.isArray(entries)) {
    return [];
  }

  return entries
    .map((entry) => {
      const track =
        entry?.track ??
        entry?.musicFile?.track ??
        entry?.song ??
        entry;

      if (!track || typeof track !== 'object') {
        return null;
      }

      const thumbnailUrl =
        getTrackThumbnailUrl(track) ||
        getTrackThumbnailUrl(entry) ||
        getTrackThumbnailUrl(entry?.musicFile);

      if (
        thumbnailUrl &&
        !getTrackThumbnailUrl(track)
      ) {
        return {
          ...track,
          thumbnailUrl,
        };
      }

      return track;
    })
    .filter(Boolean);
}

function formatTotalDuration(tracks) {
  const seconds = tracks.reduce(
    (total, track) =>
      total + (Number(track?.duration) || 0),
    0,
  );

  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);

  return hours > 0
    ? `${hours} hr ${minutes} min`
    : `${minutes} min`;
}

/* =========================================================
   COVER
========================================================= */

function Cover({ track, token, className = '' }) {
  const src = getTrackThumbnailUrl(track);

  return (
    <div
      className={`playlist-cover ${className}`.trim()}
    >
      {src ? (
        <CoverImage
          src={src}
          token={token}
          className="playlist-cover-image"
        />
      ) : (
        <Music2 size={25} />
      )}
    </div>
  );
}

function PlaylistCoverGrid({ tracks, token }) {
  const covers = tracks
    .filter((track) =>
      Boolean(getTrackThumbnailUrl(track)),
    )
    .slice(0, 4);

  if (covers.length === 0) {
    return (
      <div className="playlist-cover-grid playlist-cover-grid-empty">
        <ListMusic size={38} />
      </div>
    );
  }

  return (
    <div className="playlist-cover-grid">
      {covers.map((track, index) => (
        <Cover
          key={`${track.id ?? track.title ?? 'cover'}-${index}`}
          track={track}
          token={token}
        />
      ))}
    </div>
  );
}

/* =========================================================
   TRACK ROW FOR THE ADD-SONGS PICKER

   The main playlist songs use the shared TrackList component.
   This row is retained for adding songs and showing whether
   a song has already been added.
========================================================= */

function AddTrackRow({
  track,
  index,
  token,
  onPlay,
  onAdd,
  alreadyAdded,
  saving,
}) {
  const title =
    track?.title || track?.name || 'Unknown track';

  const artist =
    track?.artist ||
    track?.artists?.[0]?.artist?.name ||
    'Unknown artist';

  return (
    <div className="playlist-track-row">
      <span className="playlist-track-index">
        {String(index + 1).padStart(2, '0')}
      </span>

      <Cover track={track} token={token} />

      <div className="playlist-track-info">
        <span
          className="playlist-track-title"
          title={title}
        >
          {title}
        </span>

        <span
          className="playlist-track-artist"
          title={artist}
        >
          {artist}
        </span>
      </div>

      <button
        type="button"
        className="playlist-icon-button playlist-track-play"
        aria-label={`Play ${title}`}
        title={`Play ${title}`}
        onClick={onPlay}
      >
        <Play size={17} />
      </button>

      <button
        type="button"
        className="playlist-action-button"
        disabled={alreadyAdded || saving}
        onClick={onAdd}
        aria-label={
          alreadyAdded ? 'Already added' : 'Add song'
        }
        title={
          alreadyAdded ? 'Already added' : 'Add song'
        }
      >
        {saving ? (
          <LoaderCircle
            size={17}
            className="playlist-spinner"
          />
        ) : alreadyAdded ? (
          <Check size={17} />
        ) : (
          <Plus size={18} />
        )}
      </button>
    </div>
  );
}

/* =========================================================
   PLAYLIST DETAILS
========================================================= */

export default function PlaylistDetails({
  token,
  tracks = [],
  activeTrack,
  isPlaying = false,
  favoriteIds = new Set(),
  onSelectTrack,
  onToggleFavorite,
  onPlayPlaylist,
  onRemoveTrack,
}) {
  const { id } = useParams();
  const navigate = useNavigate();
  const { confirm } = useFeedback();

  /* Zustand store */

  const playlists = useAppStore(
    (state) => state.playlists,
  );

  const playlistDetails = useAppStore(
    (state) => state.playlistDetails,
  );

  const loadPlaylists = useAppStore(
    (state) => state.loadPlaylists,
  );

  const loadPlaylistDetails = useAppStore(
    (state) => state.loadPlaylistDetails,
  );

  const upsertPlaylist = useAppStore(
    (state) => state.upsertPlaylist,
  );

  const removePlaylist = useAppStore(
    (state) => state.removePlaylist,
  );

  /* Local state */

  const [detailLoading, setDetailLoading] =
    useState(true);

  const [loadingError, setLoadingError] =
    useState('');

  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const [showAddSongs, setShowAddSongs] =
    useState(false);

  const [songQuery, setSongQuery] = useState('');

  const [savingTrackId, setSavingTrackId] =
    useState(null);

  const [removingTrackId, setRemovingTrackId] =
    useState(null);

  const [deletingPlaylist, setDeletingPlaylist] =
    useState(false);

  /* =======================================================
     SELECTED PLAYLIST
  ======================================================= */

  const selectedPlaylist =
    playlistDetails?.[String(id)] ??
    (Array.isArray(playlists)
      ? playlists.find(
          (playlist) =>
            String(getPlaylistId(playlist)) ===
            String(id),
        )
      : null) ??
    null;

  const selectedTracks = useMemo(
    () => getPlaylistTracks(selectedPlaylist),
    [selectedPlaylist],
  );

  const selectedTrackIds = useMemo(
    () =>
      new Set(
        selectedTracks.map((track) =>
          String(track?.id),
        ),
      ),
    [selectedTracks],
  );

  /* =======================================================
     AVAILABLE TRACKS
  ======================================================= */

  const availableTracks = useMemo(() => {
    const query = songQuery.trim().toLowerCase();

    const safeTracks = Array.isArray(tracks)
      ? tracks
      : [];

    return safeTracks.filter((track) => {
      if (!track?.id) {
        return false;
      }

      if (!query) {
        return true;
      }

      return [
        track.title,
        track.name,
        track.artist,
        track.album,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(query);
    });
  }, [tracks, songQuery]);

  /* =======================================================
     LOAD PLAYLIST
  ======================================================= */

  useEffect(() => {
    if (!token || !id) {
      setDetailLoading(false);
      setLoadingError(
        !token
          ? 'Sign in to view this playlist.'
          : 'Playlist ID is missing.',
      );

      return undefined;
    }

    let active = true;

    setDetailLoading(true);
    setLoadingError('');
    setError('');

    Promise.all([
      loadPlaylists(),
      loadPlaylistDetails(id),
    ])
      .then(([, playlist]) => {
        if (!active) {
          return;
        }

        if (!playlist) {
          setLoadingError('Playlist not found.');
        }
      })
      .catch((err) => {
        if (active) {
          setLoadingError(
            err?.message ||
              'Unable to load this playlist.',
          );
        }
      })
      .finally(() => {
        if (active) {
          setDetailLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [
    token,
    id,
    loadPlaylists,
    loadPlaylistDetails,
  ]);

  /* =======================================================
     PLAYBACK
  ======================================================= */

  function playTrack(track, queue = selectedTracks) {
    if (
      typeof onSelectTrack === 'function' &&
      track?.id
    ) {
      onSelectTrack(track.id, queue, true);
    }
  }

  function playSelectedPlaylist() {
    if (selectedTracks.length === 0) {
      setMessage(
        'Add some songs before playing this playlist.',
      );

      return;
    }

    if (typeof onPlayPlaylist === 'function') {
      onPlayPlaylist(selectedTracks);
    } else {
      playTrack(selectedTracks[0], selectedTracks);
    }
  }

  /* =======================================================
     ADD SONG
  ======================================================= */

  async function addSong(track) {
    if (
      !id ||
      !track?.id ||
      selectedTrackIds.has(String(track.id)) ||
      savingTrackId
    ) {
      return;
    }

    setError('');
    setMessage('');
    setSavingTrackId(track.id);

    try {
      await playlistsApi.addTrack(
        id,
        track.id,
        token,
      );

      const updated = {
        ...selectedPlaylist,
        tracks: [...selectedTracks, track],
        playlistTracks: undefined,
        songs: undefined,
        items: undefined,
      };

      upsertPlaylist(updated, {
        detail: true,
      });

      setMessage(
        `Added "${track.title || track.name || 'song'}" to the playlist.`,
      );
    } catch (err) {
      setError(
        err?.message || 'Unable to add this song.',
      );
    } finally {
      setSavingTrackId(null);
    }
  }

  /* =======================================================
     REMOVE SONG

     If the parent provides onRemoveTrack, use it.
     Otherwise call the playlist API directly.
  ======================================================= */

  async function removeSong(track) {
    if (
      !id ||
      !track?.id ||
      removingTrackId
    ) {
      return;
    }

    setError('');
    setMessage('');
    setRemovingTrackId(track.id);

    try {
      if (typeof onRemoveTrack === 'function') {
        await onRemoveTrack(id, track.id);
      } else {
        await playlistsApi.removeTrack(
          id,
          track.id,
          token,
        );
      }

      const remainingTracks = selectedTracks.filter(
        (item) =>
          String(item.id) !== String(track.id),
      );

      upsertPlaylist(
        {
          ...selectedPlaylist,
          tracks: remainingTracks,
          playlistTracks: undefined,
          songs: undefined,
          items: undefined,
        },
        {
          detail: true,
        },
      );

      setMessage(
        `Removed "${track.title || track.name || 'song'}" from the playlist.`,
      );
    } catch (err) {
      setError(
        err?.message || 'Unable to remove this song.',
      );
    } finally {
      setRemovingTrackId(null);
    }
  }

  /* =======================================================
     DELETE PLAYLIST
  ======================================================= */

  async function deletePlaylist() {
    if (!selectedPlaylist || deletingPlaylist) {
      return;
    }

    const confirmed = await confirm({
      title: 'Delete playlist?',
      message: `Delete "${getPlaylistName(selectedPlaylist)}"? This cannot be undone.`,
      confirmLabel: 'Delete',
      danger: true,
    });

    if (!confirmed) {
      return;
    }

    setError('');
    setMessage('');
    setDeletingPlaylist(true);

    try {
      await playlistsApi.delete(id, token);

      removePlaylist(id);

      navigate('/playlists', {
        replace: true,
      });
    } catch (err) {
      setError(
        err?.message || 'Unable to delete playlist.',
      );
    } finally {
      setDeletingPlaylist(false);
    }
  }

  /* =======================================================
     LOADING STATE
  ======================================================= */

  if (detailLoading) {
    return (
      <section className="playlists-page playlist-details-page">
        <Link
          className="playlist-back-link"
          to="/playlists"
        >
          <ArrowLeft size={17} />
          Back to playlists
        </Link>

        <div
          className="playlist-loading"
          role="status"
          aria-live="polite"
        >
          <LoaderCircle
            className="playlist-spinner"
            size={22}
          />

          Loading playlist…
        </div>
      </section>
    );
  }

  /* =======================================================
     ERROR STATE
  ======================================================= */

  if (loadingError || !selectedPlaylist) {
    return (
      <section className="playlists-page playlist-details-page">
        <Link
          className="playlist-back-link"
          to="/playlists"
        >
          <ArrowLeft size={17} />
          Back to playlists
        </Link>

        <div className="playlist-detail-empty">
          <div className="playlist-empty-icon">
            <ListMusic size={32} />
          </div>

          <h2>Playlist unavailable</h2>

          <p>
            {loadingError ||
              'This playlist could not be found.'}
          </p>

          <button
            type="button"
            className="playlist-secondary-button"
            onClick={() => navigate('/playlists')}
          >
            Return to playlists
          </button>
        </div>
      </section>
    );
  }

  /* =======================================================
     MAIN PAGE
  ======================================================= */

  return (
    <section className="playlists-page playlist-details-page">
      <Link
        className="playlist-back-link"
        to="/playlists"
      >
        <ArrowLeft size={17} />
        Back to playlists
      </Link>

      {/* STATUS MESSAGES */}

      {error ? (
        <div
          className="playlist-notice playlist-notice-error"
          role="alert"
        >
          <span>{error}</span>

          <button
            type="button"
            onClick={() => setError('')}
            aria-label="Dismiss error"
          >
            <X size={16} />
          </button>
        </div>
      ) : null}

      {message ? (
        <div
          className="playlist-notice playlist-notice-success"
          role="status"
        >
          <span>{message}</span>

          <button
            type="button"
            onClick={() => setMessage('')}
            aria-label="Dismiss message"
          >
            <X size={16} />
          </button>
        </div>
      ) : null}

      {/* REUSABLE PAGE HEADER */}

      <PageHeader
        eyebrow="YOUR MUSIC"
        title={getPlaylistName(selectedPlaylist)}
        description={
          selectedPlaylist.description ||
          'Your personal collection of favorite tracks.'
        }
        className="playlist-page-header"
        right={
          <span className="playlist-count-badge">
            {selectedTracks.length}{' '}
            {selectedTracks.length === 1
              ? 'song'
              : 'songs'}
          </span>
        }
      />

      <main className="playlist-detail-panel playlist-detail-panel-standalone">
        {/* PLAYLIST HERO */}

        <div className="playlist-hero">
          <PlaylistCoverGrid
            tracks={selectedTracks}
            token={token}
          />

          <div className="playlist-hero-info">
            <span className="playlists-eyebrow">
              PLAYLIST
            </span>

            <div className="playlist-hero-meta">
              <span>
                {selectedTracks.length}{' '}
                {selectedTracks.length === 1
                  ? 'song'
                  : 'songs'}
              </span>

              <span className="playlist-meta-dot">
                •
              </span>

              <span>
                {formatTotalDuration(selectedTracks)}
              </span>
            </div>

            <div className="playlist-hero-actions">
              <button
                type="button"
                className="playlist-primary-button"
                disabled={selectedTracks.length === 0}
                onClick={playSelectedPlaylist}
              >
                <Play size={18} fill="currentColor" />
                Play playlist
              </button>

              <button
                type="button"
                className="playlist-secondary-button"
                onClick={() => {
                  setSongQuery('');

                  setShowAddSongs(
                    (current) => !current,
                  );
                }}
              >
                {showAddSongs ? (
                  <X size={17} />
                ) : (
                  <Plus size={17} />
                )}

                {showAddSongs
                  ? 'Close song picker'
                  : 'Add songs'}
              </button>

              <button
                type="button"
                className="playlist-danger-button"
                disabled={deletingPlaylist}
                onClick={deletePlaylist}
                aria-label="Delete playlist"
                title="Delete playlist"
              >
                {deletingPlaylist ? (
                  <LoaderCircle
                    size={17}
                    className="playlist-spinner"
                  />
                ) : (
                  <Trash2 size={17} />
                )}
              </button>
            </div>
          </div>
        </div>

        {/* ADD SONGS PANEL */}

        {showAddSongs ? (
          <section className="playlist-add-panel">
            <div className="playlist-section-heading">
              <div>
                <h3>Add songs</h3>

                <p>
                  Choose tracks from your music library.
                </p>
              </div>

              <span className="playlist-count-badge">
                {availableTracks.length} tracks
              </span>
            </div>

            <label className="playlist-search">
              <Search size={18} />

              <input
                type="search"
                value={songQuery}
                onChange={(event) =>
                  setSongQuery(event.target.value)
                }
                placeholder="Search by song, artist, or album…"
                aria-label="Search songs to add"
              />
            </label>

            <div className="playlist-track-list playlist-add-track-list">
              {availableTracks.length === 0 ? (
                <div className="playlist-no-results">
                  No matching songs found.
                </div>
              ) : (
                availableTracks.map((track, index) => {
                  const alreadyAdded =
                    selectedTrackIds.has(
                      String(track.id),
                    );

                  return (
                    <AddTrackRow
                      key={track.id}
                      track={track}
                      token={token}
                      index={index}
                      onPlay={() =>
                        playTrack(track, tracks)
                      }
                      onAdd={() => addSong(track)}
                      alreadyAdded={alreadyAdded}
                      saving={
                        String(savingTrackId) ===
                        String(track.id)
                      }
                    />
                  );
                })
              )}
            </div>
          </section>
        ) : null}

        {/* PLAYLIST SONGS */}

        <section className="playlist-songs-section">
          <div className="playlist-section-heading">
            <div>
              <h3>Songs</h3>

              <p>
                Everything in this playlist.
              </p>
            </div>

            <button
              type="button"
              className="playlist-text-button"
              onClick={() => {
                setSongQuery('');
                setShowAddSongs(true);
              }}
            >
              <Plus size={17} />
              Add songs
            </button>
          </div>

          {selectedTracks.length === 0 ? (
            <div className="playlist-empty-tracks">
              <div className="playlist-empty-icon">
                <Music2 size={32} />
              </div>

              <h3>No songs yet</h3>

              <p>
                Search your library and add the first song.
              </p>

              <button
                type="button"
                className="playlist-primary-button"
                onClick={() => {
                  setSongQuery('');
                  setShowAddSongs(true);
                }}
              >
                <Plus size={17} />
                Add your first song
              </button>
            </div>
          ) : (
            <div className="playlist-shared-track-list">
              <TrackList
                tracks={selectedTracks}
                queueTracks={selectedTracks}
                activeTrack={activeTrack}
                isPlaying={isPlaying}
                favoriteIds={favoriteIds}
                onSelectTrack={onSelectTrack}
                onToggleFavorite={onToggleFavorite}
                onRemoveTrack={removeSong}
                removingTrackId={removingTrackId}
                showDelete
                token={token}
                emptyTitle="No songs in this playlist"
                emptyCopy="Add songs to start listening."
              />
            </div>
          )}
        </section>
      </main>
    </section>
  );
}